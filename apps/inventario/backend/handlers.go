package main

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type server struct {
	db     *pgxpool.Pool
	apiKey string
	ttb    ttbJob
	// syncs de troféus (PSN) e conquistas (Steam), em segundo plano
	psnSync   syncJob
	steamSync syncJob
	igdb      igdbShared
	linker    trophyLinker // ligação de troféus/conquistas aos títulos
	gamepass  gamePassJob  // catálogo do Game Pass
}

func (s *server) routes() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /api", s.docs)
	mux.HandleFunc("GET /api/stats", s.stats)
	mux.HandleFunc("GET /api/meta", s.meta)
	mux.HandleFunc("POST /api/import", s.importAll)
	mux.HandleFunc("POST /api/import/steam", s.importSteam)
	mux.HandleFunc("POST /api/import/library", s.importLibrary)
	mux.HandleFunc("POST /api/import/library/remove", s.removeLibraryGames)
	mux.HandleFunc("GET /api/sync/ttb", s.ttbStatus)
	mux.HandleFunc("POST /api/sync/ttb", s.ttbStart)
	mux.HandleFunc("GET /api/igdb/search", s.igdbSearch)
	mux.HandleFunc("GET /api/trophies", s.trophies)
	mux.HandleFunc("GET /api/sync/trophies", s.trophySyncStatus)
	mux.HandleFunc("POST /api/sync/trophies", s.syncTrophies)
	mux.HandleFunc("GET /api/achievements", s.achievements)
	mux.HandleFunc("GET /api/xbox-achievements", s.xboxAchievements)
	mux.HandleFunc("POST /api/import/xbox-achievements", s.importXboxAchievements)
	mux.HandleFunc("GET /api/sync/achievements", s.achievementSyncStatus)
	mux.HandleFunc("POST /api/sync/achievements", s.syncAchievements)
	mux.HandleFunc("POST /api/games/bulk", s.bulkGames)
	mux.HandleFunc("GET /api/titles/{id}", s.titleDetail)
	mux.HandleFunc("GET /api/trophy-links", s.trophyLinks)
	mux.HandleFunc("PUT /api/trophy-links", s.setTrophyLink)
	mux.HandleFunc("GET /api/igdb-links", s.igdbSources)
	mux.HandleFunc("PUT /api/igdb-links", s.setIGDBSource)
	mux.HandleFunc("GET /api/sync/title-links", s.titleLinkStatus)
	mux.HandleFunc("POST /api/sync/title-links", s.startTitleLinks)
	mux.HandleFunc("PUT /api/games/{id}/igdb", s.igdbLink)
	mux.HandleFunc("GET /api/gamepass", s.gamePassList)
	mux.HandleFunc("GET /api/sync/gamepass", s.gamePassStatus)
	mux.HandleFunc("POST /api/sync/gamepass", s.startGamePass)
	resource[Game](mux, s, "games")
	resource[Account](mux, s, "accounts")
	resource[Console](mux, s, "consoles")
	resource[Subscription](mux, s, "subscriptions")
	return s.auth(logRequests(mux))
}

