package main

import (
	"context"
	"fmt"
	"log"
	"math/rand/v2"
	"net/http"
	"strings"
	"time"
)

const (
	gridSize     = 25           // grade 5x5
	freePos      = 12           // célula do meio: coringa, sempre marcada
	itemsPerCard = gridSize - 1 // eventos sorteados por cartela (24)
	pendingLimit = 5            // cartelas aguardando pagamento por pessoa
	settingOpen  = "bingo_requests_open"
	settingPay   = "bingo_payment_info"
)

// ---------- linhas ----------

// completedLines devolve os tipos de bingo fechados: "row-1".."row-5", "col-1".."col-5",
// e "full" (cartela cheia). Diagonais NÃO contam como bingo.
func completedLines(m [gridSize]bool) []string {
	out := []string{}
	all := func(idx ...int) bool {
		for _, i := range idx {
			if !m[i] {
				return false
			}
		}
		return true
	}
	for r := 0; r < 5; r++ {
		if all(r*5, r*5+1, r*5+2, r*5+3, r*5+4) {
			out = append(out, fmt.Sprintf("row-%d", r+1))
		}
	}
	for c := 0; c < 5; c++ {
		if all(c, c+5, c+10, c+15, c+20) {
			out = append(out, fmt.Sprintf("col-%d", c+1))
		}
	}
	full := true
	for _, v := range m {
		full = full && v
	}
	if full {
		out = append(out, "full")
	}
	return out
}

func lineLabel(kind string) string {
	switch {
	case kind == "full":
		return "cartela cheia"
	case strings.HasPrefix(kind, "row-"):
		return "a linha " + strings.TrimPrefix(kind, "row-")
	case strings.HasPrefix(kind, "col-"):
		return "a coluna " + strings.TrimPrefix(kind, "col-")
	}
	return kind
}

// ---------- DTOs ----------

type itemDTO struct {
	Position    int    `json:"position"`
	Label       string `json:"label"`
	Description string `json:"description"` // opcional; vira tooltip na casa
	Icon        string `json:"icon"`        // opcional; "estilo:nome" do Font Awesome
	Happened    bool   `json:"happened"`
}

type cardDTO struct {
	ID        int        `json:"id"`
	Code      string     `json:"code"` // uuid público da cartela
	UserID    int        `json:"userId"`
	Username  string     `json:"username"`
	Name      string     `json:"name"`
	Status    string     `json:"status"` // "pendente" (aguardando pagamento) | "ativa"
	CreatedAt time.Time  `json:"createdAt"`
	PaidAt    *time.Time `json:"paidAt"`
	ByAdmin   bool       `json:"byAdmin"`
	Items     []itemDTO  `json:"items"` // vazio enquanto pendente (para não dar para escolher a melhor antes de pagar)
	Marked    int        `json:"marked"`
	Lines     []string   `json:"lines"`
}

