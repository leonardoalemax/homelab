package main

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Ligação com o IGDB de todas as fontes de jogo numa lista só (página /igdb do
// front): as cópias da coleção (games.igdb_id) e os jogos de troféus e
// conquistas de cada conta (title_ref nas tabelas de PSN, Steam e Xbox). Cada
// linha traz a fonte, o id do jogo nela, nome e imagem vindos dela e o jogo do
// IGDB ligado (ou nada).

type igdbSourceRow struct {
	Source      string `json:"source" db:"source"` // games, psn, steam, xbox
	SourceLabel string `json:"source_label" db:"source_label"`
	Account     string `json:"account" db:"account"`
	Key         string `json:"key" db:"key"` // id da linha na fonte (cópia, NPWR…, app id, title id)
	// SourceIDs: os ids do jogo na loja/plataforma (psn:CUSA…, ms:9N…, steam:570…)
	SourceIDs   []string   `json:"source_ids" db:"source_ids"`
	Name        string     `json:"name" db:"name"`
	ImageURL    *string    `json:"image_url" db:"image_url"`
	Platforms   []string   `json:"platforms" db:"platforms"`
	Manual      bool       `json:"manual" db:"manual"` // ligação escolhida à mão (a automática não mexe)
	TitleID     *int64     `json:"title_id" db:"title_id"`
	IgdbID      *int64     `json:"igdb_id" db:"igdb_id"`
	IgdbName    *string    `json:"igdb_name" db:"igdb_name"`
	IgdbCover   *string    `json:"igdb_cover_url" db:"igdb_cover_url"`
	IgdbURL     *string    `json:"igdb_url" db:"igdb_url"`
	IgdbRelease *time.Time `json:"igdb_release_date" db:"igdb_release_date"`
}

const igdbSourceCols = `t.id AS title_id, t.igdb_id, nullif(t.name, '') AS igdb_name, t.cover_url AS igdb_cover_url,
	t.url AS igdb_url, t.release_date AS igdb_release_date`

var igdbSourcesSQL = `
SELECT 'games' AS source, g.store AS source_label, array_to_string(g.accounts, ', ') AS account, g.id::text AS key,
	g.external_ids AS source_ids, g.title AS name, g.cover_url AS image_url, g.platforms, false AS manual, ` + igdbSourceCols + `
FROM games g LEFT JOIN titles t ON t.id = g.title_id
UNION ALL
SELECT 'psn', 'Troféus PSN', x.account, x.np_communication_id,
	ARRAY(SELECT 'psn:' || m.np_title_id FROM psn_np_title_ids m WHERE m.account = x.account AND m.np_communication_id = x.np_communication_id ORDER BY 1),
	x.name, x.icon_url, x.platforms, x.title_manual, ` + igdbSourceCols + `
FROM psn_trophy_titles x LEFT JOIN titles t ON t.id = x.title_ref
UNION ALL
SELECT 'steam', 'Conquistas Steam', x.account, x.app_id::text, ARRAY['steam:' || x.app_id], x.name, x.icon_url, ARRAY['PC'], x.title_manual, ` + igdbSourceCols + `
FROM steam_achievement_titles x LEFT JOIN titles t ON t.id = x.title_ref
UNION ALL
SELECT 'xbox', 'Conquistas Xbox', x.account, x.title_id, ARRAY(SELECT 'ms:' || x.product_id WHERE x.product_id <> ''), x.name, x.icon_url, x.platforms, x.title_manual, ` + igdbSourceCols + `
FROM xbox_achievement_titles x LEFT JOIN titles t ON t.id = x.title_ref`

// GET /api/igdb-links[?source=games|psn|steam|xbox][&q=nome][&linked=true|false]
//
//	{rows: [...], counts: {games: {total, linked}, psn: ..., ...}}
//
// counts vale para a busca (q), sem os filtros de fonte e de ligação. Sem
// ligação primeiro, depois por nome.
func (s *server) igdbSources(w http.ResponseWriter, r *http.Request) {
	qs := r.URL.Query()
	rows, err := s.db.Query(r.Context(), `SELECT * FROM (`+igdbSourcesSQL+`) x
		WHERE $1 = '' OR search_key(concat_ws(' ', name, igdb_name)) LIKE '%' || $1 || '%'
		ORDER BY igdb_id IS NOT NULL, lower(name), source, account`, searchKey(qs.Get("q")))
	if err != nil {
		reply(w, nil, err)
		return
	}
	all, err := pgx.CollectRows(rows, pgx.RowToStructByName[igdbSourceRow])
	if err != nil {
		reply(w, nil, err)
		return
	}
	type count struct {
		Total  int `json:"total"`
		Linked int `json:"linked"`
	}
	counts := map[string]*count{"games": {}, "psn": {}, "steam": {}, "xbox": {}}
	source := qs.Get("source")
	linked, linkedErr := strconv.ParseBool(qs.Get("linked"))
	out := []igdbSourceRow{}
	for _, row := range all {
		c := counts[row.Source]
		c.Total++
		if row.IgdbID != nil {
			c.Linked++
		}
		if source != "" && row.Source != source {
			continue
		}
		if linkedErr == nil && (row.IgdbID != nil) != linked {
			continue
		}
		out = append(out, row)
	}
	reply(w, map[string]any{"rows": out, "counts": counts}, nil)
}

// PUT /api/igdb-links {"source": "psn", "account": "...", "key": "NPWR…", "igdb_id": 1234}
// liga a linha ao jogo do IGDB (igdb_id null desliga). Cópias da coleção vão
// por games.igdb_id (o tempo pra terminar passa a ser o do IGDB); troféus e
// conquistas ganham o título (criado do cache/IGDB se preciso), marcado como
// escolha manual.
func (s *server) setIGDBSource(w http.ResponseWriter, r *http.Request) {
	var in struct {
		Source  string `json:"source"`
		Account string `json:"account"`
		Key     string `json:"key"`
		IgdbID  *int64 `json:"igdb_id"`
	}
	if !decode(w, r, &in) {
		return
	}
	ctx := r.Context()
	var game igdbResult
	if in.IgdbID != nil {
		var err error
		if game, err = s.igdbGame(ctx, *in.IgdbID); replyIGDBErr(w, err) {
			return
		}
	}
	if in.Source == "games" {
		id, err := strconv.ParseInt(in.Key, 10, 64)
		if err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "key deve ser o id da cópia"})
			return
		}
		var tag interface{ RowsAffected() int64 }
		if in.IgdbID == nil {
			tag, err = s.db.Exec(ctx, `UPDATE games SET igdb_id = NULL, ttb_checked_at = NULL, updated_at = now() WHERE id = $1`, id)
		} else {
			tag, err = s.db.Exec(ctx, `UPDATE games SET igdb_id = $2, hours_to_beat = coalesce($3, hours_to_beat),
				ttb_checked_at = now(), updated_at = now() WHERE id = $1`, id, game.ID, game.Hours)
		}
		if err == nil && tag.RowsAffected() == 0 {
			writeJSON(w, http.StatusNotFound, map[string]string{"error": "cópia não encontrada"})
			return
		}
		reply(w, map[string]any{"source": in.Source, "key": in.Key, "igdb_id": in.IgdbID}, err)
		return
	}
	t, ok := trophyTableFor(in.Source)
	if !ok || in.Account == "" || in.Key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "source (games, psn, steam, xbox), account e key são obrigatórios"})
		return
	}
	var titleID *int64
	if in.IgdbID != nil {
		var id int64
		if err := s.db.QueryRow(ctx, `SELECT id FROM titles WHERE igdb_id = $1`, game.ID).Scan(&id); err != nil {
			reply(w, nil, fmt.Errorf("título do IGDB %d: %w", game.ID, err))
			return
		}
		titleID = &id
	}
	tag, err := s.db.Exec(ctx, fmt.Sprintf(
		`UPDATE %s SET title_ref = $3, title_manual = true, title_checked_at = now() WHERE account = $1 AND %s::text = $2`, t.table, t.key),
		strings.TrimSpace(in.Account), in.Key, titleID)
	if err == nil && tag.RowsAffected() == 0 {
		writeJSON(w, http.StatusNotFound, map[string]string{"error": "jogo de troféus não encontrado"})
		return
	}
	reply(w, map[string]any{"source": in.Source, "account": in.Account, "key": in.Key, "igdb_id": in.IgdbID, "title_id": titleID}, err)
}
