package main

import (
	"errors"
	"log"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5/pgconn"
)

// ---------- eventos (o "pool" de coisas que podem acontecer) ----------

type eventDTO struct {
	ID          int        `json:"id"`
	Label       string     `json:"label"`
	Description string     `json:"description"`
	Icon        string     `json:"icon"`
	Happened    bool       `json:"happened"`
	HappenedAt  *time.Time `json:"happenedAt"`
	Cards       int        `json:"cards"` // em quantas cartelas ele aparece
}

// GET /api/admin/bingo/events
func (a *App) handleListEvents(w http.ResponseWriter, r *http.Request, _ User) {
	rows, err := a.db.Query(r.Context(), `
		SELECT e.id, e.label, e.description, e.icon, e.happened, e.happened_at,
		       (SELECT count(*) FROM bingo_card_items i WHERE i.event_id = e.id)
		FROM bingo_events e ORDER BY e.id`)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer rows.Close()
	out := []eventDTO{}
	for rows.Next() {
		var e eventDTO
		if err := rows.Scan(&e.ID, &e.Label, &e.Description, &e.Icon, &e.Happened, &e.HappenedAt, &e.Cards); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		out = append(out, e)
	}
	writeJSON(w, 200, map[string]any{"events": out, "cardSize": itemsPerCard})
}

// POST /api/admin/bingo/events {labels: [...]} — cadastra vários de uma vez (um por linha).
func (a *App) handleAddEvents(w http.ResponseWriter, r *http.Request, _ User) {
	type newEvent struct {
		Label       string `json:"label"`
		Description string `json:"description"`
		Icon        string `json:"icon"`
	}
	var in struct {
		Labels []string   `json:"labels"`
		Events []newEvent `json:"events"` // com descrição opcional
	}
	if !readJSON(w, r, &in) {
		return
	}
	all := in.Events
	for _, l := range in.Labels {
		all = append(all, newEvent{Label: l})
	}
	added := 0
	for _, ev := range all {
		l := strings.Join(strings.Fields(ev.Label), " ")
		if l == "" {
			continue
		}
		if len([]rune(l)) > 120 {
			writeErr(w, 400, "cada evento pode ter no máximo 120 caracteres: "+l)
			return
		}
		d, ok := cleanDescription(ev.Description)
		if !ok {
			writeErr(w, 400, "a descrição pode ter no máximo 500 caracteres: "+l)
			return
		}
		ic, ok := cleanIcon(ev.Icon)
		if !ok {
			writeErr(w, 400, "ícone inválido: "+l)
			return
		}
		if _, err := a.db.Exec(r.Context(), `INSERT INTO bingo_events (label, description, icon) VALUES ($1, $2, $3)`, l, d, ic); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		added++
	}
	if added == 0 {
		writeErr(w, 400, "informe pelo menos um evento")
		return
	}
	writeJSON(w, 201, map[string]int{"added": added})
}

