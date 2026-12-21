package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// Títulos: um jogo só por id do IGDB (tabela titles), com os dados de lá em
// cache. As cópias das bibliotecas (games.title_id, mantido pelo banco a
// partir de games.igdb_id) e os troféus/conquistas (title_ref nas tabelas de
// PSN, Steam e Xbox) apontam para ele. A página /jogo/{id} do front lê tudo
// por GET /api/titles/{id}.
//
// Jogos sem IGDB não têm título: a coleção mostra a cópia com os dados do
// sync, e a página de troféus mostra o jogo com os dados do troféu.

type Title struct {
	ID              int64      `json:"id" db:"id"`
	IgdbID          int64      `json:"igdb_id" db:"igdb_id"`
	Name            string     `json:"name" db:"name"`
	URL             *string    `json:"url" db:"url"`
	CoverURL        *string    `json:"cover_url" db:"cover_url"`
	ReleaseDate     *time.Time `json:"release_date" db:"release_date"`
	Platforms       []string   `json:"platforms" db:"platforms"`
	ParentID        *int64     `json:"parent_id" db:"parent_id"`
	Hours           *float64   `json:"hours" db:"hours"`
	HoursFromParent bool       `json:"hours_from_parent" db:"hours_from_parent"`
	FetchedAt       *time.Time `json:"fetched_at" db:"fetched_at"`
}

// Tabelas de troféus/conquistas e a coluna que identifica o jogo em cada uma.
type trophyTable struct {
	platform string // psn, steam, xbox
	table    string
	key      string
	ext      string // SQL (alias t): ids externos do jogo, com prefixo (ver games.external_ids)
}

var trophyTables = []trophyTable{
	{"psn", "psn_trophy_titles", "np_communication_id",
		`ARRAY(SELECT 'psn:' || m.np_title_id FROM psn_np_title_ids m WHERE m.account = t.account AND m.np_communication_id = t.np_communication_id)`},
	{"steam", "steam_achievement_titles", "app_id", `ARRAY['steam:' || t.app_id]`},
	{"xbox", "xbox_achievement_titles", "title_id", `ARRAY(SELECT 'ms:' || t.product_id WHERE t.product_id <> '')`},
}

func trophyTableFor(platform string) (trophyTable, bool) {
	for _, t := range trophyTables {
		if t.platform == platform {
			return t, true
		}
	}
	return trophyTable{}, false
}

// GET /api/titles/{id}: o título, as cópias da coleção e os troféus/conquistas
// ligados, por plataforma.
func (s *server) titleDetail(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	ctx := r.Context()
	rows, err := s.db.Query(ctx, "SELECT * FROM titles WHERE id = $1", id)
	if err != nil {
		reply(w, nil, err)
		return
	}
	t, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[Title])
	if errors.Is(err, pgx.ErrNoRows) {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "título não encontrado"})
		return
	}
	if err != nil {
		reply(w, nil, err)
		return
	}
	out := map[string]any{"title": t}
	collect := func(key, q string, fn func(pgx.Rows) (any, error)) {
		if err != nil {
			return
		}
		var rows pgx.Rows
		if rows, err = s.db.Query(ctx, q, id); err == nil {
			out[key], err = fn(rows)
		}
	}
	collect("copies", "SELECT * FROM games_view WHERE title_id = $1 ORDER BY store, title, id", func(r pgx.Rows) (any, error) {
		return pgx.CollectRows(r, pgx.RowToStructByName[Game])
	})
	collect("psn", "SELECT * FROM psn_trophy_titles WHERE title_ref = $1 ORDER BY account, name", func(r pgx.Rows) (any, error) {
		return pgx.CollectRows(r, pgx.RowToStructByName[trophyTitle])
	})
	collect("steam", "SELECT * FROM steam_achievement_titles WHERE title_ref = $1 ORDER BY account, name", func(r pgx.Rows) (any, error) {
		return pgx.CollectRows(r, pgx.RowToStructByName[achievementTitle])
	})
	collect("xbox", "SELECT * FROM xbox_achievement_titles WHERE title_ref = $1 ORDER BY account, name", func(r pgx.Rows) (any, error) {
		return pgx.CollectRows(r, pgx.RowToStructByName[xboxTitle])
	})
	reply(w, out, err)
}

