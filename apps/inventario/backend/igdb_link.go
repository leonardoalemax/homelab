package main

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// Ligação manual de um jogo a um jogo do IGDB: o backlog busca candidatos
// (GET /api/igdb/search) e grava a escolha (PUT /api/games/{id}/igdb).
//
// Tudo o que vem do IGDB sobre um jogo (nome, página, capa, data, plataformas,
// tempo) vai para a tabela titles (o cache) na primeira vez e é servido de lá depois;
// se o IGDB cair, a busca procura no cache e o backlog não muda nada.

// igdbShared guarda um cliente autenticado entre requisições; o mutex também
// mantém as chamadas em fila, respeitando o limite de requisições do IGDB.
type igdbShared struct {
	mu     sync.Mutex
	c      *igdbClient
	authed time.Time
}

func (s *server) withIGDB(ctx context.Context, fn func(*igdbClient) error) error {
	if !igdbConfigured() {
		return errIGDBOff
	}
	s.igdb.mu.Lock()
	defer s.igdb.mu.Unlock()
	// o token da Twitch dura semanas; renovar a cada 12h evita lidar com expiração
	if s.igdb.c == nil || time.Since(s.igdb.authed) > 12*time.Hour {
		c := newIGDBClient()
		if err := c.auth(ctx); err != nil {
			return err
		}
		s.igdb.c, s.igdb.authed = c, time.Now()
	}
	return fn(s.igdb.c)
}

var errIGDBOff = errors.New("IGDB não configurado (INVENTARIO_IGDB_CLIENT_ID e INVENTARIO_IGDB_CLIENT_SECRET no .env do homelab)")

type igdbDetail struct {
	ID               int64  `json:"id"`
	Name             string `json:"name"`
	URL              string `json:"url"`
	FirstReleaseDate int64  `json:"first_release_date"`
	VersionParent    int64  `json:"version_parent"`
	ParentGame       int64  `json:"parent_game"`
	Platforms        []struct {
		Abbreviation string `json:"abbreviation"`
		Name         string `json:"name"`
	} `json:"platforms"`
	Cover *struct {
		ImageID string `json:"image_id"`
	} `json:"cover"`
}

const igdbDetailFields = "fields id,name,url,first_release_date,version_parent,parent_game,platforms.abbreviation,platforms.name,cover.image_id;"

// igdbResult é um jogo do IGDB como o modal mostra e o cache guarda.
type igdbResult struct {
	ID        int64    `json:"id" db:"id"`
	Name      string   `json:"name" db:"name"`
	URL       *string  `json:"url" db:"url"`
	CoverURL  *string  `json:"cover_url" db:"cover_url"`
	Platforms []string `json:"platforms" db:"platforms"`
	ParentID  *int64   `json:"parent_id" db:"parent_id"`
	// Hours: tempo "normal" do IGDB; HoursFromParent indica que veio do jogo
	// principal (edições e versões costumam não ter tempo próprio).
	Hours           *float64   `json:"hours" db:"hours"`
	HoursFromParent bool       `json:"hours_from_parent" db:"hours_from_parent"`
	ReleaseDate     *time.Time `json:"release_date" db:"release_date"`
}

// colunas de titles lidas como igdbResult (id = id do IGDB)
const igdbCols = "igdb_id AS id, name, url, cover_url, platforms, parent_id, hours, hours_from_parent, release_date"

func (d igdbDetail) result() igdbResult {
	r := igdbResult{ID: d.ID, Name: d.Name, Platforms: []string{}}
	if d.URL != "" {
		r.URL = &d.URL
	}
	if d.FirstReleaseDate != 0 {
		t := time.Unix(d.FirstReleaseDate, 0).UTC()
		r.ReleaseDate = &t
	}
	for _, p := range d.Platforms {
		name := p.Abbreviation
		if name == "" {
			name = p.Name
		}
		r.Platforms = append(r.Platforms, name)
	}
	if d.Cover != nil && d.Cover.ImageID != "" {
		u := "https://images.igdb.com/igdb/image/upload/t_cover_big/" + d.Cover.ImageID + ".jpg"
		r.CoverURL = &u
	}
	if p := d.parent(); p != 0 {
		r.ParentID = &p
	}
	return r
}

func (d igdbDetail) parent() int64 {
	if d.VersionParent != 0 {
		return d.VersionParent
	}
	return d.ParentGame
}

// "https://www.igdb.com/games/..." não dá o id; só número puro é tratado como id.
var reDigits = regexp.MustCompile(`^\d+$`)

func idList(ids []int64) string {
	parts := make([]string, len(ids))
	for i, id := range ids {
		parts[i] = strconv.FormatInt(id, 10)
	}
	return strings.Join(parts, ",")
}

// ---- cache ----