// resource registra o CRUD padrão de uma entidade:
//
//	GET    /api/{name}          lista (com filtros quando a entidade suporta)
//	POST   /api/{name}          cria
//	POST   /api/{name}/upsert   cria ou atualiza pela chave natural (aceita objeto ou lista)
//	GET    /api/{name}/{id}
//	PUT    /api/{name}/{id}     substitui
//	PATCH  /api/{name}/{id}     atualiza só os campos enviados
//	DELETE /api/{name}/{id}
func resource[T any, P ptr[T]](mux *http.ServeMux, s *server, name string) {
	base := "/api/" + name
	mux.HandleFunc("GET "+base, func(w http.ResponseWriter, r *http.Request) {
		v, err := list[T, P](r.Context(), s.db, r)
		reply(w, v, err)
	})
	mux.HandleFunc("POST "+base, func(w http.ResponseWriter, r *http.Request) {
		var v T
		if !decode(w, r, &v) {
			return
		}
		out, err := insert[T, P](r.Context(), s.db, &v)
		replyStatus(w, http.StatusCreated, out, err)
	})
	mux.HandleFunc("POST "+base+"/upsert", func(w http.ResponseWriter, r *http.Request) {
		items, single, ok := decodeMany(w, r)
		if !ok {
			return
		}
		res, err := upsertAll[T, P](r.Context(), s.db, items)
		if single && err == nil {
			reply(w, res.Items[0], nil)
			return
		}
		reply(w, res, err)
	})
	mux.HandleFunc("GET "+base+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		if id, ok := pathID(w, r); ok {
			v, err := get[T, P](r.Context(), s.db, id)
			reply(w, v, err)
		}
	})
	mux.HandleFunc("PUT "+base+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		var v T
		if !ok || !decode(w, r, &v) {
			return
		}
		out, err := update[T, P](r.Context(), s.db, id, &v)
		reply(w, out, err)
	})
	mux.HandleFunc("PATCH "+base+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		id, ok := pathID(w, r)
		var raw json.RawMessage
		if !ok || !decode(w, r, &raw) {
			return
		}
		out, err := patch[T, P](r.Context(), s.db, id, raw)
		reply(w, out, err)
	})
	mux.HandleFunc("DELETE "+base+"/{id}", func(w http.ResponseWriter, r *http.Request) {
		if id, ok := pathID(w, r); ok {
			if err := remove[T, P](r.Context(), s.db, id); err != nil {
				reply(w, nil, err)
				return
			}
			w.WriteHeader(http.StatusNoContent)
		}
	})
}

type upsertResult[T any] struct {
	Created int `json:"created"`
	Updated int `json:"updated"`
	Items   []T `json:"items"`
}

// upsertAll grava tudo numa transação: se um item falhar, nada é gravado.
func upsertAll[T any, P ptr[T]](ctx context.Context, db *pgxpool.Pool, items []json.RawMessage) (upsertResult[T], error) {
	res := upsertResult[T]{Items: make([]T, 0, len(items))}
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		for i, raw := range items {
			v, created, err := upsert[T, P](ctx, tx, raw)
			if err != nil {
				return itemError{i, err}
			}
			if created {
				res.Created++
			} else {
				res.Updated++
			}
			res.Items = append(res.Items, v)
		}
		return nil
	})
	return res, err
}

type itemError struct {
	index int
	err   error
}

func (e itemError) Error() string { return "item " + strconv.Itoa(e.index) + ": " + e.err.Error() }
func (e itemError) Unwrap() error { return e.err }

// importAll recebe o formato do seed.json ({accounts, consoles, subscriptions, games})
// e faz upsert de tudo numa transação só.
func (s *server) importAll(w http.ResponseWriter, r *http.Request) {
	var body map[string][]json.RawMessage
	if !decode(w, r, &body) {
		return
	}
	summary, err := importData(r.Context(), s.db, body)
	reply(w, summary, err)
}

func importData(ctx context.Context, db *pgxpool.Pool, body map[string][]json.RawMessage) (map[string]map[string]int, error) {
	summary := map[string]map[string]int{}
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		steps := []struct {
			name string
			run  func(json.RawMessage) (bool, error)
		}{
			{"accounts", func(m json.RawMessage) (bool, error) { _, c, e := upsert[Account](ctx, tx, m); return c, e }},
			{"consoles", func(m json.RawMessage) (bool, error) { _, c, e := upsert[Console](ctx, tx, m); return c, e }},
			{"subscriptions", func(m json.RawMessage) (bool, error) { _, c, e := upsert[Subscription](ctx, tx, m); return c, e }},
			{"games", func(m json.RawMessage) (bool, error) { _, c, e := upsert[Game](ctx, tx, m); return c, e }},
		}
		for _, st := range steps {
			counts := map[string]int{"created": 0, "updated": 0}
			for i, raw := range body[st.name] {
				created, err := st.run(raw)
				if err != nil {
					return fmt.Errorf("%s: %w", st.name, itemError{i, err})
				}
				if created {
					counts["created"]++
				} else {
					counts["updated"]++
				}
			}
			summary[st.name] = counts
		}
		return nil
	})
	return summary, err
}