// trophyLink é um jogo de troféus/conquistas de uma conta, para ligar à mão.
type trophyLink struct {
	Platform    string  `json:"platform" db:"platform"`
	Account     string  `json:"account" db:"account"`
	Key         string  `json:"key" db:"key"`
	Name        string  `json:"name" db:"name"`
	IconURL     *string `json:"icon_url" db:"icon_url"`
	TitleRef    *int64  `json:"title_ref" db:"title_ref"`
	TitleManual bool    `json:"title_manual" db:"title_manual"`
}

// GET /api/trophy-links?q=nome[&platform=psn|steam|xbox][&unlinked=true]
// lista jogos de troféus/conquistas (todas as contas) para ligar à mão.
func (s *server) trophyLinks(w http.ResponseWriter, r *http.Request) {
	qs := r.URL.Query()
	var parts []string
	for _, t := range trophyTables {
		if p := qs.Get("platform"); p != "" && p != t.platform {
			continue
		}
		parts = append(parts, fmt.Sprintf(`SELECT '%s' AS platform, account, %s::text AS key, name, icon_url, title_ref, title_manual FROM %s`, t.platform, t.key, t.table))
	}
	if len(parts) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "platform deve ser psn, steam ou xbox"})
		return
	}
	q := "SELECT * FROM (" + strings.Join(parts, " UNION ALL ") + `) x
		WHERE ($1 = '' OR search_key(name) LIKE '%' || $1 || '%') AND (NOT $2 OR title_ref IS NULL)
		ORDER BY lower(name), platform, account LIMIT 50`
	rows, err := s.db.Query(r.Context(), q, searchKey(qs.Get("q")), qs.Get("unlinked") == "true")
	if err != nil {
		reply(w, nil, err)
		return
	}
	out, err := pgx.CollectRows(rows, pgx.RowToStructByName[trophyLink])
	reply(w, out, err)
}

// PUT /api/trophy-links {"platform": "psn", "account": "...", "key": "NPWR...", "title_id": 12}
// liga (ou, com title_id null, desliga) um jogo de troféus a um título. A
// escolha é marcada como manual: a ligação automática não mexe mais nela.
func (s *server) setTrophyLink(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Platform string `json:"platform"`
		Account  string `json:"account"`
		Key      string `json:"key"`
		TitleID  *int64 `json:"title_id"`
	}
	if !decode(w, r, &in) {
		return
	}
	t, ok := trophyTableFor(in.Platform)
	if !ok || in.Account == "" || in.Key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "platform (psn, steam, xbox), account e key são obrigatórios"})
		return
	}
	tag, err := s.db.Exec(r.Context(), fmt.Sprintf(
		`UPDATE %s SET title_ref = $3, title_manual = true, title_checked_at = now() WHERE account = $1 AND %s::text = $2`, t.table, t.key),
		in.Account, in.Key, in.TitleID)
	if err == nil && tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "jogo de troféus não encontrado"})
		return
	}
	reply(w, map[string]any{"platform": in.Platform, "account": in.Account, "key": in.Key, "title_id": in.TitleID}, err)
}

// ---- ligação automática ----

type linkStatus struct {
	Running    bool       `json:"running"`
	StartedAt  *time.Time `json:"started_at"`
	FinishedAt *time.Time `json:"finished_at"`
	Checked    int        `json:"checked"` // jogos de troféus olhados
	Linked     int        `json:"linked"`  // ligados nesta rodada
	Error      string     `json:"error,omitempty"`
}

type trophyLinker struct {
	mu sync.Mutex
	st linkStatus
}

