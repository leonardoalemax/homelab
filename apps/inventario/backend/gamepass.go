package main

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// Catálogo do Game Pass. As listas ("sigls") são públicas, as mesmas que a
// página do Game Pass em xbox.com usa; nome, capa e a data de fim de cada jogo
// vêm do catálogo da Microsoft Store (displaycatalog).
//
// Data de saída: o catálogo dá um fim para a oferta do Game Pass de todo jogo,
// mas na maioria é só o contrato que vai sendo renovado (quase tudo "acaba" na
// mesma semana). Ela só vale para os jogos da lista "Saindo em breve"; os
// outros ficam sem data (TBD).
//
// Com uma assinatura do Game Pass ativa (tabela subscriptions, serviço "Xbox
// Game Pass"), os jogos do plano entram na biblioteca da conta da assinatura
// com a modalidade "Game Pass"; os que saem do catálogo (ou todos, se a
// assinatura venceu) saem da biblioteca, como na remoção da extensão.

const (
	gamePassModality = "Game Pass"
	gamePassService  = "Xbox Game Pass"
	gamePassStore    = xboxStore

	siglPC      = "fdd9e2a7-0fee-49f6-ad69-4354098401ff" // todos os jogos para PC
	siglConsole = "f6f1f99f-9b49-4ccd-b3bf-4d9767a77f5e" // todos os jogos para console
	siglLeaving = "393f05bf-e596-4ef6-9487-6d4fa0eab987" // saindo em breve
)

var (
	gamePassSiglURL    = "https://catalog.gamepass.com/sigls/v2"
	gamePassCatalogURL = "https://displaycatalog.mp.microsoft.com/v7.0/products"
)

type gamePassGame struct {
	ProductID   string     `json:"product_id" db:"product_id"`
	Name        string     `json:"name" db:"name"`
	CoverURL    *string    `json:"cover_url" db:"cover_url"`
	StoreURL    string     `json:"store_url" db:"store_url"`
	PC          bool       `json:"pc" db:"pc"`
	Console     bool       `json:"console" db:"console"`
	LeavingAt   *time.Time `json:"leaving_at" db:"leaving_at"`
	GameID      *int64     `json:"game_id" db:"game_id"`   // cópia "Game Pass" na coleção
	OwnedID     *int64     `json:"owned_id" db:"owned_id"` // cópia comprada (Licença, grátis…), se houver
	FirstSeenAt time.Time  `json:"first_seen_at" db:"first_seen_at"`
	SeenAt      time.Time  `json:"seen_at" db:"seen_at"`
	RemovedAt   *time.Time `json:"removed_at" db:"removed_at"`
}

type gamePassStatus struct {
	Running    bool                   `json:"running"`
	StartedAt  *time.Time             `json:"started_at"`
	FinishedAt *time.Time             `json:"finished_at"`
	Games      int                    `json:"games"`   // no catálogo
	Leaving    int                    `json:"leaving"` // com data de saída
	Library    *gamePassLibraryResult `json:"library"`
	Error      string                 `json:"error,omitempty"`
}

// o que o sync mudou na coleção; Plan vazio = sem assinatura ativa
type gamePassLibraryResult struct {
	Account string   `json:"account"`
	Plan    string   `json:"plan"`
	Added   []string `json:"added"`
	Removed []string `json:"removed"`
}

type gamePassJob struct {
	mu sync.Mutex
	st gamePassStatus
}

// syncGamePassAsync roda o sync em segundo plano; false se já está rodando.
func (s *server) syncGamePassAsync() bool {
	s.gamepass.mu.Lock()
	if s.gamepass.st.Running {
		s.gamepass.mu.Unlock()
		return false
	}
	now := time.Now()
	s.gamepass.st = gamePassStatus{Running: true, StartedAt: &now}
	s.gamepass.mu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Minute)
		defer cancel()
		st, err := s.syncGamePass(ctx)
		end := time.Now()
		s.gamepass.mu.Lock()
		st.Running, st.StartedAt, st.FinishedAt = false, &now, &end
		if err != nil {
			st.Error = err.Error()
			log.Printf("game pass: %v", err)
		}
		s.gamepass.st = st
		s.gamepass.mu.Unlock()
		// cópias novas na coleção: liga ao IGDB e busca os tempos, como nos outros imports
		if err == nil && st.Library != nil && len(st.Library.Added) > 0 && igdbConfigured() {
			s.startTTBSync(false)
		}
	}()
	return true
}

