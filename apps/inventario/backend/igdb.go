package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode"

	"golang.org/x/text/unicode/norm"
)

// Sync de "tempo pra terminar" pelo IGDB (API oficial da Twitch).
//
//	IGDB_CLIENT_ID / IGDB_CLIENT_SECRET  app em https://dev.twitch.tv/console/apps
//
// Para cada jogo sem horas (e que não seja demo), busca o jogo no IGDB pelo
// título — ou usa o igdb_id, se você preencheu — e grava o tempo "normal"
// (equivalente à história principal) de game_time_to_beats. Nunca sobrescreve
// horas que já existem. Roda em segundo plano por causa do limite de 4
// requisições/segundo do IGDB; o front acompanha por GET /api/sync/ttb.

type igdbClient struct {
	clientID, secret  string
	apiBase, tokenURL string
	http              *http.Client
	token             string
	last              time.Time
}

func newIGDBClient() *igdbClient {
	c := &igdbClient{
		clientID: os.Getenv("IGDB_CLIENT_ID"),
		secret:   os.Getenv("IGDB_CLIENT_SECRET"),
		apiBase:  env("IGDB_API_BASE", "https://api.igdb.com/v4"),
		tokenURL: env("TWITCH_TOKEN_URL", "https://id.twitch.tv/oauth2/token"),
		http:     &http.Client{Timeout: 30 * time.Second},
	}
	return c
}

func igdbConfigured() bool {
	return os.Getenv("IGDB_CLIENT_ID") != "" && os.Getenv("IGDB_CLIENT_SECRET") != ""
}

