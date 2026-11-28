package main

import (
	"context"
	"log"
	"net/http"
	"strings"
)

type nomineeDTO struct {
	ID   int    `json:"id"`
	Name string `json:"name"`
}

type pickDTO struct {
	HeartID   *int `json:"heartId"`
	PredictID *int `json:"predictId"`
}

type categoryDTO struct {
	ID       int          `json:"id"`
	Name     string       `json:"name"`
	Weight   int          `json:"weight"`
	WinnerID *int         `json:"winnerId"`
	Nominees []nomineeDTO `json:"nominees"`
	Pick     pickDTO      `json:"pick"`
}

const (
	heartPoints   = 1
	predictPoints = 2 // quem acha que vai ganhar vale o dobro
)

// isLocked: os palpites travam quando o admin encerra manualmente OU assim que o
// primeiro vencedor é definido (ver handleSetWinner).
func (a *App) isLocked(r *http.Request) bool {
	if a.setting(r.Context(), "bolao_locked") == "true" {
		return true
	}
	var any bool
	_ = a.db.QueryRow(r.Context(), `SELECT EXISTS (SELECT 1 FROM categories WHERE winner_nominee_id IS NOT NULL)`).Scan(&any)
	return any
}

// bolaoActive: o bolão da pessoa foi ativado pelo admin (pagamento confirmado). Admin não precisa.
func (a *App) bolaoActive(ctx context.Context, u User) bool {
	if u.Role == "admin" {
		return true
	}
	var ok bool
	_ = a.db.QueryRow(ctx, `SELECT bolao_paid_at IS NOT NULL FROM users WHERE id = $1`, u.ID).Scan(&ok)
	return ok
}

// GET /api/bolao — categorias, indicados e os palpites do usuário logado.
func (a *App) handleBolao(w http.ResponseWriter, r *http.Request, u User) {
	ctx := r.Context()
	cats := []categoryDTO{}
	index := map[int]int{}

	rows, err := a.db.Query(ctx, `
		SELECT c.id, c.name, c.weight, c.winner_nominee_id, p.heart_nominee_id, p.predict_nominee_id
		FROM categories c
		LEFT JOIN picks p ON p.category_id = c.id AND p.user_id = $1
		ORDER BY c.position, c.id`, u.ID)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	for rows.Next() {
		var c categoryDTO
		if err := rows.Scan(&c.ID, &c.Name, &c.Weight, &c.WinnerID, &c.Pick.HeartID, &c.Pick.PredictID); err != nil {
			rows.Close()
			writeErr(w, 500, "erro interno")
			return
		}
		c.Nominees = []nomineeDTO{}
		index[c.ID] = len(cats)
		cats = append(cats, c)
	}
	rows.Close()

	nrows, err := a.db.Query(ctx, `SELECT id, category_id, name FROM nominees ORDER BY category_id, id`)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer nrows.Close()
	for nrows.Next() {
		var n nomineeDTO
		var cid int
		if err := nrows.Scan(&n.ID, &cid, &n.Name); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		if i, ok := index[cid]; ok {
			cats[i].Nominees = append(cats[i].Nominees, n)
		}
	}
	writeJSON(w, 200, map[string]any{"locked": a.isLocked(r), "active": a.bolaoActive(ctx, u), "categories": cats})
}

// PUT /api/bolao/picks/{id} — salva "do coração" e "vai ganhar" de uma categoria.
func (a *App) handlePutPick(w http.ResponseWriter, r *http.Request, u User) {
	catID, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if !a.bolaoActive(r.Context(), u) {
		writeErr(w, 403, "seu bolão ainda não foi ativado: aguarde o organizador confirmar o pagamento")
		return
	}
	if a.isLocked(r) {
		writeErr(w, 423, "as votações estão encerradas")
		return
	}
	var in pickDTO
	if !readJSON(w, r, &in) {
		return
	}
	for _, id := range []*int{in.HeartID, in.PredictID} {
		if id == nil {
			continue
		}
		var ok bool
		if err := a.db.QueryRow(r.Context(),
			`SELECT EXISTS (SELECT 1 FROM nominees WHERE id = $1 AND category_id = $2)`, *id, catID).Scan(&ok); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		if !ok {
			writeErr(w, 400, "indicado não pertence a essa categoria")
			return
		}
	}
	if _, err := a.db.Exec(r.Context(), `
		INSERT INTO picks (user_id, category_id, heart_nominee_id, predict_nominee_id)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT (user_id, category_id)
		DO UPDATE SET heart_nominee_id = EXCLUDED.heart_nominee_id,
		              predict_nominee_id = EXCLUDED.predict_nominee_id,
		              updated_at = now()`,
		u.ID, catID, in.HeartID, in.PredictID); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, in)
}