// GET /api/sync/gamepass: andamento/resultado do último sync.
// POST /api/sync/gamepass: dispara o sync (202; 409 se já está rodando).
func (s *server) gamePassStatus(w http.ResponseWriter, r *http.Request) {
	s.gamepass.mu.Lock()
	st := s.gamepass.st
	s.gamepass.mu.Unlock()
	reply(w, st, nil)
}

func (s *server) startGamePass(w http.ResponseWriter, r *http.Request) {
	if !s.syncGamePassAsync() {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "o sync do Game Pass já está rodando"})
		return
	}
	writeJSON(w, http.StatusAccepted, map[string]bool{"started": true})
}

// GET /api/gamepass: o catálogo atual (sem os que saíram), com a assinatura
// ativa, se houver.
func (s *server) gamePassList(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	rows, err := s.db.Query(ctx, `SELECT * FROM gamepass_games WHERE removed_at IS NULL
		ORDER BY leaving_at NULLS LAST, lower(name)`)
	if err != nil {
		reply(w, nil, err)
		return
	}
	games, err := pgx.CollectRows(rows, pgx.RowToStructByName[gamePassGame])
	if err != nil {
		reply(w, nil, err)
		return
	}
	sub, err := activeGamePass(ctx, s.db)
	var synced *time.Time
	if err == nil {
		err = s.db.QueryRow(ctx, `SELECT max(seen_at) FROM gamepass_games`).Scan(&synced)
	}
	reply(w, map[string]any{"games": games, "subscription": sub, "synced_at": synced}, err)
}

// activeGamePass: a assinatura do Game Pass em vigor (nil se não há).
func activeGamePass(ctx context.Context, q querier) (*Subscription, error) {
	rows, err := q.Query(ctx, `SELECT * FROM subscriptions WHERE service = $1
		AND (expires_at IS NULL OR expires_at > now() OR auto_renew)
		ORDER BY expires_at DESC NULLS FIRST LIMIT 1`, gamePassService)
	if err != nil {
		return nil, err
	}
	subs, err := pgx.CollectRows(rows, pgx.RowToStructByName[Subscription])
	if err != nil || len(subs) == 0 {
		return nil, err
	}
	return &subs[0], nil
}

// gamePassPlan diz quais listas o plano inclui. Essential tem um catálogo
// pequeno e separado, que estas listas não dão.
func gamePassPlan(plan string) (pc, console bool) {
	p := strings.ToLower(plan)
	switch {
	case strings.Contains(p, "ultimate"), strings.Contains(p, "premium"):
		return true, true
	case strings.Contains(p, "pc"):
		return true, false
	}
	return false, false
}

type gamePassProduct struct {
	name, cover string
	end         *time.Time // fim da oferta do Game Pass no catálogo
}

