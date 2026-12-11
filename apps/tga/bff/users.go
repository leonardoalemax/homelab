package main

import (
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
	CreatedAt time.Time `json:"createdAt"`
	Picks     int       `json:"picks"`
	BolaoPaid bool      `json:"bolaoPaid"` // bolão ativado (pagamento confirmado)
}

const adminUserSelect = `
	SELECT u.id, COALESCE(NULLIF(u.name, ''), u.username, ''), u.username, u.role, u.created_at,
	       (SELECT count(*) FROM picks p WHERE p.user_id = u.id),
	       u.bolao_paid_at IS NOT NULL
	FROM users u`

func scanAdminUser(row pgx.Row) (adminUser, error) {
	var x adminUser
	err := row.Scan(&x.ID, &x.Name, &x.Username, &x.Role, &x.CreatedAt, &x.Picks, &x.BolaoPaid)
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

func cleanName(s string) (string, bool) {
	s = strings.Join(strings.Fields(s), " ")
	return s, s != "" && len([]rune(s)) <= 60
}

// PUT /api/admin/users/{id} {name} — corrige o nome (rótulo) exibido.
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

// DELETE /api/admin/users/{id} — remove a pessoa e os palpites dela.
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

// PUT /api/admin/users/{id}/bolao-paid {paid} — ativa (ou desativa) a pessoa no bolão.
// Só quem está ativo palpita, aparece no ranking e conta no voto do coração.
func (a *App) handleSetBolaoPaid(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	var in struct {
		Paid bool `json:"paid"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	q := `UPDATE users SET bolao_paid_at = NULL WHERE id = $1 AND role = 'user'`
	if in.Paid {
		q = `UPDATE users SET bolao_paid_at = COALESCE(bolao_paid_at, now()) WHERE id = $1 AND role = 'user'`
	}
	tag, err := a.db.Exec(r.Context(), q, id)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if tag.RowsAffected() == 0 {
		writeErr(w, 404, "usuário não encontrado")
		return
	}
	writeJSON(w, 200, map[string]any{"id": id, "bolaoPaid": in.Paid})
}

// POST /api/admin/users/{id}/reset-password — coloca a senha temporária, encerra as sessões da
// pessoa e obriga a troca no próximo login. Contas admin ficam de fora (a senha temporária é conhecida).
func (a *App) handleResetPassword(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	hash, err := hashPassword(tempPassword)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE users SET password_hash = $1, must_change_password = true
		WHERE id = $2 AND role = 'user' AND username IS NOT NULL`, hash, id)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if tag.RowsAffected() == 0 {
		writeErr(w, 404, "usuário não encontrado")
		return
	}
	if _, err := tx.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]any{"id": id, "tempPassword": tempPassword})
}