func (c *igdbClient) auth(ctx context.Context) error {
	form := url.Values{"client_id": {c.clientID}, "client_secret": {c.secret}, "grant_type": {"client_credentials"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.tokenURL+"?"+form.Encode(), nil)
	if err != nil {
		return err
	}
	res, err := c.http.Do(req)
	if err != nil {
		// o erro traz a URL, que tem o client_secret: só a causa sai daqui
		var uerr *url.Error
		if errors.As(err, &uerr) {
			err = uerr.Err
		}
		return fmt.Errorf("twitch não respondeu: %v", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("twitch recusou IGDB_CLIENT_ID/IGDB_CLIENT_SECRET (HTTP %d)", res.StatusCode)
	}
	var body struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(res.Body).Decode(&body); err != nil || body.AccessToken == "" {
		return errors.New("twitch não devolveu access_token")
	}
	c.token = body.AccessToken
	return nil
}

// query faz uma chamada Apicalypse respeitando o limite de 4 req/s do IGDB.
func (c *igdbClient) query(ctx context.Context, endpoint, q string, out any) error {
	for attempt := 0; ; attempt++ {
		if wait := 300*time.Millisecond - time.Since(c.last); wait > 0 {
			select {
			case <-ctx.Done():
				return ctx.Err()
			case <-time.After(wait):
			}
		}
		c.last = time.Now()
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.apiBase+"/"+endpoint, strings.NewReader(q))
		if err != nil {
			return err
		}
		req.Header.Set("Client-ID", c.clientID)
		req.Header.Set("Authorization", "Bearer "+c.token)
		req.Header.Set("Accept", "application/json")
		res, err := c.http.Do(req)
		if err != nil {
			return fmt.Errorf("igdb: %w", err)
		}
		body, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
		res.Body.Close()
		if res.StatusCode == http.StatusTooManyRequests && attempt < 3 {
			time.Sleep(time.Duration(attempt+1) * time.Second)
			continue
		}
		if res.StatusCode != http.StatusOK {
			return fmt.Errorf("igdb %s: HTTP %d: %s", endpoint, res.StatusCode, strings.TrimSpace(string(body)))
		}
		return json.Unmarshal(body, out)
	}
}

type igdbGame struct {
	ID               int64  `json:"id"`
	Name             string `json:"name"`
	VersionParent    int64  `json:"version_parent"`
	ParentGame       int64  `json:"parent_game"`
	AlternativeNames []struct {
		Name string `json:"name"`
	} `json:"alternative_names"`
}

// searchKey é o texto "minificado" usado em todas as buscas: sem ™/®, sem
// acento, minúsculo e com qualquer caractere especial (":", "-", "'", "™"…)
// virando espaço, espaços repetidos juntados. Assim "Need for Speed™ Unbound"
// e "Need for Speed: Unbound" buscam os dois "need for speed unbound".
// O banco tem a mesma conta na função search_key (schema.sql).
func searchKey(text string) string {
	var b strings.Builder
	for _, r := range norm.NFD.String(strings.ToLower(text)) {
		switch {
		case unicode.Is(unicode.Mn, r):
		case unicode.IsLetter(r) || unicode.IsDigit(r):
			b.WriteRune(r)
		default:
			b.WriteRune(' ')
		}
	}
	return strings.Join(strings.Fields(b.String()), " ")
}

// searchQuery prepara o texto para o "search" do Apicalypse: a chave
// minificada (títulos de loja TODO EM CAIXA ALTA, com ™ ou pontuação acham
// menos), com escape por garantia.
func searchQuery(text string) string {
	return strings.NewReplacer(`\`, `\\`, `"`, `\"`).Replace(searchKey(text))
}

func (c *igdbClient) search(ctx context.Context, title string) ([]igdbGame, error) {
	q := fmt.Sprintf(`search "%s"; fields id,name,version_parent,parent_game,alternative_names.name; limit 10;`, searchQuery(title))
	var out []igdbGame
	err := c.query(ctx, "games", q, &out)
	return out, err
}

type igdbTTB struct {
	GameID   int64 `json:"game_id"`
	Hastily  int64 `json:"hastily"`
	Normally int64 `json:"normally"`
	Complete int64 `json:"completely"`
	Count    int64 `json:"count"`
}

// hours: "normal" em horas, caindo pro "rápido" quando não houver; 0 = sem dado.
func (t igdbTTB) hours() float64 {
	sec := t.Normally
	if sec == 0 {
		sec = t.Hastily
	}
	return math.Round(float64(sec)/360) / 10
}

func (c *igdbClient) timeToBeat(ctx context.Context, ids []int64) (map[int64]igdbTTB, error) {
	out := map[int64]igdbTTB{}
	for start := 0; start < len(ids); start += 200 {
		chunk := ids[start:min(start+200, len(ids))]
		parts := make([]string, len(chunk))
		for i, id := range chunk {
			parts[i] = strconv.FormatInt(id, 10)
		}
		var rows []igdbTTB
		q := fmt.Sprintf("fields game_id,hastily,normally,completely,count; where game_id = (%s); limit 500;", strings.Join(parts, ","))
		if err := c.query(ctx, "game_time_to_beats", q, &rows); err != nil {
			return nil, err
		}
		for _, r := range rows {
			out[r.GameID] = r
		}
	}
	return out, nil
}

// ---- casamento de títulos ----

var (
	reTrademark = regexp.MustCompile(`[™®©]`)
	// "Hollow Knight - Nintendo Switch 2 Edition", "... – Nintendo Switch 2 Edition"
	reSwitchEd = regexp.MustCompile(`(?i)\s*[-–—:]?\s*nintendo switch( 2)? edition\s*$`)
	// "(PS4 & PS5)", "PS4 & PS5", "for Nintendo Switch"
	rePlatformSfx = regexp.MustCompile(`(?i)\s*[-–—:(]?\s*(ps4\s*(&|and|e)\s*ps5|ps5\s*(&|and|e)\s*ps4|ps4|ps5|for nintendo switch|nintendo switch)\s*\)?\s*$`)
	// edições comerciais que no IGDB costumam ser o mesmo jogo
	reEditionSfx = regexp.MustCompile(`(?i)\s*[-–—:]?\s*(digital\s+)?(deluxe|standard|ultimate|gold|premium|complete|game of the year|goty|special|launch|digital)\s+edition\s*$`)
	reNonAlnum   = regexp.MustCompile(`[^a-z0-9]+`)
)

// searchTitle limpa o título da loja pro formato do IGDB.
func searchTitle(t string) string {
	t = reTrademark.ReplaceAllString(t, "")
	for _, re := range []*regexp.Regexp{reSwitchEd, rePlatformSfx, reEditionSfx} {
		t = re.ReplaceAllString(t, "")
	}
	return strings.TrimSpace(t)
}

// normTitle: minúsculo, sem acento nem pontuação, "&" = "and".
func normTitle(t string) string {
	t = strings.ToLower(searchTitle(t))
	t = strings.ReplaceAll(t, "&", " and ")
	var b strings.Builder
	for _, r := range norm.NFD.String(t) {
		if !unicode.Is(unicode.Mn, r) {
			b.WriteRune(r)
		}
	}
	return strings.TrimSpace(reNonAlnum.ReplaceAllString(b.String(), " "))
}

func tokenSimilarity(a, b string) float64 {
	ta, tb := map[string]bool{}, map[string]bool{}
	for _, w := range strings.Fields(a) {
		ta[w] = true
	}
	for _, w := range strings.Fields(b) {
		tb[w] = true
	}
	if len(ta) == 0 || len(tb) == 0 {
		return 0
	}
	inter := 0
	for w := range ta {
		if tb[w] {
			inter++
		}
	}
	return float64(inter) / float64(len(ta)+len(tb)-inter)
}

// pickCandidates devolve, em ordem de preferência, os ids do IGDB aceitos para
// o título: nome (ou nome alternativo) igual primeiro; senão o resultado mais
// parecido, se for bem parecido. Inclui o jogo "pai" de versões/edições, que
// costuma ser quem tem o tempo registrado.
func pickCandidates(title string, results []igdbGame) []int64 {
	want := normTitle(title)
	var exact, close []igdbGame
	bestScore := 0.0
	var best *igdbGame
	for i, g := range results {
		names := []string{g.Name}
		for _, a := range g.AlternativeNames {
			names = append(names, a.Name)
		}
		matched := false
		for _, n := range names {
			nn := normTitle(n)
			if nn == want {
				matched = true
				break
			}
			if s := tokenSimilarity(nn, want); s > bestScore {
				bestScore, best = s, &results[i]
			}
		}
		if matched {
			exact = append(exact, g)
		}
	}
	if len(exact) == 0 && best != nil && bestScore >= 0.8 {
		close = append(close, *best)
	}
	var ids []int64
	seen := map[int64]bool{}
	add := func(id int64) {
		if id != 0 && !seen[id] {
			seen[id] = true
			ids = append(ids, id)
		}
	}
	for _, g := range append(exact, close...) {
		add(g.ID)
		add(g.VersionParent)
		add(g.ParentGame)
	}
	return ids
}

// ---- job em segundo plano ----

type ttbMatch struct {
	ID     int64   `json:"id"`
	Title  string  `json:"title"`
	IgdbID int64   `json:"igdb_id"`
	Hours  float64 `json:"hours"`
}

type ttbStatus struct {
	Running    bool       `json:"running"`
	StartedAt  *time.Time `json:"started_at"`
	FinishedAt *time.Time `json:"finished_at"`
	Total      int        `json:"total"`
	Done       int        `json:"done"`
	Updated    int        `json:"updated"`
	Linked     int        `json:"linked"` // jogos que já tinham horas e foram ligados ao IGDB
	Cached     int        `json:"cached"` // jogos do IGDB baixados pro cache (nome, capa, data...)
	NotFound   []string   `json:"not_found"`
	Matched    []ttbMatch `json:"matched"`
	Error      string     `json:"error,omitempty"`
}

type ttbJob struct {
	mu     sync.Mutex
	status ttbStatus
}

func (j *ttbJob) snapshot() ttbStatus {
	j.mu.Lock()
	defer j.mu.Unlock()
	s := j.status
	s.NotFound = append([]string{}, s.NotFound...)
	s.Matched = append([]ttbMatch{}, s.Matched...)
	return s
}

func (j *ttbJob) update(fn func(*ttbStatus)) {
	j.mu.Lock()
	defer j.mu.Unlock()
	fn(&j.status)
}

type ttbCandidate struct {
	id       int64
	title    string
	igdbID   *int64
	hasHours bool     // já tem horas: só falta ligar ao IGDB
	ext      []string // ids na loja (psn:CUSA…, ms:…, steam:…)
}

// GET /api/sync/ttb
func (s *server) ttbStatus(w http.ResponseWriter, r *http.Request) {
	reply(w, s.ttb.snapshot(), nil)
}

// POST /api/sync/ttb[?retry=true]. retry=true reconsulta também os jogos que
// o IGDB não tinha em execuções anteriores.
func (s *server) ttbStart(w http.ResponseWriter, r *http.Request) {
	if !igdbConfigured() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "IGDB não configurado (INVENTARIO_IGDB_CLIENT_ID e INVENTARIO_IGDB_CLIENT_SECRET no .env do homelab)"})
		return
	}
	retry, _ := strconv.ParseBool(r.URL.Query().Get("retry"))
	if !s.startTTBSync(retry) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "o sync já está rodando", "status": s.ttb.snapshot()})
		return
	}
	writeJSON(w, http.StatusAccepted, s.ttb.snapshot())
}