// linkTrophiesAsync liga os troféus/conquistas aos títulos em segundo plano
// (roda no fim de cada sync; se já estiver rodando, não faz nada).
func (s *server) linkTrophiesAsync() bool {
	s.linker.mu.Lock()
	if s.linker.st.Running {
		s.linker.mu.Unlock()
		return false
	}
	now := time.Now()
	s.linker.st = linkStatus{Running: true, StartedAt: &now}
	s.linker.mu.Unlock()
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
		defer cancel()
		checked, linked, err := s.linkTrophies(ctx)
		end := time.Now()
		s.linker.mu.Lock()
		s.linker.st.Running, s.linker.st.FinishedAt = false, &end
		s.linker.st.Checked, s.linker.st.Linked = checked, linked
		if err != nil {
			s.linker.st.Error = err.Error()
			log.Printf("ligação de troféus: %v", err)
		}
		s.linker.mu.Unlock()
	}()
	return true
}

// GET /api/sync/title-links: andamento da ligação automática.
// POST /api/sync/title-links: dispara a ligação (202).
func (s *server) titleLinkStatus(w http.ResponseWriter, r *http.Request) {
	s.linker.mu.Lock()
	st := s.linker.st
	s.linker.mu.Unlock()
	reply(w, st, nil)
}

func (s *server) startTitleLinks(w http.ResponseWriter, r *http.Request) {
	started := s.linkTrophiesAsync()
	writeJSON(w, http.StatusAccepted, map[string]bool{"started": started})
}

type pendingTrophy struct {
	tbl     trophyTable
	account string
	key     string
	name    string
	checked bool
	ext     []string // ids externos (psn:CUSA…, steam:…, ms:…)
}

// linkTrophies liga os jogos de troféus/conquistas sem título (e que não foram
// desligados à mão), nesta ordem:
//  1. pelos ids externos, contra as cópias da coleção ligadas (o CUSA de um
//     troféu da PSN, o app id da Steam, o produto do Xbox);
//  2. pelo nome normalizado, contra os títulos, as cópias da coleção e os
//     troféus já ligados (1 e 2 valem sempre, mesmo para quem já foi checado);
//  3. pelos ids externos no IGDB (external_games);
//  4. busca do nome no IGDB (dando preferência a um candidato que já é título
//     de alguma cópia).
//
// 3 e 4 rodam uma vez por jogo (title_checked_at) e só com o IGDB configurado.
func (s *server) linkTrophies(ctx context.Context) (checked, linked int, err error) {
	var pending []pendingTrophy
	for _, t := range trophyTables {
		rows, err := s.db.Query(ctx, fmt.Sprintf(
			`SELECT account, %s::text, name, title_checked_at IS NOT NULL, %s FROM %s t WHERE title_ref IS NULL AND NOT title_manual`, t.key, t.ext, t.table))
		if err != nil {
			return 0, 0, err
		}
		for rows.Next() {
			p := pendingTrophy{tbl: t}
			if err := rows.Scan(&p.account, &p.key, &p.name, &p.checked, &p.ext); err != nil {
				rows.Close()
				return 0, 0, err
			}
			pending = append(pending, p)
		}
		rows.Close()
		if err := rows.Err(); err != nil {
			return 0, 0, err
		}
	}
	if len(pending) == 0 {
		return 0, 0, nil
	}

	byName, err := s.titleNameIndex(ctx)
	if err != nil {
		return 0, 0, err
	}
	byExt, err := s.titleExternalIndex(ctx)
	if err != nil {
		return 0, 0, err
	}
	set := func(p pendingTrophy, titleID *int64) error {
		_, err := s.db.Exec(ctx, fmt.Sprintf(
			`UPDATE %s SET title_ref = $3, title_checked_at = now() WHERE account = $1 AND %s::text = $2 AND NOT title_manual`, p.tbl.table, p.tbl.key),
			p.account, p.key, titleID)
		if err == nil && titleID != nil {
			linked++
		}
		return err
	}

	// 1) ids externos nas cópias, 2) nome
	var rest []pendingTrophy
	for _, p := range pending {
		checked++
		if id, ok := firstExt(byExt, p.ext); ok {
			if err := set(p, &id); err != nil {
				return checked, linked, err
			}
			continue
		}
		if id, ok := byName[normTitle(p.name)]; ok {
			if err := set(p, &id); err != nil {
				return checked, linked, err
			}
			continue
		}
		if !p.checked {
			rest = append(rest, p)
		}
	}
	if len(rest) == 0 || !igdbConfigured() {
		return checked, linked, nil
	}

	// 3) ids externos no IGDB
	var extIDs []string
	for _, p := range rest {
		extIDs = append(extIDs, p.ext...)
	}
	extGame := map[string]int64{}
	if len(extIDs) > 0 {
		err := s.withIGDB(ctx, func(c *igdbClient) error {
			var e error
			extGame, e = c.externalGames(ctx, extIDs)
			return e
		})
		// sem os ids externos ainda dá pra achar pelo nome
		if err != nil {
			log.Printf("ligação de troféus: ids externos no IGDB: %v", err)
			extGame = map[string]int64{}
		}
	}

	// 4) busca por nome (uma busca por nome distinto)
	searched := map[string][]int64{}
	for _, p := range rest {
		var cands []int64
		if id, ok := firstExt(extGame, p.ext); ok {
			cands = []int64{id}
		} else {
			n := normTitle(p.name)
			c, ok := searched[n]
			if !ok {
				err := s.withIGDB(ctx, func(cl *igdbClient) error {
					res, e := cl.search(ctx, searchTitle(p.name))
					if e == nil {
						c = pickCandidates(p.name, res)
					}
					return e
				})
				if err != nil {
					return checked, linked, err
				}
				searched[n] = c
			}
			cands = c
		}
		var titleID *int64
		if len(cands) > 0 {
			id, err := s.pickTitle(ctx, cands)
			if err != nil {
				return checked, linked, err
			}
			titleID = id
			if titleID != nil {
				byName[normTitle(p.name)] = *titleID
			}
		}
		if err := set(p, titleID); err != nil {
			return checked, linked, err
		}
	}
	return checked, linked, nil
}

