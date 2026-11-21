package main

import (
	"context"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type adminUser struct {
	ID        int       `json:"id"`
	Name      string    `json:"name"`
	Username  *string   `json:"username"`
	Role      string    `json:"role"`
	Status    string    `json:"status"` // "pendente" (ainda não entrou) | "ativo"
	CreatedAt time.Time `json:"createdAt"`
	Picks     int       `json:"picks"`
	Code      *string   `json:"code"` // convite ainda não usado (só para pendentes)
}

const adminUserSelect = `
	SELECT u.id, COALESCE(NULLIF(u.name, ''), u.username, ''), u.username, u.role, u.created_at,
	       (SELECT count(*) FROM picks p WHERE p.user_id = u.id),
	       (SELECT c.code FROM invite_codes c
	         WHERE c.user_id = u.id AND c.redeemed_at IS NULL
	         ORDER BY c.created_at DESC LIMIT 1)
	FROM users u`

func scanAdminUser(row pgx.Row) (adminUser, error) {
	var x adminUser
	err := row.Scan(&x.ID, &x.Name, &x.Username, &x.Role, &x.CreatedAt, &x.Picks, &x.Code)
	x.Status = "ativo"
	if x.Username == nil {
		x.Status = "pendente"
	}
	return x, err
}

// GET /api/admin/users
func (a *App) handleAdminUsers(w http.ResponseWriter, r *http.Request, _ User) {
	rows, err := a.db.Query(r.Context(), adminUserSelect+` ORDER BY u.created_at DESC, u.id DESC`)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer rows.Close()
	out := []adminUser{}
	for rows.Next() {
		x, err := scanAdminUser(rows)
		if err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		out = append(out, x)
	}
	writeJSON(w, 200, out)
}

// newInviteCode gera um código único e o vincula ao usuário.
func (a *App) newInviteCode(ctx context.Context, tx pgx.Tx, userID int, note string) (string, error) {
	for {
		c, err := generateCode()
		if err != nil {
			return "", err
		}
		tag, err := tx.Exec(ctx,
			`INSERT INTO invite_codes (code, note, user_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, c, note, userID)
		if err != nil {
			return "", err
		}
		if tag.RowsAffected() == 1 {
			return c, nil
		}
	}
}

func cleanName(s string) (string, bool) {
	s = strings.Join(strings.Fields(s), " ")
	return s, s != "" && len([]rune(s)) <= 60
}

// POST /api/admin/users {name} — cadastra a pessoa e já gera o convite dela.
func (a *App) handleCreateUser(w http.ResponseWriter, r *http.Request, _ User) {
	var in struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	name, ok := cleanName(in.Name)
	if !ok {
		writeErr(w, 400, "informe um nome de até 60 caracteres")
		return
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer tx.Rollback(ctx)

	var id int
	if err := tx.QueryRow(ctx, `INSERT INTO users (name) VALUES ($1) RETURNING id`, name).Scan(&id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if _, err := a.newInviteCode(ctx, tx, id, name); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	x, err := scanAdminUser(a.db.QueryRow(ctx, adminUserSelect+` WHERE u.id = $1`, id))
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 201, x)
}

// PUT /api/admin/users/{id} {name} — corrige o nome (rótulo) cadastrado.
func (a *App) handleRenameUser(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	var in struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	name, ok := cleanName(in.Name)
	if !ok {
		writeErr(w, 400, "informe um nome de até 60 caracteres")
		return
	}
	tag, err := a.db.Exec(r.Context(), `UPDATE users SET name = $1 WHERE id = $2`, name, id)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if tag.RowsAffected() == 0 {
		writeErr(w, 404, "usuário não encontrado")
		return
	}
	writeJSON(w, 200, map[string]any{"id": id, "name": name})
}

// POST /api/admin/users/{id}/code — gera um convite novo (invalida o anterior)
// para quem ainda não entrou.
func (a *App) handleNewUserCode(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer tx.Rollback(ctx)

	var name string
	var pending bool
	if err := tx.QueryRow(ctx, `SELECT COALESCE(name, ''), username IS NULL FROM users WHERE id = $1 FOR UPDATE`, id).Scan(&name, &pending); err != nil {
		writeErr(w, 404, "usuário não encontrado")
		return
	}
	if !pending {
		writeErr(w, 409, "essa pessoa já entrou; não precisa de novo convite")
		return
	}
	if _, err := tx.Exec(ctx, `DELETE FROM invite_codes WHERE user_id = $1 AND redeemed_at IS NULL`, id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	code, err := a.newInviteCode(ctx, tx, id, name)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]string{"code": code})
}

// DELETE /api/admin/users/{id} — remove a pessoa, o convite e os palpites dela.
func (a *App) handleDeleteUser(w http.ResponseWriter, r *http.Request, me User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if id == me.ID {
		writeErr(w, 400, "você não pode excluir a si mesmo")
		return
	}
	ctx := r.Context()
	var role string
	if err := a.db.QueryRow(ctx, `SELECT role FROM users WHERE id = $1`, id).Scan(&role); err != nil {
		writeErr(w, 404, "usuário não encontrado")
		return
	}
	if role == "admin" {
		writeErr(w, 400, "contas admin não podem ser excluídas por aqui")
		return
	}
	tx, err := a.db.Begin(ctx)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer tx.Rollback(ctx)
	if _, err := tx.Exec(ctx, `DELETE FROM invite_codes WHERE user_id = $1`, id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if _, err := tx.Exec(ctx, `DELETE FROM users WHERE id = $1`, id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// Template da mensagem de convite. Tags: <name> (nome), <code> (código) e
// <link> (endereço de entrada já com o código). Quem substitui é o front, que
// conhece o endereço do site.
const defaultInviteTemplate = "Fala, <name>! 🎮\n" +
	"Te chamei pro bolão do The Game Awards 2026! Em cada categoria você escolhe o indicado do coração " +
	"(❤️ 1 ponto) e quem você acha que vai ganhar (🏆 2 pontos).\n\n" +
	"Entra por aqui: <link>\n" +
	"Seu código de convite: <code>\n\n" +
	"É só escolher seu username e uma senha. Bora!"

const inviteTemplateKey = "invite_template"

// GET /api/admin/invite-template
func (a *App) handleGetInviteTemplate(w http.ResponseWriter, r *http.Request, _ User) {
	t := a.setting(r.Context(), inviteTemplateKey)
	if t == "" {
		t = defaultInviteTemplate
	}
	writeJSON(w, 200, map[string]string{"template": t, "default": defaultInviteTemplate})
}

// PUT /api/admin/invite-template {template} — vazio restaura o padrão.
func (a *App) handleSetInviteTemplate(w http.ResponseWriter, r *http.Request, _ User) {
	var in struct {
		Template string `json:"template"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	t := strings.TrimSpace(in.Template)
	if len([]rune(t)) > 2000 {
		writeErr(w, 400, "o template pode ter no máximo 2000 caracteres")
		return
	}
	if t == "" {
		if _, err := a.db.Exec(r.Context(), `DELETE FROM settings WHERE key = $1`, inviteTemplateKey); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		writeJSON(w, 200, map[string]string{"template": defaultInviteTemplate, "default": defaultInviteTemplate})
		return
	}
	if _, err := a.db.Exec(r.Context(),
		`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
		inviteTemplateKey, t); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]string{"template": t, "default": defaultInviteTemplate})
}
