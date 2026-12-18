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

// igdbResult é o que o modal do backlog mostra para cada candidato.
type igdbResult struct {
	ID        int64    `json:"id"`
	Name      string   `json:"name"`
	URL       string   `json:"url"`
	Year      int      `json:"year,omitempty"`
	Platforms []string `json:"platforms"`
	CoverURL  string   `json:"cover_url,omitempty"`
	// Hours: tempo "normal" do IGDB; HoursFromParent indica que veio do jogo
	// principal (edições e versões costumam não ter tempo próprio).
	Hours           float64 `json:"hours"`
	HoursFromParent bool    `json:"hours_from_parent,omitempty"`
}

func (d igdbDetail) result() igdbResult {
	r := igdbResult{ID: d.ID, Name: d.Name, URL: d.URL, Platforms: []string{}}
	if d.FirstReleaseDate > 0 {
		r.Year = time.Unix(d.FirstReleaseDate, 0).UTC().Year()
	}
	for _, p := range d.Platforms {
		name := p.Abbreviation
		if name == "" {
			name = p.Name
		}
		r.Platforms = append(r.Platforms, name)
	}
	if d.Cover != nil && d.Cover.ImageID != "" {
		r.CoverURL = "https://images.igdb.com/igdb/image/upload/t_cover_small/" + d.Cover.ImageID + ".jpg"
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

// withHours preenche as horas de cada resultado (ou do jogo principal).
func withHours(ctx context.Context, c *igdbClient, details []igdbDetail) ([]igdbResult, error) {
	var ids []int64
	for _, d := range details {
		ids = append(ids, d.ID)
		if p := d.parent(); p != 0 {
			ids = append(ids, p)
		}
	}
	ttb := map[int64]igdbTTB{}
	if len(ids) > 0 {
		var err error
		if ttb, err = c.timeToBeat(ctx, ids); err != nil {
			return nil, err
		}
	}
	out := make([]igdbResult, 0, len(details))
	for _, d := range details {
		r := d.result()
		r.Hours = ttb[d.ID].hours()
		if r.Hours == 0 && d.parent() != 0 {
			if h := ttb[d.parent()].hours(); h > 0 {
				r.Hours, r.HoursFromParent = h, true
			}
		}
		out = append(out, r)
	}
	return out, nil
}

// GET /api/igdb/search?q=título (ou o id numérico do IGDB)
func (s *server) igdbSearch(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	if q == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "informe q"})
		return
	}
	var out []igdbResult
	err := s.withIGDB(r.Context(), func(c *igdbClient) error {
		var query string
		if reDigits.MatchString(q) {
			query = igdbDetailFields + " where id = " + q + ";"
		} else {
			query = fmt.Sprintf(`search "%s"; %s limit 20;`, strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(q), igdbDetailFields)
		}
		var details []igdbDetail
		if err := c.query(r.Context(), "games", query, &details); err != nil {
			return err
		}
		var err error
		out, err = withHours(r.Context(), c, details)
		return err
	})
	if errors.Is(err, errIGDBOff) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	reply(w, out, err)
}

// PUT /api/games/{id}/igdb {"igdb_id": 1234} liga o jogo; {"igdb_id": null}
// desliga. Ao ligar, grava nome e página do IGDB e troca o tempo pra terminar
// pelo do IGDB quando ele tiver um (a escolha foi sua, então vale mais que o
// tempo antigo).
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
		_, err := s.db.Exec(ctx, `UPDATE games SET igdb_id = NULL, igdb_name = NULL, igdb_url = NULL, ttb_checked_at = NULL, updated_at = now() WHERE id = $1`, id)
		if err != nil {
			reply(w, nil, err)
			return
		}
		g, err := get[Game](ctx, s.db, id)
		reply(w, g, err)
		return
	}
	var res []igdbResult
	err := s.withIGDB(ctx, func(c *igdbClient) error {
		var details []igdbDetail
		if err := c.query(ctx, "games", fmt.Sprintf("%s where id = %d;", igdbDetailFields, *body.IgdbID), &details); err != nil {
			return err
		}
		var err error
		res, err = withHours(ctx, c, details)
		return err
	})
	if errors.Is(err, errIGDBOff) {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
		return
	}
	if err == nil && len(res) == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": fmt.Sprintf("o IGDB não tem jogo com id %d", *body.IgdbID)})
		return
	}
	if err != nil {
		reply(w, nil, err)
		return
	}
	var hours *float64
	if res[0].Hours > 0 {
		hours = &res[0].Hours
	}
	_, err = s.db.Exec(ctx, `
		UPDATE games SET igdb_id = $2, igdb_name = $3, igdb_url = nullif($4, ''),
		       hours_to_beat = coalesce($5, hours_to_beat), ttb_checked_at = now(), updated_at = now()
		WHERE id = $1`, id, res[0].ID, res[0].Name, res[0].URL, hours)
	if err != nil {
		reply(w, nil, err)
		return
	}
	g, err := get[Game](ctx, s.db, id)
	reply(w, g, err)
}

// fillIGDBMeta preenche nome e página dos jogos que têm igdb_id mas ainda não
// têm esses dados (ligados pelo sync antigo ou com o id trocado à mão).
func (s *server) fillIGDBMeta(ctx context.Context, client func() (*igdbClient, error)) error {
	rows, err := s.db.Query(ctx, `SELECT DISTINCT igdb_id FROM games WHERE igdb_id IS NOT NULL AND igdb_url IS NULL`)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil || len(ids) == 0 {
		return err
	}
	c, err := client()
	if err != nil {
		return err
	}
	for start := 0; start < len(ids); start += 500 {
		chunk := ids[start:min(start+500, len(ids))]
		var details []igdbDetail
		if err := c.query(ctx, "games", fmt.Sprintf("fields id,name,url; where id = (%s); limit 500;", idList(chunk)), &details); err != nil {
			return err
		}
		for _, d := range details {
			if _, err := s.db.Exec(ctx, `UPDATE games SET igdb_name = $2, igdb_url = nullif($3, '') WHERE igdb_id = $1 AND igdb_url IS NULL`, d.ID, d.Name, d.URL); err != nil {
				return err
			}
		}
	}
	return nil
}