// loadCards carrega cartelas (com itens e linhas) para o filtro dado. Se showPending for
// falso, o conteúdo das cartelas pendentes é omitido.
func (a *App) loadCards(ctx context.Context, where string, args []any, showPending bool) ([]cardDTO, error) {
	rows, err := a.db.Query(ctx, `
		SELECT c.id, c.uuid::text, c.user_id, COALESCE(u.username, ''), COALESCE(NULLIF(u.name, ''), u.username, ''),
		       c.paid_at, c.created_at, c.by_admin
		FROM bingo_cards c JOIN users u ON u.id = c.user_id `+where+` ORDER BY c.id`, args...)
	if err != nil {
		return nil, err
	}
	cards := []cardDTO{}
	ids := []int32{}
	idx := map[int]int{}
	for rows.Next() {
		var c cardDTO
		if err := rows.Scan(&c.ID, &c.Code, &c.UserID, &c.Username, &c.Name, &c.PaidAt, &c.CreatedAt, &c.ByAdmin); err != nil {
			rows.Close()
			return nil, err
		}
		c.Status = "pendente"
		if c.PaidAt != nil {
			c.Status = "ativa"
		}
		c.Items = []itemDTO{}
		c.Lines = []string{}
		idx[c.ID] = len(cards)
		ids = append(ids, int32(c.ID))
		cards = append(cards, c)
	}
	rows.Close()
	if len(cards) == 0 {
		return cards, nil
	}

	irows, err := a.db.Query(ctx, `
		SELECT i.card_id, i.position, e.label, e.description, e.icon, e.happened
		FROM bingo_card_items i JOIN bingo_events e ON e.id = i.event_id
		WHERE i.card_id = ANY($1) ORDER BY i.card_id, i.position`, ids)
	if err != nil {
		return nil, err
	}
	defer irows.Close()
	marks := map[int]*[gridSize]bool{}
	for irows.Next() {
		var cid int
		var it itemDTO
		if err := irows.Scan(&cid, &it.Position, &it.Label, &it.Description, &it.Icon, &it.Happened); err != nil {
			return nil, err
		}
		i := idx[cid]
		if cards[i].Status == "pendente" && !showPending {
			continue
		}
		cards[i].Items = append(cards[i].Items, it)
		if it.Happened {
			cards[i].Marked++
		}
		if marks[cid] == nil {
			marks[cid] = &[gridSize]bool{freePos: true} // o coringa do meio já vem marcado
		}
		marks[cid][it.Position] = it.Happened
	}
	for cid, m := range marks {
		cards[idx[cid]].Lines = completedLines(*m)
	}
	return cards, nil
}

// ---------- estado das solicitações ----------