// titleExternalIndex: id externo (psn:CUSA…, steam:…, ms:…) → título, pelas
// cópias da coleção já ligadas.
func (s *server) titleExternalIndex(ctx context.Context) (map[string]int64, error) {
	rows, err := s.db.Query(ctx, `SELECT DISTINCT ON (e) e, title_id FROM games, unnest(external_ids) e
		WHERE title_id IS NOT NULL ORDER BY e, id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := map[string]int64{}
	for rows.Next() {
		var e string
		var id int64
		if err := rows.Scan(&e, &id); err != nil {
			return nil, err
		}
		out[e] = id
	}
	return out, rows.Err()
}

// firstExt: o primeiro id externo da lista que está no mapa.
func firstExt(m map[string]int64, ids []string) (int64, bool) {
	for _, id := range ids {
		if v, ok := m[id]; ok {
			return v, true
		}
	}
	return 0, false
}

// titleNameIndex: nome normalizado → título, a partir dos nomes dos títulos,
// das cópias da coleção ligadas e dos troféus já ligados.
func (s *server) titleNameIndex(ctx context.Context) (map[string]int64, error) {
	out := map[string]int64{}
	q := `
		SELECT name, id FROM titles WHERE name <> ''
		UNION ALL SELECT title, title_id FROM games WHERE title_id IS NOT NULL
		UNION ALL SELECT name, title_ref FROM psn_trophy_titles WHERE title_ref IS NOT NULL
		UNION ALL SELECT name, title_ref FROM steam_achievement_titles WHERE title_ref IS NOT NULL
		UNION ALL SELECT name, title_ref FROM xbox_achievement_titles WHERE title_ref IS NOT NULL`
	rows, err := s.db.Query(ctx, q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var name string
		var id int64
		if err := rows.Scan(&name, &id); err != nil {
			return nil, err
		}
		if n := normTitle(name); n != "" {
			if _, ok := out[n]; !ok {
				out[n] = id
			}
		}
	}
	return out, rows.Err()
}

// pickTitle escolhe entre os candidatos do IGDB (em ordem de preferência) o
// que já é título de alguma cópia da coleção; senão o primeiro. Garante a
// linha em titles (buscando os dados no IGDB) e devolve o id dela.
func (s *server) pickTitle(ctx context.Context, cands []int64) (*int64, error) {
	var owned int64
	err := s.db.QueryRow(ctx, `
		SELECT t.igdb_id FROM titles t JOIN games g ON g.title_id = t.id
		WHERE t.igdb_id = ANY($1) ORDER BY array_position($1, t.igdb_id) LIMIT 1`, cands).Scan(&owned)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	chosen := cands[0]
	if owned != 0 {
		chosen = owned
	}
	err = s.withIGDB(ctx, func(c *igdbClient) error {
		_, e := s.fetchIGDB(ctx, c, []int64{chosen}, nil)
		return e
	})
	if err != nil {
		return nil, err
	}
	var id int64
	err = s.db.QueryRow(ctx, `
		INSERT INTO titles (igdb_id) VALUES ($1) ON CONFLICT (igdb_id) DO UPDATE SET igdb_id = EXCLUDED.igdb_id
		RETURNING id`, chosen).Scan(&id)
	return &id, err
}

// externalGames: ids externos com prefixo da fonte (steam:570, ms:9N…,
// psn:CUSA…, psnp:UP…) → jogo do IGDB, pelos external_games do IGDB. O uid
// sozinho não diz a loja (o da Steam é só um número), então a URL confirma.
func (c *igdbClient) externalGames(ctx context.Context, ids []string) (map[string]int64, error) {
	byUID := map[string][]string{} // uid → ids com prefixo
	var uids []string
	for _, id := range ids {
		_, uid, ok := strings.Cut(id, ":")
		if !ok || uid == "" || externalSite(id) == "" {
			continue
		}
		if _, seen := byUID[uid]; !seen {
			uids = append(uids, uid)
		}
		byUID[uid] = append(byUID[uid], id)
	}
	out := map[string]int64{}
	for start := 0; start < len(uids); start += 200 {
		chunk := uids[start:min(start+200, len(uids))]
		quoted := make([]string, len(chunk))
		for i, id := range chunk {
			b, _ := json.Marshal(id)
			quoted[i] = string(b)
		}
		var rows []struct {
			Game int64  `json:"game"`
			UID  string `json:"uid"`
			URL  string `json:"url"`
		}
		q := fmt.Sprintf("fields game,uid,url; where uid = (%s); limit 500;", strings.Join(quoted, ","))
		if err := c.query(ctx, "external_games", q, &rows); err != nil {
			return nil, err
		}
		for _, r := range rows {
			if r.Game == 0 {
				continue
			}
			for _, id := range byUID[r.UID] {
				if _, ok := out[id]; !ok && externalMatch(id, r.URL) {
					out[id] = r.Game
				}
			}
		}
	}
	return out, nil
}

// externalSite: o id tem um prefixo de loja conhecido; externalMatch: a URL do
// external_games do IGDB é dessa loja.
func externalSite(id string) string {
	for _, p := range []string{"steam:", "ms:", "psn:", "psnp:"} {
		if strings.HasPrefix(id, p) {
			return p
		}
	}
	return ""
}

func externalMatch(id, url string) bool {
	url = strings.ToLower(url)
	switch externalSite(id) {
	case "steam:":
		return strings.Contains(url, "steampowered.com")
	case "ms:":
		return strings.Contains(url, "microsoft.com") || strings.Contains(url, "xbox.com")
	case "psn:", "psnp:":
		return strings.Contains(url, "playstation.com")
	}
	return false
}