func (s *server) syncGamePass(ctx context.Context) (gamePassStatus, error) {
	st := gamePassStatus{}
	client := &http.Client{Timeout: 30 * time.Second}
	pc, err := gamePassSigl(ctx, client, siglPC)
	if err != nil {
		return st, err
	}
	console, err := gamePassSigl(ctx, client, siglConsole)
	if err != nil {
		return st, err
	}
	leaving, err := gamePassSigl(ctx, client, siglLeaving)
	if err != nil {
		return st, err
	}
	if len(pc)+len(console) == 0 {
		return st, fmt.Errorf("listas do Game Pass vieram vazias")
	}
	inPC, inConsole, isLeaving := set(pc), set(console), set(leaving)
	ids := map[string]bool{}
	for _, l := range [][]string{pc, console, leaving} {
		for _, id := range l {
			ids[id] = true
		}
	}
	all := make([]string, 0, len(ids))
	for id := range ids {
		all = append(all, id)
	}
	sort.Strings(all)
	products, err := gamePassProducts(ctx, client, all)
	if err != nil {
		return st, err
	}

	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := time.Now()
		for _, id := range all {
			p, ok := products[id]
			if !ok || p.name == "" {
				continue // o catálogo da loja não conhece (produto retirado)
			}
			var leave *time.Time
			if isLeaving[id] && p.end != nil {
				leave = p.end
				st.Leaving++
			}
			var cover *string
			if p.cover != "" {
				cover = &p.cover
			}
			_, err := tx.Exec(ctx, `INSERT INTO gamepass_games (product_id, name, cover_url, store_url, pc, console, leaving_at, seen_at)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
				ON CONFLICT (product_id) DO UPDATE SET name = $2, cover_url = $3, store_url = $4, pc = $5, console = $6,
					leaving_at = $7, seen_at = $8, removed_at = NULL`,
				id, p.name, cover, "https://www.xbox.com/pt-BR/games/store/p/"+id, inPC[id], inConsole[id], leave, now)
			if err != nil {
				return fmt.Errorf("%s: %w", p.name, err)
			}
			st.Games++
		}
		if _, err := tx.Exec(ctx, `UPDATE gamepass_games SET removed_at = $1 WHERE seen_at < $1 AND removed_at IS NULL`, now); err != nil {
			return err
		}
		if err := s.gamePassLibrary(ctx, tx, &st); err != nil {
			return err
		}
		// liga o catálogo às cópias da coleção: a do Game Pass e a comprada
		gpIdx, err := loadLibraryIndex(ctx, tx, gamePassStore, true)
		if err != nil {
			return err
		}
		ownIdx, err := loadLibraryIndex(ctx, tx, gamePassStore, false)
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT product_id, name FROM gamepass_games`)
		if err != nil {
			return err
		}
		type link struct{ gp, own *int64 }
		links := map[string]link{}
		for rows.Next() {
			var id, name string
			if err := rows.Scan(&id, &name); err != nil {
				return err
			}
			var l link
			if g, ok := gpIdx[normTitle(name)]; ok {
				l.gp = &g.ID
			}
			if g, ok := ownIdx[normTitle(name)]; ok {
				l.own = &g.ID
			}
			links[id] = l
		}
		rows.Close()
		for id, l := range links {
			if _, err := tx.Exec(ctx, `UPDATE gamepass_games SET game_id = $2, owned_id = $3 WHERE product_id = $1
				AND (game_id IS DISTINCT FROM $2 OR owned_id IS DISTINCT FROM $3)`, id, l.gp, l.own); err != nil {
				return err
			}
		}
		return nil
	})
	return st, err
}

// gamePassLibrary põe os jogos do plano ativo na biblioteca da conta da
// assinatura e tira as cópias "Game Pass" que não estão mais nele.
func (s *server) gamePassLibrary(ctx context.Context, tx pgx.Tx, st *gamePassStatus) error {
	sub, err := activeGamePass(ctx, tx)
	if err != nil {
		return err
	}
	var wantPC, wantConsole bool
	if sub != nil {
		wantPC, wantConsole = gamePassPlan(sub.Plan)
	}
	idx, err := loadLibraryIndex(ctx, tx, gamePassStore, true)
	if err != nil {
		return err
	}
	keep := map[string]bool{}
	st.Library = &gamePassLibraryResult{Added: []string{}, Removed: []string{}}
	if sub != nil {
		st.Library.Account, st.Library.Plan = sub.Account, sub.Plan
	}
	if sub != nil && (wantPC || wantConsole) {
		rows, err := tx.Query(ctx, `SELECT * FROM gamepass_games WHERE removed_at IS NULL ORDER BY lower(name)`)
		if err != nil {
			return err
		}
		games, err := pgx.CollectRows(rows, pgx.RowToStructByName[gamePassGame])
		if err != nil {
			return err
		}
		for _, g := range games {
			platforms := []string{}
			if wantPC && g.PC {
				platforms = append(platforms, "PC")
			}
			if wantConsole && g.Console {
				platforms = append(platforms, "Xbox Series X|S")
			}
			if len(platforms) == 0 {
				continue
			}
			title := strings.Join(strings.Fields(strings.NewReplacer("™", "", "®", "", "©", "").Replace(g.Name)), " ")
			keep[normTitle(title)] = true
			cover := ""
			if g.CoverURL != nil {
				cover = *g.CoverURL
			}
			out, err := upsertLibraryGame(ctx, tx, idx, gamePassStore, sub.Account, libraryGame{
				Title: title, Platforms: platforms, Modality: gamePassModality, CoverURL: cover,
				ExternalIDs: []string{"ms:" + g.ProductID},
			})
			if err != nil {
				return fmt.Errorf("%s: %w", title, err)
			}
			if out == libraryCreated {
				st.Library.Added = append(st.Library.Added, title)
			}
		}
	}
	// cópias de assinatura fora do plano/catálogo (ou de assinatura vencida)
	byAccount := map[string][]string{}
	for k, g := range idx {
		if g.Modality != gamePassModality || keep[k] || !g.AutoSync {
			continue
		}
		for _, a := range g.Accounts {
			byAccount[a] = append(byAccount[a], g.Title)
		}
	}
	for acc, titles := range byAccount {
		res := pruneResult{}
		if err := pruneLibrary(ctx, tx, idx, acc, titles, &res); err != nil {
			return err
		}
		st.Library.Removed = append(st.Library.Removed, res.Deleted...)
		st.Library.Removed = append(st.Library.Removed, res.Unlinked...)
	}
	return nil
}

func set(list []string) map[string]bool {
	m := make(map[string]bool, len(list))
	for _, v := range list {
		m[v] = true
	}
	return m
}

// gamePassSigl: os productIds de uma lista (o 1º item é o cabeçalho da lista).
func gamePassSigl(ctx context.Context, client *http.Client, id string) ([]string, error) {
	u := gamePassSiglURL + "?" + url.Values{"id": {id}, "language": {"pt-br"}, "market": {"BR"}}.Encode()
	var items []struct {
		ID string `json:"id"`
	}
	if err := getJSON(ctx, client, u, &items); err != nil {
		return nil, fmt.Errorf("lista do Game Pass %s: %w", id, err)
	}
	out := []string{}
	for _, it := range items {
		if it.ID != "" {
			out = append(out, it.ID)
		}
	}
	return out, nil
}

type msProduct struct {
	ProductID           string `json:"ProductId"`
	LocalizedProperties []struct {
		ProductTitle string `json:"ProductTitle"`
		Images       []struct {
			ImagePurpose string `json:"ImagePurpose"`
			URI          string `json:"Uri"`
		} `json:"Images"`
	} `json:"LocalizedProperties"`
	DisplaySkuAvailabilities []struct {
		Availabilities []struct {
			Conditions struct {
				EndDate time.Time `json:"EndDate"`
			} `json:"Conditions"`
			Remediations []struct {
				BigID string `json:"BigId"`
			} `json:"Remediations"`
		} `json:"Availabilities"`
	} `json:"DisplaySkuAvailabilities"`
}

// gamePassProducts busca nome, capa e o fim da oferta do Game Pass, de 20 em 20.
func gamePassProducts(ctx context.Context, client *http.Client, ids []string) (map[string]gamePassProduct, error) {
	out := map[string]gamePassProduct{}
	for i := 0; i < len(ids); i += 20 {
		batch := ids[i:min(i+20, len(ids))]
		u := gamePassCatalogURL + "?" + url.Values{
			"bigIds": {strings.Join(batch, ",")}, "market": {"BR"}, "languages": {"pt-br"}, "MS-CV": {"inventario.0"},
		}.Encode()
		var body struct {
			Products []msProduct `json:"Products"`
		}
		if err := getJSON(ctx, client, u, &body); err != nil {
			return nil, fmt.Errorf("catálogo da Microsoft Store: %w", err)
		}
		for _, p := range body.Products {
			out[p.ProductID] = msGamePassProduct(p)
		}
	}
	return out, nil
}

func msGamePassProduct(p msProduct) gamePassProduct {
	var g gamePassProduct
	if len(p.LocalizedProperties) > 0 {
		lp := p.LocalizedProperties[0]
		g.name = strings.TrimSpace(lp.ProductTitle)
		pick := map[string]string{}
		for _, im := range lp.Images {
			if _, ok := pick[im.ImagePurpose]; !ok {
				pick[im.ImagePurpose] = im.URI
			}
		}
		for _, k := range []string{"Poster", "BoxArt", "Tile"} {
			if v := pick[k]; v != "" {
				if strings.HasPrefix(v, "//") {
					v = "https:" + v
				}
				g.cover = v
				break
			}
		}
	}
	// fim da oferta: a disponibilidade que vende a assinatura (Remediation com
	// um produto do Game Pass, CFQ7TTC0…). Datas "infinitas" (ano 9998) não contam.
	for _, sku := range p.DisplaySkuAvailabilities {
		for _, a := range sku.Availabilities {
			gp := false
			for _, r := range a.Remediations {
				if strings.HasPrefix(r.BigID, "CFQ7TTC0") {
					gp = true
				}
			}
			end := a.Conditions.EndDate
			if !gp || end.IsZero() || end.Year() > 2200 {
				continue
			}
			// 2027-01-01T09:59:59Z é "sai no fim de 31/12": o dia de saída é o
			// dia anterior ao fim no fuso de São Paulo.
			d := gamePassLeaveDay(end)
			if g.end == nil || d.Before(*g.end) {
				g.end = &d
			}
		}
	}
	return g
}

func gamePassLeaveDay(end time.Time) time.Time {
	loc, err := time.LoadLocation("America/Sao_Paulo")
	if err != nil {
		loc = time.FixedZone("BRT", -3*3600)
	}
	l := end.In(loc).Add(-12 * time.Hour)
	return time.Date(l.Year(), l.Month(), l.Day(), 0, 0, 0, 0, time.UTC)
}

func getJSON(ctx context.Context, client *http.Client, u string, v any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Accept", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("HTTP %d", res.StatusCode)
	}
	return json.NewDecoder(res.Body).Decode(v)
}