func (a *App) bingoStarted(ctx context.Context) bool {
	var any bool
	_ = a.db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM bingo_events WHERE happened)`).Scan(&any)
	return any
}

// requestsOpen: o usuário só pode pedir cartela se o admin não fechou E nenhum evento aconteceu ainda
// (cartela gerada depois já nasceria com eventos acontecidos).
func (a *App) requestsOpen(ctx context.Context) (bool, string) {
	if a.setting(ctx, settingOpen) == "false" {
		return false, "As solicitações de cartela estão fechadas pelo organizador."
	}
	if a.bingoStarted(ctx) {
		return false, "O bingo já começou, então não dá mais para solicitar cartelas."
	}
	return true, ""
}

// GET /api/bingo/events — público: todos os eventos do bingo, a descrição (se tiver) e se já aconteceram.
func (a *App) handlePublicEvents(w http.ResponseWriter, r *http.Request) {
	rows, err := a.db.Query(r.Context(), `
		SELECT id, label, description, icon, happened, happened_at
		FROM bingo_events ORDER BY id`)
	if err != nil {
		log.Printf("bingo: eventos públicos: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}
	defer rows.Close()
	type row struct {
		ID          int        `json:"id"`
		Label       string     `json:"label"`
		Description string     `json:"description"`
		Icon        string     `json:"icon"`
		Happened    bool       `json:"happened"`
		HappenedAt  *time.Time `json:"happenedAt"`
	}
	out := []row{}
	for rows.Next() {
		var x row
		if err := rows.Scan(&x.ID, &x.Label, &x.Description, &x.Icon, &x.Happened, &x.HappenedAt); err != nil {
			writeErr(w, 500, "erro interno")
			return
		}
		out = append(out, x)
	}
	writeJSON(w, 200, out)
}

// ---------- usuário ----------

// GET /api/bingo/cards
func (a *App) handleMyCards(w http.ResponseWriter, r *http.Request, u User) {
	ctx := r.Context()
	cards, err := a.loadCards(ctx, `WHERE c.user_id = $1`, []any{u.ID}, false)
	if err != nil {
		log.Printf("bingo: minhas cartelas: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}
	open, reason := a.requestsOpen(ctx)
	pending := 0
	for _, c := range cards {
		if c.Status == "pendente" {
			pending++
		}
	}
	var events int
	_ = a.db.QueryRow(ctx, `SELECT count(*) FROM bingo_events`).Scan(&events)
	if open && events < itemsPerCard {
		open, reason = false, "O bingo ainda não está pronto para receber cartelas."
	}
	if open && pending >= pendingLimit {
		open, reason = false, fmt.Sprintf("Você já tem %d cartelas aguardando pagamento. Conclua o pagamento antes de pedir outra.", pendingLimit)
	}
	writeJSON(w, 200, map[string]any{
		"canRequest":  open,
		"reason":      reason,
		"paymentInfo": a.setting(ctx, settingPay),
		"started":     a.bingoStarted(ctx),
		"cards":       cards,
	})
}

// newCard sorteia 24 eventos (o do meio é o coringa) distintos e cria a cartela (paga ou não).
func (a *App) newCard(ctx context.Context, userID int, paid, byAdmin bool) (int, error) {
	rows, err := a.db.Query(ctx, `SELECT id FROM bingo_events`)
	if err != nil {
		return 0, err
	}
	var pool []int
	for rows.Next() {
		var id int
		if err := rows.Scan(&id); err != nil {
			rows.Close()
			return 0, err
		}
		pool = append(pool, id)
	}
	rows.Close()
	if len(pool) < itemsPerCard {
		return 0, fmt.Errorf("cadastre pelo menos %d eventos antes de gerar cartelas (hoje há %d)", itemsPerCard, len(pool))
	}
	rand.Shuffle(len(pool), func(i, j int) { pool[i], pool[j] = pool[j], pool[i] })

	tx, err := a.db.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer tx.Rollback(ctx)
	var cardID int
	var paidAt *time.Time
	if paid {
		now := time.Now()
		paidAt = &now
	}
	if err := tx.QueryRow(ctx, `INSERT INTO bingo_cards (user_id, paid_at, by_admin) VALUES ($1, $2, $3) RETURNING id`,
		userID, paidAt, byAdmin).Scan(&cardID); err != nil {
		return 0, err
	}
	next := 0
	for pos := 0; pos < gridSize; pos++ {
		if pos == freePos {
			continue
		}
		if _, err := tx.Exec(ctx, `INSERT INTO bingo_card_items (card_id, position, event_id) VALUES ($1, $2, $3)`, cardID, pos, pool[next]); err != nil {
			return 0, err
		}
		next++
	}
	return cardID, tx.Commit(ctx)
}

// POST /api/bingo/cards — o usuário pede uma cartela; ela nasce pendente (sem pagamento).
func (a *App) handleRequestCard(w http.ResponseWriter, r *http.Request, u User) {
	ctx := r.Context()
	if open, reason := a.requestsOpen(ctx); !open {
		writeErr(w, 423, reason)
		return
	}
	var pending int
	if err := a.db.QueryRow(ctx, `SELECT count(*) FROM bingo_cards WHERE user_id = $1 AND paid_at IS NULL`, u.ID).Scan(&pending); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if pending >= pendingLimit {
		writeErr(w, 429, fmt.Sprintf("você já tem %d cartelas aguardando pagamento", pendingLimit))
		return
	}
	id, err := a.newCard(ctx, u.ID, false, false)
	if err != nil {
		if strings.HasPrefix(err.Error(), "cadastre") {
			writeErr(w, 423, "O bingo ainda não está pronto para receber cartelas.")
			return
		}
		log.Printf("bingo: pedir cartela: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 201, map[string]any{"id": id, "status": "pendente"})
}

// DELETE /api/bingo/cards/{id} — o usuário cancela uma cartela SUA que ainda está pendente.
// Cartela já paga/ativa só o organizador mexe (envolve dinheiro).
func (a *App) handleCancelCard(w http.ResponseWriter, r *http.Request, u User) {
	id, err := pathID(r, "id")
	if err != nil {
		writeErr(w, 400, err.Error())
		return
	}
	tag, err := a.db.Exec(r.Context(), `DELETE FROM bingo_cards WHERE id = $1 AND user_id = $2 AND paid_at IS NULL`, id, u.ID)
	if err != nil {
		log.Printf("bingo: cancelar cartela: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}
	if tag.RowsAffected() == 0 {
		var paid bool
		if err := a.db.QueryRow(r.Context(), `SELECT paid_at IS NOT NULL FROM bingo_cards WHERE id = $1 AND user_id = $2`, id, u.ID).Scan(&paid); err == nil && paid {
			writeErr(w, 409, "Essa cartela já está ativa. Fale com o organizador para cancelar.")
			return
		}
		writeErr(w, 404, "cartela não encontrada")
		return
	}
	writeJSON(w, 200, map[string]bool{"ok": true})
}

// ---------- detecção de bingo + aviso ----------

// checkCard recalcula as linhas fechadas de uma cartela ATIVA, registra as novas e avisa.
func (a *App) checkCard(ctx context.Context, cardID int, trigger string) {
	var username, name, code string
	var paid bool
	if err := a.db.QueryRow(ctx, `
		SELECT COALESCE(u.username, ''), COALESCE(NULLIF(u.name, ''), u.username, ''), c.paid_at IS NOT NULL, c.uuid::text
		FROM bingo_cards c JOIN users u ON u.id = c.user_id WHERE c.id = $1`, cardID).Scan(&username, &name, &paid, &code); err != nil || !paid {
		return
	}
	rows, err := a.db.Query(ctx, `
		SELECT i.position, e.happened FROM bingo_card_items i
		JOIN bingo_events e ON e.id = i.event_id WHERE i.card_id = $1`, cardID)
	if err != nil {
		log.Printf("bingo: checkCard: %v", err)
		return
	}
	m := [gridSize]bool{freePos: true} // coringa do meio conta como marcado
	for rows.Next() {
		var pos int
		var h bool
		if rows.Scan(&pos, &h) == nil {
			m[pos] = h
		}
	}
	rows.Close()

	for _, kind := range completedLines(m) {
		var alertID int
		err := a.db.QueryRow(ctx, `
			INSERT INTO bingo_alerts (card_id, kind, event_id)
			VALUES ($1, $2, (SELECT id FROM bingo_events WHERE label = $3 LIMIT 1))
			ON CONFLICT (card_id, kind) DO NOTHING RETURNING id`, cardID, kind, trigger).Scan(&alertID)
		if err != nil { // pgx.ErrNoRows = já avisado antes
			continue
		}
		who := name
		if username != "" && username != name {
			who = fmt.Sprintf("%s (@%s)", name, username)
		}
		body := fmt.Sprintf("🎉 BINGO! %s fechou %s na cartela #%s.", who, lineLabel(kind), code)
		if trigger != "" {
			body += fmt.Sprintf(" Último evento: %s.", trigger)
		}
		log.Print(body)
		a.notifyAsync(alertID, "BINGO!", body)
	}
}

// checkEvent verifica todas as cartelas ativas que contêm o evento.
func (a *App) checkEvent(ctx context.Context, eventID int, label string) {
	rows, err := a.db.Query(ctx, `
		SELECT DISTINCT i.card_id FROM bingo_card_items i
		JOIN bingo_cards c ON c.id = i.card_id
		WHERE i.event_id = $1 AND c.paid_at IS NOT NULL`, eventID)
	if err != nil {
		log.Printf("bingo: checkEvent: %v", err)
		return
	}
	var ids []int
	for rows.Next() {
		var id int
		if rows.Scan(&id) == nil {
			ids = append(ids, id)
		}
	}
	rows.Close()
	for _, id := range ids {
		a.checkCard(ctx, id, label)
	}
}