// meta devolve os valores já usados, para os selects/autocomplete do front.
func (s *server) meta(w http.ResponseWriter, r *http.Request) {
	queries := map[string]string{
		"platforms":         "SELECT DISTINCT unnest(platforms) FROM games",
		"stores":            "SELECT DISTINCT store FROM games WHERE store <> ''",
		"modalities":        "SELECT DISTINCT modality FROM games WHERE modality <> ''",
		"types":             "SELECT DISTINCT type FROM games WHERE type <> ''",
		"accounts":          "SELECT name FROM accounts UNION SELECT DISTINCT unnest(accounts) FROM games",
		"account_platforms": "SELECT DISTINCT platform FROM accounts WHERE platform <> ''",
		"devices":           "SELECT DISTINCT device FROM consoles WHERE device <> ''",
		"services":          "SELECT DISTINCT service FROM subscriptions",
	}
	out := map[string][]string{}
	for k, q := range queries {
		rows, err := s.db.Query(r.Context(), "SELECT v FROM ("+q+") t(v) ORDER BY v")
		if err != nil {
			reply(w, nil, err)
			return
		}
		vals, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			reply(w, nil, err)
			return
		}
		out[k] = vals
	}
	out["integrations"] = []string{}
	if os.Getenv("STEAM_API_KEY") != "" && len(steamIDs()) > 0 {
		out["integrations"] = append(out["integrations"], "steam")
	}
	if igdbConfigured() {
		out["integrations"] = append(out["integrations"], "igdb")
	}
	if psnConfigured() {
		out["integrations"] = append(out["integrations"], "psn")
	}
	reply(w, out, nil)
}

type statRow struct {
	Label     string  `json:"label" db:"label"`
	Games     int     `json:"games" db:"games"`
	Finished  int     `json:"finished" db:"finished"`
	Remaining int     `json:"remaining" db:"remaining"`
	Hours     float64 `json:"hours_remaining" db:"hours_remaining"`
	NoHours   int     `json:"remaining_without_hours" db:"remaining_without_hours"`
	Installed int     `json:"installed" db:"installed"`
	Abandoned int     `json:"abandoned" db:"abandoned"`
}

// "Faltam" = nem terminado nem abandonado: abandonado não conta como pendente
// nem soma horas.
const statCols = `
	count(*)::int AS games,
	count(*) FILTER (WHERE finished)::int AS finished,
	count(*) FILTER (WHERE NOT finished AND NOT abandoned)::int AS remaining,
	coalesce(sum(hours_to_beat) FILTER (WHERE NOT finished AND NOT abandoned), 0)::float8 AS hours_remaining,
	count(*) FILTER (WHERE NOT finished AND NOT abandoned AND hours_to_beat IS NULL)::int AS remaining_without_hours,
	count(*) FILTER (WHERE installed)::int AS installed,
	count(*) FILTER (WHERE abandoned AND NOT finished)::int AS abandoned`

// backlogGroups agrupa o backlog como a tela mostra: itens da coleção ligados
// ao mesmo jogo do IGDB (ex.: a versão de PS4 e a de Switch) contam como um
// jogo só. grp traz cada item com a chave k do seu grupo; bg traz um registro
// por grupo, com o status somado (terminado/instalado se algum item estiver,
// abandonado se algum estiver e nenhum foi terminado; horas = a maior).
const backlogGroups = `WITH grp AS (
	SELECT coalesce('igdb:' || igdb_id, 'id:' || id) AS k, * FROM games WHERE backlog
), bg AS (
	SELECT k,
	       bool_or(finished) AS finished,
	       bool_or(abandoned) AND NOT bool_or(finished) AS abandoned,
	       bool_or(installed) AS installed,
	       max(hours_to_beat) AS hours_to_beat,
	       bool_or(modality = 'Licença') AS licensed
	FROM grp GROUP BY k
) `