func (s *server) cachedIGDB(ctx context.Context, ids []int64) (map[int64]igdbResult, error) {
	out := map[int64]igdbResult{}
	if len(ids) == 0 {
		return out, nil
	}
	rows, err := s.db.Query(ctx, "SELECT "+igdbCols+" FROM titles WHERE igdb_id = ANY($1) AND fetched_at IS NOT NULL", ids)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByName[igdbResult])
	for _, r := range list {
		out[r.ID] = r
	}
	return out, err
}

// saveIGDB grava no cache; quem já foi buscado não muda (o IGDB é consultado
// uma vez por jogo). Título criado só com o id (ligação antes do cache) é preenchido.
func (s *server) saveIGDB(ctx context.Context, results []igdbResult) error {
	for _, r := range results {
		_, err := s.db.Exec(ctx, `
			INSERT INTO titles (igdb_id, name, url, cover_url, platforms, parent_id, hours, hours_from_parent, release_date, fetched_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
			ON CONFLICT (igdb_id) DO UPDATE SET name = EXCLUDED.name, url = EXCLUDED.url, cover_url = EXCLUDED.cover_url,
				platforms = EXCLUDED.platforms, parent_id = EXCLUDED.parent_id, hours = EXCLUDED.hours,
				hours_from_parent = EXCLUDED.hours_from_parent, release_date = EXCLUDED.release_date, fetched_at = now()
			WHERE titles.fetched_at IS NULL`,
			r.ID, r.Name, r.URL, r.CoverURL, r.Platforms, r.ParentID, r.Hours, r.HoursFromParent, r.ReleaseDate)
		if err != nil {
			return err
		}
	}
	return nil
}

// fetchIGDB devolve os jogos pedidos, do cache ou (só os que faltam) do IGDB,
// já gravando os novos no cache. details são os dados que o chamador já tem em
// mãos (ex.: resultado de uma busca), para não pedir de novo.
func (s *server) fetchIGDB(ctx context.Context, c *igdbClient, ids []int64, details []igdbDetail) ([]igdbResult, error) {
	cached, err := s.cachedIGDB(ctx, ids)
	if err != nil {
		return nil, err
	}
	have := map[int64]igdbDetail{}
	for _, d := range details {
		have[d.ID] = d
	}
	var missing []int64
	for _, id := range ids {
		if _, ok := cached[id]; !ok {
			if _, ok := have[id]; !ok {
				missing = append(missing, id)
			}
		}
	}
	for start := 0; start < len(missing); start += 500 {
		chunk := missing[start:min(start+500, len(missing))]
		var more []igdbDetail
		q := fmt.Sprintf("%s where id = (%s); limit 500;", igdbDetailFields, idList(chunk))
		if err := c.query(ctx, "games", q, &more); err != nil {
			return nil, err
		}
		for _, d := range more {
			have[d.ID] = d
		}
	}

	// tempos dos novos (e dos jogos principais deles)
	var fresh []igdbDetail
	var ttbIDs []int64
	for _, id := range ids {
		if _, ok := cached[id]; ok {
			continue
		}
		if d, ok := have[id]; ok {
			fresh = append(fresh, d)
			ttbIDs = append(ttbIDs, d.ID)
			if p := d.parent(); p != 0 {
				ttbIDs = append(ttbIDs, p)
			}
		}
	}
	ttb := map[int64]igdbTTB{}
	if len(ttbIDs) > 0 {
		if ttb, err = c.timeToBeat(ctx, ttbIDs); err != nil {
			return nil, err
		}
	}
	var newRows []igdbResult
	for _, d := range fresh {
		r := d.result()
		if h := ttb[d.ID].hours(); h > 0 {
			r.Hours = &h
		} else if p := d.parent(); p != 0 {
			if h := ttb[p].hours(); h > 0 {
				r.Hours, r.HoursFromParent = &h, true
			}
		}
		newRows = append(newRows, r)
		cached[r.ID] = r
	}
	if err := s.saveIGDB(ctx, newRows); err != nil {
		return nil, err
	}
	out := make([]igdbResult, 0, len(ids))
	for _, id := range ids {
		if r, ok := cached[id]; ok {
			out = append(out, r)
		}
	}
	return out, nil
}