// GET /api/ranking — público. Em cada categoria: acerto do coração = 1 ponto, acerto do
// "vai ganhar" = 2 pontos, tudo multiplicado pelo peso da categoria (Game of the Year = 2).
type rankEntry struct {
	Position    int    `json:"position"`
	Username    string `json:"username"`
	Points      int    `json:"points"`
	HeartHits   int    `json:"heartHits"`
	PredictHits int    `json:"predictHits"`
	Picks       int    `json:"picks"`
}

// rankingEntries calcula a classificação do bolão (todos os jogadores, já ordenados e com posição).
func (a *App) rankingEntries(ctx context.Context) ([]rankEntry, error) {
	rows, err := a.db.Query(ctx, `
		SELECT u.username,
		       count(c.id) FILTER (WHERE p.heart_nominee_id   = c.winner_nominee_id) AS heart_hits,
		       count(c.id) FILTER (WHERE p.predict_nominee_id = c.winner_nominee_id) AS predict_hits,
		       count(p.category_id) AS picks,
		       COALESCE(sum(c.weight) FILTER (WHERE p.heart_nominee_id   = c.winner_nominee_id), 0) * $1
		     + COALESCE(sum(c.weight) FILTER (WHERE p.predict_nominee_id = c.winner_nominee_id), 0) * $2 AS points
		FROM users u
		LEFT JOIN picks p ON p.user_id = u.id
		LEFT JOIN categories c ON c.id = p.category_id AND c.winner_nominee_id IS NOT NULL
		WHERE u.role = 'user' AND u.username IS NOT NULL AND u.bolao_paid_at IS NOT NULL
		GROUP BY u.id, u.username
		ORDER BY points DESC, predict_hits DESC, lower(u.username)`, heartPoints, predictPoints)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []rankEntry{}
	for rows.Next() {
		var e rankEntry
		if err := rows.Scan(&e.Username, &e.HeartHits, &e.PredictHits, &e.Picks, &e.Points); err != nil {
			return nil, err
		}
		out = append(out, e)
	}
	// posição com empate: mesma pontuação e mesmos acertos de "vai ganhar" dividem o lugar.
	for i := range out {
		switch {
		case i == 0:
			out[i].Position = 1
		case out[i].Points == out[i-1].Points && out[i].PredictHits == out[i-1].PredictHits:
			out[i].Position = out[i-1].Position
		default:
			out[i].Position = i + 1
		}
	}
	return out, rows.Err()
}

func (a *App) handleRanking(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	out, err := a.rankingEntries(ctx)
	if err != nil {
		log.Printf("ranking: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}

	var decided, total, maxPoints int
	if err := a.db.QueryRow(ctx, `
		SELECT count(*) FILTER (WHERE winner_nominee_id IS NOT NULL)::int, count(*)::int,
		       (COALESCE(sum(weight), 0) * ($1::int + $2::int))::int
		FROM categories`, heartPoints, predictPoints).Scan(&decided, &total, &maxPoints); err != nil {
		log.Printf("ranking: totais: %v", err)
	}

	type bonus struct {
		Name   string `json:"name"`
		Weight int    `json:"weight"`
	}
	bonuses := []bonus{}
	if brows, err := a.db.Query(ctx, `SELECT name, weight FROM categories WHERE weight > 1 ORDER BY position, id`); err == nil {
		for brows.Next() {
			var b bonus
			if brows.Scan(&b.Name, &b.Weight) == nil {
				bonuses = append(bonuses, b)
			}
		}
		brows.Close()
	}
	writeJSON(w, 200, map[string]any{
		"decided": decided, "total": total, "maxPoints": maxPoints,
		"heartPoints": heartPoints, "predictPoints": predictPoints,
		"bonusCategories": bonuses,
		"entries":         out,
	})
}

// ---- admin: bolão ----

func (a *App) handleSetLock(w http.ResponseWriter, r *http.Request, _ User) {
	var in struct {
		Locked bool `json:"locked"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if !in.Locked {
		var any bool
		_ = a.db.QueryRow(r.Context(), `SELECT EXISTS (SELECT 1 FROM categories WHERE winner_nominee_id IS NOT NULL)`).Scan(&any)
		if any {
			writeErr(w, 409, "já há vencedores definidos; limpe todos os vencedores antes de reabrir as votações")
			return
		}
	}
	v := "false"
	if in.Locked {
		v = "true"
	}
	if _, err := a.db.Exec(r.Context(),
		`INSERT INTO settings (key, value) VALUES ('bolao_locked', $1) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, v); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]bool{"locked": in.Locked})
}