// stats reproduz a aba "dashboard" da planilha. Totais e plataformas contam só
// "Licença" (free to play e demos ficam de fora); jogo em mais de um console
// conta em cada um. Só entram os jogos do backlog, um por jogo do IGDB.
func (s *server) stats(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	total, err := one[statRow](ctx, s.db, backlogGroups+"SELECT 'Licença' AS label,"+statCols+" FROM bg WHERE licensed")
	if err != nil {
		reply(w, nil, err)
		return
	}
	collect := func(sql string) []statRow {
		if err != nil {
			return nil
		}
		var rows pgx.Rows
		rows, err = s.db.Query(ctx, sql)
		if err != nil {
			return nil
		}
		var out []statRow
		out, err = pgx.CollectRows(rows, pgx.RowToStructByName[statRow])
		return out
	}
	// cada grupo conta uma vez por console/modalidade/conta que algum item dele tem
	byPlatform := collect(backlogGroups + "SELECT p AS label," + statCols + ` FROM bg
		JOIN (SELECT DISTINCT k, unnest(platforms) AS p FROM grp WHERE modality = 'Licença') x USING (k)
		GROUP BY p ORDER BY p`)
	byModality := collect(backlogGroups + "SELECT modality AS label," + statCols + ` FROM bg
		JOIN (SELECT DISTINCT k, modality FROM grp) x USING (k)
		GROUP BY modality ORDER BY count(*) DESC`)
	byAccount := collect(backlogGroups + "SELECT a AS label," + statCols + ` FROM bg
		JOIN (SELECT DISTINCT k, unnest(accounts) AS a FROM grp WHERE modality = 'Licença') x USING (k)
		GROUP BY a ORDER BY a`)
	var collection, outside int
	if err == nil {
		err = s.db.QueryRow(ctx, "SELECT count(*), count(*) FILTER (WHERE NOT backlog) FROM games").Scan(&collection, &outside)
	}
	if err != nil {
		reply(w, nil, err)
		return
	}
	pct := 0.0
	if total.Games > 0 {
		pct = float64(total.Finished) / float64(total.Games) * 100
	}
	reply(w, map[string]any{
		"total":          total,
		"finished_pct":   pct,
		"by_platform":    byPlatform,
		"by_modality":    byModality,
		"by_account":     byAccount,
		"collection":     collection,
		"not_in_backlog": outside,
	}, nil)
}

// auth: toda requisição exige "Authorization: Bearer <key>" ou "X-API-Key: <key>",
// leitura inclusive (contas e consoles têm e-mails e números de série). Só o
// healthcheck e a doc (GET /api, sem dados) ficam abertos.
func (s *server) auth(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		public := r.URL.Path == "/healthz" || (r.Method == http.MethodGet && r.URL.Path == "/api")
		if !public {
			key := r.Header.Get("X-API-Key")
			if key == "" {
				key = strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
			}
			if subtle.ConstantTimeCompare([]byte(key), []byte(s.apiKey)) != 1 {
				writeJSON(w, http.StatusUnauthorized, map[string]string{"error": "API key inválida ou ausente"})
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

func logRequests(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/healthz" {
			log.Printf("%s %s", r.Method, r.URL.RequestURI())
		}
		next.ServeHTTP(w, r)
	})
}

func pathID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "id inválido"})
		return 0, false
	}
	return id, true
}

func decode(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(io.LimitReader(r.Body, 10<<20))
	if err := dec.Decode(v); err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "JSON inválido: " + err.Error()})
		return false
	}
	return true
}

// decodeMany aceita um objeto ou uma lista de objetos.
func decodeMany(w http.ResponseWriter, r *http.Request) ([]json.RawMessage, bool, bool) {
	var raw json.RawMessage
	if !decode(w, r, &raw) {
		return nil, false, false
	}
	trimmed := strings.TrimSpace(string(raw))
	if strings.HasPrefix(trimmed, "[") {
		var items []json.RawMessage
		if err := json.Unmarshal(raw, &items); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": err.Error()})
			return nil, false, false
		}
		if len(items) == 0 {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": "lista vazia"})
			return nil, false, false
		}
		return items, false, true
	}
	return []json.RawMessage{raw}, true, true
}

func reply(w http.ResponseWriter, v any, err error) { replyStatus(w, http.StatusOK, v, err) }

func replyStatus(w http.ResponseWriter, status int, v any, err error) {
	if err == nil {
		writeJSON(w, status, v)
		return
	}
	var pgErr *pgconn.PgError
	var verr validationError
	switch {
	case errors.Is(err, errNotFound):
		status = http.StatusNotFound
	case errors.As(err, &verr):
		status = http.StatusBadRequest
	case errors.As(err, &pgErr) && pgErr.Code == "23505":
		status = http.StatusConflict
		err = errors.New("já existe um registro com essa chave (" + pgErr.ConstraintName + "); use /upsert para atualizar")
	default:
		log.Printf("erro: %v", err)
		status = http.StatusInternalServerError
	}
	writeJSON(w, status, map[string]string{"error": err.Error()})
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	enc.Encode(v)
}