// ensureIGDBCache busca no IGDB os títulos que só têm o id (ligados antes do cache).
func (s *server) ensureIGDBCache(ctx context.Context, client func() (*igdbClient, error)) (int, error) {
	rows, err := s.db.Query(ctx, `
		SELECT igdb_id FROM titles WHERE fetched_at IS NULL`)
	if err != nil {
		return 0, err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil || len(ids) == 0 {
		return 0, err
	}
	c, err := client()
	if err != nil {
		return 0, err
	}
	got, err := s.fetchIGDB(ctx, c, ids, nil)
	return len(got), err
}

// ---- handlers ----

type igdbSearchReply struct {
	Results []igdbResult `json:"results"`
	// Offline: o IGDB não respondeu (ou não está configurado) e os resultados
	// vieram só do cache.
	Offline bool   `json:"offline"`
	Error   string `json:"error,omitempty"`
}

// GET /api/igdb/search?q=título (ou o id numérico do IGDB)
func (s *server) igdbSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "informe q"})
		return
	}
	ctx := r.Context()
	var out []igdbResult
	err := s.withIGDB(ctx, func(c *igdbClient) error {
		var query string
		if reDigits.MatchString(q) {
			query = igdbDetailFields + " where id = " + q + ";"
		} else {
			query = fmt.Sprintf(`search "%s"; %s limit 20;`, searchQuery(q), igdbDetailFields)
		}
		var details []igdbDetail
		if err := c.query(ctx, "games", query, &details); err != nil {
			return err
		}
		ids := make([]int64, len(details))
		for i, d := range details {
			ids[i] = d.ID
		}
		var err error
		out, err = s.fetchIGDB(ctx, c, ids, details)
		return err
	})
	if err == nil {
		reply(w, igdbSearchReply{Results: out}, nil)
		return
	}
	// IGDB fora (ou sem credenciais): procura no cache
	rows, qerr := s.db.Query(ctx, "SELECT "+igdbCols+` FROM titles
		WHERE fetched_at IS NOT NULL AND (igdb_id::text = $1 OR search_key(name) LIKE '%' || $2 || '%')
		ORDER BY search_key(name) = $2 DESC, lower(name) LIMIT 20`, q, searchKey(q))
	if qerr != nil {
		reply(w, nil, qerr)
		return
	}
	out, qerr = pgx.CollectRows(rows, pgx.RowToStructByName[igdbResult])
	if qerr != nil {
		reply(w, nil, qerr)
		return
	}
	reply(w, igdbSearchReply{Results: out, Offline: true, Error: err.Error()}, nil)
}

// PUT /api/games/{id}/igdb {"igdb_id": 1234} liga o jogo; {"igdb_id": null}
// desliga. Ao ligar, troca o tempo pra terminar pelo do IGDB quando ele tiver
// um (a escolha foi sua, então vale mais que o tempo antigo). O jogo do IGDB
// vem do cache; só se não estiver lá é buscado no IGDB.
func (s *server) igdbLink(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	var body struct {
		IgdbID *int64 `json:"igdb_id"`
	}
	if !ok || !decode(w, r, &body) {
		return
	}
	ctx := r.Context()
	if _, err := get[Game](ctx, s.db, id); err != nil {
		reply(w, nil, err)
		return
	}
	if body.IgdbID == nil {
		_, err := s.db.Exec(ctx, `UPDATE games SET igdb_id = NULL, ttb_checked_at = NULL, updated_at = now() WHERE id = $1`, id)
		if err != nil {
			reply(w, nil, err)
			return
		}
		g, err := get[Game](ctx, s.db, id)
		reply(w, g, err)
		return
	}
	game, err := s.igdbGame(ctx, *body.IgdbID)
	if replyIGDBErr(w, err) {
		return
	}
	_, err = s.db.Exec(ctx, `
		UPDATE games SET igdb_id = $2, hours_to_beat = coalesce($3, hours_to_beat), ttb_checked_at = now(), updated_at = now()
		WHERE id = $1`, id, game.ID, game.Hours)
	if err != nil {
		reply(w, nil, err)
		return
	}
	g, err := get[Game](ctx, s.db, id)
	reply(w, g, err)
}

// errIGDBNotFound / errIGDBBadRequest: erros de igdbGame que viram 404/400.
type igdbStatusErr struct {
	code int
	msg  string
}

func (e igdbStatusErr) Error() string { return e.msg }

// igdbGame: o jogo do IGDB pelo id, do cache (titles) ou, se não estiver lá,
// do IGDB (e grava no cache).
func (s *server) igdbGame(ctx context.Context, igdbID int64) (igdbResult, error) {
	cached, err := s.cachedIGDB(ctx, []int64{igdbID})
	if err != nil {
		return igdbResult{}, err
	}
	if g, ok := cached[igdbID]; ok {
		return g, nil
	}
	var res []igdbResult
	err = s.withIGDB(ctx, func(c *igdbClient) error {
		var err error
		res, err = s.fetchIGDB(ctx, c, []int64{igdbID}, nil)
		return err
	})
	if errors.Is(err, errIGDBOff) {
		return igdbResult{}, igdbStatusErr{http.StatusBadRequest, err.Error()}
	}
	if err != nil {
		return igdbResult{}, fmt.Errorf("IGDB indisponível e o jogo %d não está no cache: %w", igdbID, err)
	}
	if len(res) == 0 {
		return igdbResult{}, igdbStatusErr{http.StatusNotFound, fmt.Sprintf("o IGDB não tem jogo com id %d", igdbID)}
	}
	return res[0], nil
}

// replyIGDBErr responde o erro de igdbGame (true se havia erro).
func replyIGDBErr(w http.ResponseWriter, err error) bool {
	if err == nil {
		return false
	}
	var se igdbStatusErr
	if errors.As(err, &se) {
		writeJSON(w, se.code, map[string]string{"error": se.msg})
	} else {
		reply(w, nil, err)
	}
	return true
}