func (a *App) handleAddCategory(w http.ResponseWriter, r *http.Request, _ User) {
	var in struct {
		Name string `json:"name"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	name := strings.TrimSpace(in.Name)
	if name == "" || len(name) > 120 {
		writeErr(w, 400, "nome inválido")
		return
	}
	var id int
	if err := a.db.QueryRow(r.Context(), `
		INSERT INTO categories (name, position)
		VALUES ($1, COALESCE((SELECT max(position) + 1 FROM categories), 0)) RETURNING id`, name).Scan(&id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 201, map[string]any{"id": id, "name": name})
}

func (a *App) handleDeleteCategory(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if _, err := a.db.Exec(r.Context(), `DELETE FROM categories WHERE id = $1`, id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (a *App) handleAddNominee(w http.ResponseWriter, r *http.Request, _ User) {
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
	name := strings.TrimSpace(in.Name)
	if name == "" || len(name) > 200 {
		writeErr(w, 400, "nome inválido")
		return
	}
	var nid int
	if err := a.db.QueryRow(r.Context(),
		`INSERT INTO nominees (category_id, name) VALUES ($1, $2) RETURNING id`, id, name).Scan(&nid); err != nil {
		writeErr(w, 400, "categoria não encontrada")
		return
	}
	writeJSON(w, 201, nomineeDTO{ID: nid, Name: name})
}

func (a *App) handleDeleteNominee(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if _, err := a.db.Exec(r.Context(), `DELETE FROM nominees WHERE id = $1`, id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// PUT /api/admin/categories/{id}/winner — define (ou limpa, com null) o vencedor.
func (a *App) handleSetWinner(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	var in struct {
		NomineeID *int `json:"nomineeId"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.NomineeID != nil {
		var ok bool
		if err := a.db.QueryRow(r.Context(),
			`SELECT EXISTS (SELECT 1 FROM nominees WHERE id = $1 AND category_id = $2)`, *in.NomineeID, id).Scan(&ok); err != nil || !ok {
			writeErr(w, 400, "indicado não pertence a essa categoria")
			return
		}
	}
	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE categories SET winner_nominee_id = $1 WHERE id = $2`, in.NomineeID, id)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if tag.RowsAffected() == 0 {
		writeErr(w, 404, "categoria não encontrada")
		return
	}
	// Assim que o primeiro vencedor é definido, os palpites travam de forma persistente:
	// limpar o vencedor depois não reabre sozinho (só o botão "Reabrir", sem vencedores).
	if in.NomineeID != nil {
		if _, err := tx.Exec(ctx, `INSERT INTO settings (key, value) VALUES ('bolao_locked', 'true')
			ON CONFLICT (key) DO UPDATE SET value = 'true'`); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
	}
	if err := tx.Commit(ctx); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]any{"categoryId": id, "winnerId": in.NomineeID})
}

// PUT /api/admin/categories/{id}/weight {weight 1..5} — multiplicador de pontos da categoria.
func (a *App) handleSetWeight(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	var in struct {
		Weight int `json:"weight"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Weight < 1 || in.Weight > 5 {
		writeErr(w, 400, "o peso deve estar entre 1 e 5")
		return
	}
	tag, err := a.db.Exec(r.Context(), `UPDATE categories SET weight = $1 WHERE id = $2`, in.Weight, id)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if tag.RowsAffected() == 0 {
		writeErr(w, 404, "categoria não encontrada")
		return
	}
	writeJSON(w, 200, map[string]int{"categoryId": id, "weight": in.Weight})
}