// startTTBSync dispara o job se não houver outro rodando.
func (s *server) startTTBSync(retry bool) bool {
	started := false
	now := time.Now()
	s.ttb.update(func(st *ttbStatus) {
		if st.Running {
			return
		}
		*st = ttbStatus{Running: true, StartedAt: &now, NotFound: []string{}, Matched: []ttbMatch{}}
		started = true
	})
	if started {
		go s.runTTBSync(retry)
	}
	return started
}

func (s *server) runTTBSync(retry bool) {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Minute)
	defer cancel()
	err := s.syncTTB(ctx, retry)
	now := time.Now()
	s.ttb.update(func(st *ttbStatus) {
		st.Running = false
		st.FinishedAt = &now
		if err != nil {
			st.Error = err.Error()
		}
	})
	st := s.ttb.snapshot()
	log.Printf("sync ttb: %d/%d consultados, %d atualizados, %d sem dado no IGDB, erro=%v", st.Done, st.Total, st.Updated, len(st.NotFound), err)
}

func (s *server) syncTTB(ctx context.Context, retry bool) error {
	// Só cópias de sync automático (as manuais só você altera; ligue-as ao IGDB
	// pela tela do jogo). Não demo, sem horas ou sem ligação com o IGDB. Os que o IGDB não tinha só
	// voltam com retry ou se o jogo foi editado depois da última consulta (ex.:
	// você corrigiu o igdb_id). Quem já tem horas só ganha a ligação.
	rows, err := s.db.Query(ctx, `
		SELECT id, title, igdb_id, hours_to_beat IS NOT NULL, external_ids FROM games
		WHERE (hours_to_beat IS NULL OR igdb_id IS NULL) AND modality <> 'Demo' AND auto_sync
		  AND (ttb_checked_at IS NULL OR updated_at > ttb_checked_at OR $1)
		ORDER BY lower(title)`, retry)
	if err != nil {
		return err
	}
	var games []ttbCandidate
	for rows.Next() {
		var g ttbCandidate
		if err := rows.Scan(&g.id, &g.title, &g.igdbID, &g.hasHours, &g.ext); err != nil {
			rows.Close()
			return err
		}
		games = append(games, g)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}
	s.ttb.update(func(st *ttbStatus) { st.Total = len(games) })

	// autentica só se houver o que consultar
	var c *igdbClient
	client := func() (*igdbClient, error) {
		if c == nil {
			nc := newIGDBClient()
			if err := nc.auth(ctx); err != nil {
				return nil, err
			}
			c = nc
		}
		return c, nil
	}
	// no fim, baixa pro cache os jogos ligados que ainda não estão lá
	fillCache := func() error {
		n, err := s.ensureIGDBCache(ctx, client)
		s.ttb.update(func(st *ttbStatus) { st.Cached += n })
		return err
	}
	if len(games) == 0 {
		return fillCache()
	}
	if _, err := client(); err != nil {
		return err
	}

	// 0) ids da loja (CUSA, produto da Microsoft Store, app id da Steam) nos
	// ids externos do IGDB: casamento exato, sem depender do título
	var extIDs []string
	for _, g := range games {
		if g.igdbID == nil {
			extIDs = append(extIDs, g.ext...)
		}
	}
	extGame := map[string]int64{}
	if len(extIDs) > 0 {
		if m, err := c.externalGames(ctx, extIDs); err != nil {
			log.Printf("sync de tempos: ids externos no IGDB: %v", err) // segue pelo título
		} else {
			extGame = m
		}
	}

	// 1) candidatos por jogo (igdb_id manual, id da loja ou busca pelo título)
	cands := make([][]int64, len(games))
	var allIDs []int64
	for i, g := range games {
		if g.igdbID != nil {
			cands[i] = []int64{*g.igdbID}
		} else if id, ok := firstExt(extGame, g.ext); ok {
			cands[i] = []int64{id}
		} else {
			results, err := c.search(ctx, searchTitle(g.title))
			if err != nil {
				return fmt.Errorf("buscando %q: %w", g.title, err)
			}
			cands[i] = pickCandidates(g.title, results)
		}
		if !g.hasHours {
			allIDs = append(allIDs, cands[i]...)
		}
		s.ttb.update(func(st *ttbStatus) { st.Done = i + 1 })
	}

	// 2) tempos dos candidatos: do cache, e do IGDB só os que não estão lá
	hoursOf := map[int64]float64{}
	cached, err := s.cachedIGDB(ctx, allIDs)
	if err != nil {
		return err
	}
	var ask []int64
	for _, id := range allIDs {
		if r, ok := cached[id]; ok {
			if r.Hours != nil {
				hoursOf[id] = *r.Hours
			}
		} else {
			ask = append(ask, id)
		}
	}
	ttb, err := c.timeToBeat(ctx, ask)
	if err != nil {
		return err
	}
	for id, t := range ttb {
		if h := t.hours(); h > 0 {
			hoursOf[id] = h
		}
	}

	// 3) grava: primeiro candidato com tempo; nunca sobrescreve horas existentes
	for i, g := range games {
		if g.hasHours {
			var igdbID *int64
			if len(cands[i]) > 0 {
				igdbID = &cands[i][0]
			}
			if _, err := s.db.Exec(ctx, `UPDATE games SET ttb_checked_at = now(), igdb_id = coalesce(igdb_id, $2) WHERE id = $1`, g.id, igdbID); err != nil {
				return err
			}
			if igdbID != nil {
				s.ttb.update(func(st *ttbStatus) { st.Linked++ })
			}
			continue
		}
		var hit *ttbMatch
		for _, id := range cands[i] {
			if h := hoursOf[id]; h > 0 {
				hit = &ttbMatch{ID: g.id, Title: g.title, IgdbID: id, Hours: h}
				break
			}
		}
		if hit == nil {
			var igdbID *int64
			if g.igdbID == nil && len(cands[i]) > 0 {
				igdbID = &cands[i][0] // guarda o casamento mesmo sem tempo, pra você conferir
			}
			if _, err := s.db.Exec(ctx, `UPDATE games SET ttb_checked_at = now(), igdb_id = coalesce(igdb_id, $2) WHERE id = $1`, g.id, igdbID); err != nil {
				return err
			}
			s.ttb.update(func(st *ttbStatus) { st.NotFound = append(st.NotFound, g.title) })
			continue
		}
		tag, err := s.db.Exec(ctx, `
			UPDATE games SET hours_to_beat = $2, igdb_id = coalesce(igdb_id, $3), ttb_checked_at = now(), updated_at = now()
			WHERE id = $1 AND hours_to_beat IS NULL`, g.id, hit.Hours, hit.IgdbID)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 1 {
			s.ttb.update(func(st *ttbStatus) {
				st.Updated++
				st.Matched = append(st.Matched, *hit)
			})
		}
	}
	return fillCache()
}