// PUT /api/admin/bingo/events/{id} {happened?: bool, label?: string, description?: string, icon?: string}
// Marcar "aconteceu" marca automaticamente nas cartelas ativas e dispara o aviso de bingo.
func (a *App) handleUpdateEvent(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	var in struct {
		Happened    *bool   `json:"happened"`
		Label       *string `json:"label"`
		Description *string `json:"description"`
		Icon        *string `json:"icon"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	ctx := r.Context()
	if in.Label != nil {
		l := strings.Join(strings.Fields(*in.Label), " ")
		if l == "" || len([]rune(l)) > 120 {
			writeErr(w, 400, "nome do evento inválido")
			return
		}
		if tag, err := a.db.Exec(ctx, `UPDATE bingo_events SET label = $1 WHERE id = $2`, l, id); err != nil || tag.RowsAffected() == 0 {
			writeErr(w, 404, "evento não encontrado")
			return
		}
	}
	if in.Description != nil {
		d, ok := cleanDescription(*in.Description)
		if !ok {
			writeErr(w, 400, "a descrição pode ter no máximo 500 caracteres")
			return
		}
		if tag, err := a.db.Exec(ctx, `UPDATE bingo_events SET description = $1 WHERE id = $2`, d, id); err != nil || tag.RowsAffected() == 0 {
			writeErr(w, 404, "evento não encontrado")
			return
		}
	}
	if in.Icon != nil {
		ic, ok := cleanIcon(*in.Icon)
		if !ok {
			writeErr(w, 400, "ícone inválido")
			return
		}
		if tag, err := a.db.Exec(ctx, `UPDATE bingo_events SET icon = $1 WHERE id = $2`, ic, id); err != nil || tag.RowsAffected() == 0 {
			writeErr(w, 404, "evento não encontrado")
			return
		}
	}
	if in.Happened != nil {
		var at *time.Time
		if *in.Happened {
			now := time.Now()
			at = &now
		}
		if tag, err := a.db.Exec(ctx, `UPDATE bingo_events SET happened = $1, happened_at = $2 WHERE id = $3`, *in.Happened, at, id); err != nil || tag.RowsAffected() == 0 {
			writeErr(w, 404, "evento não encontrado")
			return
		}
	}
	var label string
	var happened bool
	if err := a.db.QueryRow(ctx, `SELECT label, happened FROM bingo_events WHERE id = $1`, id).Scan(&label, &happened); err != nil {
		writeErr(w, 404, "evento não encontrado")
		return
	}
	if in.Happened != nil && *in.Happened {
		a.checkEvent(ctx, id, label)
	}
	writeJSON(w, 200, map[string]any{"id": id, "label": label, "happened": happened})
}

// cleanDescription aparece como tooltip na cartela: tira espaços das pontas, mantém quebras de linha, máx. 500 caracteres.
func cleanDescription(s string) (string, bool) {
	s = strings.TrimSpace(s)
	return s, len([]rune(s)) <= 500
}

var iconRe = regexp.MustCompile(`^(solid|regular|brands):[a-z0-9][a-z0-9-]{0,40}$`)

// cleanIcon valida o ícone do Font Awesome ("estilo:nome"); vazio = sem ícone.
func cleanIcon(s string) (string, bool) {
	s = strings.TrimSpace(s)
	return s, s == "" || iconRe.MatchString(s)
}

// DELETE /api/admin/bingo/events/{id} — só se nenhuma cartela usa o evento.
func (a *App) handleDeleteEvent(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	_, err = a.db.Exec(r.Context(), `DELETE FROM bingo_events WHERE id = $1`, id)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23503" {
			writeErr(w, 409, "esse evento já está em cartelas; exclua as cartelas antes")
			return
		}
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// ---------- cartelas ----------

// GET /api/admin/bingo/cards
func (a *App) handleAdminCards(w http.ResponseWriter, r *http.Request, _ User) {
	cards, err := a.loadCards(r.Context(), ``, nil, true)
	if err != nil {
		log.Printf("bingo: cartelas admin: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, cards)
}

// POST /api/admin/bingo/cards {userId, count, paid}
func (a *App) handleCreateCards(w http.ResponseWriter, r *http.Request, _ User) {
	var in struct {
		UserID int  `json:"userId"`
		Count  int  `json:"count"`
		Paid   bool `json:"paid"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	if in.Count < 1 || in.Count > 20 {
		writeErr(w, 400, "count deve estar entre 1 e 20")
		return
	}
	ctx := r.Context()
	var ok bool
	if err := a.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND username IS NOT NULL)`, in.UserID).Scan(&ok); err != nil || !ok {
		writeErr(w, 400, "usuário inválido (a pessoa precisa já ter entrado)")
		return
	}
	ids := []int{}
	for i := 0; i < in.Count; i++ {
		id, err := a.newCard(ctx, in.UserID, in.Paid, true)
		if err != nil {
			if strings.HasPrefix(err.Error(), "cadastre") {
				writeErr(w, 400, err.Error())
				return
			}
			log.Printf("bingo: criar cartela: %v", err)
			writeErr(w, 500, "erro interno")
			return
		}
		ids = append(ids, id)
	}
	if in.Paid {
		for _, id := range ids {
			a.checkCard(ctx, id, "")
		}
	}
	writeJSON(w, 201, map[string]any{"ids": ids})
}

// PUT /api/admin/bingo/cards/{id}/paid {paid} — ativa (ou desativa) a cartela.
func (a *App) handleSetPaid(w http.ResponseWriter, r *http.Request, _ User) {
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
	ctx := r.Context()
	q := `UPDATE bingo_cards SET paid_at = NULL WHERE id = $1`
	if in.Paid {
		q = `UPDATE bingo_cards SET paid_at = COALESCE(paid_at, now()) WHERE id = $1`
	}
	tag, err := a.db.Exec(ctx, q, id)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if tag.RowsAffected() == 0 {
		writeErr(w, 404, "cartela não encontrada")
		return
	}
	if in.Paid {
		a.checkCard(ctx, id, "") // ativada depois de eventos já terem acontecido: pode já ter bingo
	}
	writeJSON(w, 200, map[string]any{"id": id, "paid": in.Paid})
}

func (a *App) handleDeleteCard(w http.ResponseWriter, r *http.Request, _ User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	if _, err := a.db.Exec(r.Context(), `DELETE FROM bingo_cards WHERE id = $1`, id); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// ---------- avisos de bingo ----------

// GET /api/admin/bingo/alerts
func (a *App) handleAlerts(w http.ResponseWriter, r *http.Request, _ User) {
	rows, err := a.db.Query(r.Context(), `
		SELECT al.id, al.card_id, c.uuid::text, al.kind, COALESCE(e.label, ''), al.notified, al.created_at,
		       COALESCE(NULLIF(u.name, ''), u.username, ''), COALESCE(u.username, '')
		FROM bingo_alerts al
		JOIN bingo_cards c ON c.id = al.card_id
		JOIN users u ON u.id = c.user_id
		LEFT JOIN bingo_events e ON e.id = al.event_id
		ORDER BY al.created_at DESC, al.id DESC`)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer rows.Close()
	type row struct {
		ID        int       `json:"id"`
		CardID    int       `json:"cardId"`
		CardCode  string    `json:"cardCode"`
		Kind      string    `json:"kind"`
		Line      string    `json:"line"`
		Event     string    `json:"event"`
		Notified  bool      `json:"notified"`
		CreatedAt time.Time `json:"createdAt"`
		Name      string    `json:"name"`
		Username  string    `json:"username"`
	}
	out := []row{}
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.ID, &x.CardID, &x.CardCode, &x.Kind, &x.Event, &x.Notified, &x.CreatedAt, &x.Name, &x.Username); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		x.Line = lineLabel(x.Kind)
		out = append(out, x)
	}
	writeJSON(w, 200, out)
}

// POST /api/admin/bingo/notify-test — manda um aviso de teste e devolve o resultado na hora.
func (a *App) handleNotifyTest(w http.ResponseWriter, r *http.Request, _ User) {
	err := a.sendNotification(r.Context(), "Teste", "✅ Aviso de teste do bingo do TGA. Se você recebeu isto, os avisos de bingo vão chegar aqui.")
	if err != nil {
		writeJSON(w, 200, map[string]any{"ok": false, "error": err.Error(), "configured": strings.TrimSpace(a.cfg.NotifyURL) != ""})
		return
	}
	writeJSON(w, 200, map[string]any{"ok": true, "configured": true})
}

// ---------- configurações ----------

// GET /api/admin/bingo/settings
func (a *App) handleGetBingoSettings(w http.ResponseWriter, r *http.Request, _ User) {
	ctx := r.Context()
	var events int
	_ = a.db.QueryRow(ctx, `SELECT count(*) FROM bingo_events`).Scan(&events)
	open, reason := a.requestsOpen(ctx)
	writeJSON(w, 200, map[string]any{
		"requestsOpen":     a.setting(ctx, settingOpen) != "false", // chave manual
		"effectiveOpen":    open,
		"reason":           reason,
		"started":          a.bingoStarted(ctx),
		"paymentInfo":      a.setting(ctx, settingPay),
		"events":           events,
		"cardSize":         itemsPerCard,
		"pendingLimit":     pendingLimit,
		"notifyConfigured": strings.TrimSpace(a.cfg.NotifyURL) != "",
	})
}

// PUT /api/admin/bingo/settings {requestsOpen, paymentInfo}
func (a *App) handleSetBingoSettings(w http.ResponseWriter, r *http.Request, _ User) {
	var in struct {
		RequestsOpen bool   `json:"requestsOpen"`
		PaymentInfo  string `json:"paymentInfo"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	info := strings.TrimSpace(in.PaymentInfo)
	if len([]rune(info)) > 1000 {
		writeErr(w, 400, "as instruções de pagamento podem ter no máximo 1000 caracteres")
		return
	}
	open := "true"
	if !in.RequestsOpen {
		open = "false"
	}
	ctx := r.Context()
	for k, v := range map[string]string{settingOpen: open, settingPay: info} {
		if _, err := a.db.Exec(ctx,
			`INSERT INTO settings (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, k, v); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
	}
	writeJSON(w, 200, map[string]any{"requestsOpen": in.RequestsOpen, "paymentInfo": info})
}
