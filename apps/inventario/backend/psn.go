package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Troféus da PSN pela API que o app da PlayStation usa (não há API pública).
//
//	PSN_NPSSO  um NPSSO por conta, separados por vírgula
//
// O NPSSO é o cookie de sessão da conta: com a conta logada em
// playstation.com, abra https://ca.account.sony.com/api/v1/ssocookie e copie o
// valor de "npsso". Ele dura uns dois meses; quando vencer, o sync avisa qual
// conta precisa de um novo. A cada sync o NPSSO vira um token de acesso (que não
// é guardado), e daí lemos o resumo, o perfil e a lista de jogos com troféus.
//
// O nome da conta no inventário é o onlineId da PSN: a conta é criada (ou
// atualizada, com o avatar) em accounts, com plataforma "PSN".

const (
	psnClientID    = "09515159-7237-4370-9b40-3806e67c0891"
	psnRedirectURI = "com.scee.psxandroid.scecompcall://redirect"
	// client_id:client_secret do app da PlayStation, em base64 (público, igual em todos os clientes)
	psnBasicAuth = "MDk1MTUxNTktNzIzNy00MzcwLTliNDAtMzgwNmU2N2MwODkxOnVjUGprYTV0bnRCMktxc1A="
)

func psnTokens() []string {
	var out []string
	for _, t := range strings.Split(os.Getenv("PSN_NPSSO"), ",") {
		if t = strings.TrimSpace(t); t != "" {
			out = append(out, t)
		}
	}
	return out
}

func psnConfigured() bool { return len(psnTokens()) > 0 }

// psnHint identifica um NPSSO nas mensagens sem expor o valor (só os 4 últimos).
func psnHint(npsso string) string {
	if len(npsso) <= 4 {
		return "NPSSO ****"
	}
	return "NPSSO …" + npsso[len(npsso)-4:]
}

type psnClient struct {
	authBase string // https://ca.account.sony.com (PSN_AUTH_BASE em teste)
	apiBase  string // https://m.np.playstation.com (PSN_API_BASE em teste)
	http     *http.Client
	token    string
}

func newPSNClient() *psnClient {
	return &psnClient{
		authBase: strings.TrimRight(env("PSN_AUTH_BASE", "https://ca.account.sony.com"), "/"),
		apiBase:  strings.TrimRight(env("PSN_API_BASE", "https://m.np.playstation.com"), "/"),
		http: &http.Client{
			Timeout: 30 * time.Second,
			// o authorize responde com redirect para o app; o código vem no Location
			CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
		},
	}
}

var errPSNExpired = errors.New("a PSN recusou o NPSSO (vencido ou de outra sessão): pegue um novo em https://ca.account.sony.com/api/v1/ssocookie com a conta logada")

// login troca o NPSSO por um token de acesso (código de autorização → token).
func (c *psnClient) login(ctx context.Context, npsso string) error {
	q := url.Values{
		"access_type":   {"offline"},
		"client_id":     {psnClientID},
		"redirect_uri":  {psnRedirectURI},
		"response_type": {"code"},
		"scope":         {"psn:mobile.v2.core psn:clientapp"},
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.authBase+"/api/authz/v3/oauth/authorize?"+q.Encode(), nil)
	if err != nil {
		return err
	}
	req.Header.Set("Cookie", "npsso="+npsso)
	res, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("psn: %w", err)
	}
	res.Body.Close()
	loc, _ := url.Parse(res.Header.Get("Location"))
	code := ""
	if loc != nil {
		code = loc.Query().Get("code")
	}
	if code == "" {
		return errPSNExpired
	}

	form := url.Values{
		"code":         {code},
		"redirect_uri": {psnRedirectURI},
		"grant_type":   {"authorization_code"},
		"token_format": {"jwt"},
	}
	req, err = http.NewRequestWithContext(ctx, http.MethodPost, c.authBase+"/api/authz/v3/oauth/token", strings.NewReader(form.Encode()))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	req.Header.Set("Authorization", "Basic "+psnBasicAuth)
	res, err = c.http.Do(req)
	if err != nil {
		return fmt.Errorf("psn: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("psn: troca do código pelo token respondeu HTTP %d", res.StatusCode)
	}
	var tok struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(res.Body).Decode(&tok); err != nil || tok.AccessToken == "" {
		return errors.New("psn: resposta do token sem access_token")
	}
	c.token = tok.AccessToken
	return nil
}

// tentativas extras e a espera antes de cada uma, quando a PSN responde 5xx/429
var psnRetryDelays = []time.Duration{2 * time.Second, 5 * time.Second}

type psnRetryable struct{ error }

func (c *psnClient) get(ctx context.Context, path string, out any) error {
	for i := 0; ; i++ {
		err := c.getOnce(ctx, path, out)
		var r psnRetryable
		if !errors.As(err, &r) {
			return err
		}
		if i >= len(psnRetryDelays) {
			return r.error
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(psnRetryDelays[i]):
		}
	}
}

func (c *psnClient) getOnce(ctx context.Context, path string, out any) error {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.apiBase+path, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	res, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("psn: %w", err)
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
		return errPSNExpired
	}
	if res.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(io.LimitReader(res.Body, 300))
		err := fmt.Errorf("psn respondeu HTTP %d em %s: %s", res.StatusCode, strings.SplitN(path, "?", 2)[0], strings.TrimSpace(string(body)))
		if res.StatusCode >= 500 || res.StatusCode == http.StatusTooManyRequests {
			return psnRetryable{err}
		}
		return err
	}
	return json.NewDecoder(res.Body).Decode(out)
}

type trophyCounts struct {
	Platinum int `json:"platinum"`
	Gold     int `json:"gold"`
	Silver   int `json:"silver"`
	Bronze   int `json:"bronze"`
}

type psnSummary struct {
	AccountID string       `json:"accountId"`
	Level     int          `json:"trophyLevel"`
	Progress  int          `json:"progress"`
	Tier      int          `json:"tier"`
	Earned    trophyCounts `json:"earnedTrophies"`
}

type psnProfile struct {
	OnlineID string `json:"onlineId"`
	Avatars  []struct {
		Size string `json:"size"`
		URL  string `json:"url"`
	} `json:"avatars"`
}

func (p psnProfile) avatar() string {
	best := ""
	for _, a := range p.Avatars {
		if best == "" || a.Size == "l" || a.Size == "xl" {
			best = a.URL
		}
	}
	return best
}

type psnTitle struct {
	ServiceName     string       `json:"npServiceName"`
	CommunicationID string       `json:"npCommunicationId"`
	Name            string       `json:"trophyTitleName"`
	IconURL         string       `json:"trophyTitleIconUrl"`
	Platform        string       `json:"trophyTitlePlatform"` // "PS5" ou "PS4,PSVITA"
	Progress        int          `json:"progress"`
	Defined         trophyCounts `json:"definedTrophies"`
	Earned          trophyCounts `json:"earnedTrophies"`
	LastUpdated     *time.Time   `json:"lastUpdatedDateTime"`
}

// psnPageSize: jogos por página da PSN; cada página é gravada num lote
const psnPageSize = 100

// account faz o login e lê o resumo e o perfil da conta.
func (c *psnClient) account(ctx context.Context, npsso string) (psnSummary, psnProfile, error) {
	var sum psnSummary
	var prof psnProfile
	if err := c.login(ctx, npsso); err != nil {
		return sum, prof, err
	}
	if err := c.get(ctx, "/api/trophy/v1/users/me/trophySummary", &sum); err != nil {
		return sum, prof, err
	}
	if err := c.get(ctx, "/api/userProfile/v1/internal/users/"+url.PathEscape(sum.AccountID)+"/profiles", &prof); err != nil {
		return sum, prof, err
	}
	if prof.OnlineID == "" {
		return sum, prof, errors.New("psn: perfil sem onlineId")
	}
	return sum, prof, nil
}

// eachTitlesPage lê a lista de jogos com troféus página por página.
func (c *psnClient) eachTitlesPage(ctx context.Context, fn func(page []psnTitle, total int) error) error {
	for offset, guard := 0, 0; guard < 200; guard++ {
		var page struct {
			Titles     []psnTitle `json:"trophyTitles"`
			Total      int        `json:"totalItemCount"`
			NextOffset *int       `json:"nextOffset"`
		}
		if err := c.get(ctx, fmt.Sprintf("/api/trophy/v1/users/me/trophyTitles?limit=%d&offset=%d", psnPageSize, offset), &page); err != nil {
			return err
		}
		if err := fn(page.Titles, page.Total); err != nil {
			return err
		}
		if page.NextOffset == nil || *page.NextOffset <= offset || len(page.Titles) == 0 {
			return nil
		}
		offset = *page.NextOffset
	}
	return nil
}

// trophyAccount: resumo de uma conta, como vai para o front.
type trophyAccount struct {
	Account     string    `json:"account" db:"account"`
	AccountID   string    `json:"account_id" db:"account_id"`
	AvatarURL   *string   `json:"avatar_url" db:"avatar_url"`
	TrophyLevel int       `json:"trophy_level" db:"trophy_level"`
	Progress    int       `json:"progress" db:"progress"`
	Tier        int       `json:"tier" db:"tier"`
	Platinum    int       `json:"platinum" db:"platinum"`
	Gold        int       `json:"gold" db:"gold"`
	Silver      int       `json:"silver" db:"silver"`
	Bronze      int       `json:"bronze" db:"bronze"`
	Games       int       `json:"games" db:"games"`
	SyncedAt    time.Time `json:"synced_at" db:"synced_at"`
}

type trophyTitle struct {
	Account         string     `json:"account" db:"account"`
	CommunicationID string     `json:"np_communication_id" db:"np_communication_id"`
	ServiceName     string     `json:"np_service_name" db:"np_service_name"`
	Name            string     `json:"name" db:"name"`
	IconURL         *string    `json:"icon_url" db:"icon_url"`
	Platforms       []string   `json:"platforms" db:"platforms"`
	Progress        int        `json:"progress" db:"progress"`
	DefinedPlatinum int        `json:"defined_platinum" db:"defined_platinum"`
	DefinedGold     int        `json:"defined_gold" db:"defined_gold"`
	DefinedSilver   int        `json:"defined_silver" db:"defined_silver"`
	DefinedBronze   int        `json:"defined_bronze" db:"defined_bronze"`
	EarnedPlatinum  int        `json:"earned_platinum" db:"earned_platinum"`
	EarnedGold      int        `json:"earned_gold" db:"earned_gold"`
	EarnedSilver    int        `json:"earned_silver" db:"earned_silver"`
	EarnedBronze    int        `json:"earned_bronze" db:"earned_bronze"`
	LastUpdated     *time.Time `json:"last_updated" db:"last_updated"`
	SyncedAt        time.Time  `json:"-" db:"synced_at"`
	// title_ref: jogo único (titles) ligado; ver titles.go
	TitleRef       *int64     `json:"title_ref" db:"title_ref"`
	TitleCheckedAt *time.Time `json:"-" db:"title_checked_at"`
	TitleManual    bool       `json:"title_manual" db:"title_manual"`
}

// GET /api/sync/trophies: progresso/resultado do último sync.
func (s *server) trophySyncStatus(w http.ResponseWriter, r *http.Request) {
	reply(w, s.psnSync.snapshot(), nil)
}

// POST /api/sync/trophies: dispara o sync de todas as contas de PSN_NPSSO em
// segundo plano. Uma conta com erro não impede as outras.
func (s *server) syncTrophies(w http.ResponseWriter, r *http.Request) {
	if !psnConfigured() {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "nenhum NPSSO configurado (INVENTARIO_PSN_NPSSO no .env do homelab)"})
		return
	}
	serveStart(w, &s.psnSync, s.runPSNSync)
}

func (s *server) runPSNSync(ctx context.Context) error {
	tokens := psnTokens()
	s.psnSync.update(func(st *syncProgress) { st.AccountsTotal = len(tokens) })
	for i, npsso := range tokens {
		res, err := s.syncPSNAccount(ctx, npsso)
		who := res.Account
		if who == "" {
			who = fmt.Sprintf("conta %d (%s)", i+1, psnHint(npsso))
		}
		s.psnSync.accountDone(&res, err, who)
	}
	s.linkTrophiesAsync()
	return nil
}

// syncPSNAccount grava o resumo da conta e depois cada página de jogos num
// lote próprio. No fim, apaga os jogos que não vieram (ex.: escondidos no perfil).
func (s *server) syncPSNAccount(ctx context.Context, npsso string) (syncAccountResult, error) {
	res := syncAccountResult{}
	c := newPSNClient()
	sum, prof, err := c.account(ctx, npsso)
	if err != nil {
		return res, err
	}
	name := prof.OnlineID
	res.Account, res.Level = name, sum.Level
	s.psnSync.update(func(st *syncProgress) { st.Account, st.GamesDone, st.GamesTotal = name, 0, 0 })

	run := time.Now()
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error { return savePSNAccount(ctx, tx, sum, prof) })
	if err != nil {
		return res, err
	}
	err = c.eachTitlesPage(ctx, func(page []psnTitle, total int) error {
		if err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error { return upsertPSNTitles(ctx, tx, name, page, run) }); err != nil {
			return err
		}
		res.Games += len(page)
		s.psnSync.update(func(st *syncProgress) {
			st.GamesDone += len(page)
			st.GamesTotal = max(total, st.GamesDone)
			st.Saved += len(page)
		})
		return nil
	})
	if err != nil {
		return res, err // as páginas já gravadas ficam
	}
	_, err = s.db.Exec(ctx, "DELETE FROM psn_trophy_titles WHERE account = $1 AND synced_at < $2", name, run)
	if err == nil {
		// CUSA/PPSA → NPWR: liga os troféus às cópias da coleção pelo id do jogo
		if e := s.mapPSNTitleIDs(ctx, c, name); e != nil {
			log.Printf("psn %s: title ids dos troféus: %v", name, e)
		}
	}
	return res, err
}

// mapPSNTitleIDs pergunta à PSN o NPWR (lista de troféus) de cada title id
// (CUSA/PPSA) das cópias da coleção desta conta e grava em psn_np_title_ids.
// Cada title id é perguntado de novo só depois de 30 dias.
func (s *server) mapPSNTitleIDs(ctx context.Context, c *psnClient, account string) error {
	rows, err := s.db.Query(ctx, `
		SELECT DISTINCT substr(e, 5) FROM games, unnest(external_ids) e
		WHERE e LIKE 'psn:%' AND $1 = ANY(accounts)
		  AND NOT EXISTS (SELECT 1 FROM psn_np_title_ids m WHERE m.account = $1 AND m.np_title_id = substr(e, 5)
		                  AND m.checked_at > now() - interval '30 days')`, account)
	if err != nil {
		return err
	}
	ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for start := 0; start < len(ids); start += 5 { // a PSN aceita até 5 por pedido
		chunk := ids[start:min(start+5, len(ids))]
		var page struct {
			Titles []struct {
				NpTitleID    string `json:"npTitleId"`
				TrophyTitles []struct {
					NpCommunicationID string `json:"npCommunicationId"`
				} `json:"trophyTitles"`
			} `json:"titles"`
		}
		path := "/api/trophy/v1/users/me/titles/trophyTitles?npTitleIds=" + url.QueryEscape(strings.Join(withPSNSuffix(chunk), ","))
		if err := c.get(ctx, path, &page); err != nil {
			return err
		}
		found := map[string]string{}
		for _, t := range page.Titles {
			if len(t.TrophyTitles) > 0 {
				found[strings.TrimSuffix(t.NpTitleID, "_00")] = t.TrophyTitles[0].NpCommunicationID
			}
		}
		for _, id := range chunk {
			var comm *string
			if v, ok := found[id]; ok && v != "" {
				comm = &v
			}
			if _, err := s.db.Exec(ctx, `INSERT INTO psn_np_title_ids (account, np_title_id, np_communication_id, checked_at)
				VALUES ($1, $2, $3, now()) ON CONFLICT (account, np_title_id)
				DO UPDATE SET np_communication_id = EXCLUDED.np_communication_id, checked_at = now()`, account, id, comm); err != nil {
				return err
			}
		}
	}
	return nil
}

// a PSN quer o title id com o sufixo de versão: CUSA12345_00
func withPSNSuffix(ids []string) []string {
	out := make([]string, len(ids))
	for i, id := range ids {
		out[i] = id + "_00"
	}
	return out
}

func savePSNAccount(ctx context.Context, tx pgx.Tx, sum psnSummary, prof psnProfile) error {
	name := prof.OnlineID
	avatar := prof.avatar()
	acc := map[string]any{"name": name, "platform": "PSN"}
	if avatar != "" {
		acc["avatar_url"] = avatar
	}
	raw, _ := json.Marshal(acc)
	if _, _, err := upsert[Account](ctx, tx, raw); err != nil {
		return fmt.Errorf("conta %s: %w", name, err)
	}
	e := sum.Earned
	_, err := tx.Exec(ctx, `
		INSERT INTO psn_trophy_accounts (account, account_id, avatar_url, trophy_level, progress, tier, platinum, gold, silver, bronze, synced_at)
		VALUES ($1, $2, NULLIF($3, ''), $4, $5, $6, $7, $8, $9, $10, now())
		ON CONFLICT (account) DO UPDATE SET account_id = EXCLUDED.account_id, avatar_url = EXCLUDED.avatar_url,
			trophy_level = EXCLUDED.trophy_level, progress = EXCLUDED.progress, tier = EXCLUDED.tier,
			platinum = EXCLUDED.platinum, gold = EXCLUDED.gold, silver = EXCLUDED.silver, bronze = EXCLUDED.bronze,
			synced_at = now()`,
		name, sum.AccountID, avatar, sum.Level, sum.Progress, sum.Tier, e.Platinum, e.Gold, e.Silver, e.Bronze)
	return err
}

func upsertPSNTitles(ctx context.Context, tx pgx.Tx, account string, titles []psnTitle, run time.Time) error {
	b := &pgx.Batch{}
	for _, t := range titles {
		var icon *string
		if t.IconURL != "" {
			icon = &t.IconURL
		}
		b.Queue(`
			INSERT INTO psn_trophy_titles (account, np_communication_id, np_service_name, name, icon_url, platforms, progress,
				defined_platinum, defined_gold, defined_silver, defined_bronze,
				earned_platinum, earned_gold, earned_silver, earned_bronze, last_updated, synced_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
			ON CONFLICT (account, np_communication_id) DO UPDATE SET
				np_service_name = EXCLUDED.np_service_name, name = EXCLUDED.name, icon_url = EXCLUDED.icon_url,
				platforms = EXCLUDED.platforms, progress = EXCLUDED.progress,
				defined_platinum = EXCLUDED.defined_platinum, defined_gold = EXCLUDED.defined_gold,
				defined_silver = EXCLUDED.defined_silver, defined_bronze = EXCLUDED.defined_bronze,
				earned_platinum = EXCLUDED.earned_platinum, earned_gold = EXCLUDED.earned_gold,
				earned_silver = EXCLUDED.earned_silver, earned_bronze = EXCLUDED.earned_bronze,
				last_updated = EXCLUDED.last_updated, synced_at = EXCLUDED.synced_at`,
			account, t.CommunicationID, t.ServiceName, strings.TrimSpace(t.Name), icon, cleanList(strings.Split(t.Platform, ",")), t.Progress,
			t.Defined.Platinum, t.Defined.Gold, t.Defined.Silver, t.Defined.Bronze,
			t.Earned.Platinum, t.Earned.Gold, t.Earned.Silver, t.Earned.Bronze, t.LastUpdated, run)
	}
	return tx.SendBatch(ctx, b).Close()
}

// trophies: GET /api/trophies[?account=nome]. Resumo de cada conta e os jogos
// com troféus, os jogados mais recentemente primeiro.
func (s *server) trophies(w http.ResponseWriter, r *http.Request) {
	account := r.URL.Query().Get("account")
	rows, err := s.db.Query(r.Context(), `
		SELECT a.*, (SELECT count(*) FROM psn_trophy_titles t WHERE t.account = a.account)::int AS games
		FROM psn_trophy_accounts a ORDER BY a.trophy_level DESC, a.account`)
	if err != nil {
		reply(w, nil, err)
		return
	}
	accounts, err := pgx.CollectRows(rows, pgx.RowToStructByName[trophyAccount])
	if err != nil {
		reply(w, nil, err)
		return
	}
	rows, err = s.db.Query(r.Context(), `
		SELECT * FROM psn_trophy_titles
		WHERE $1 = '' OR account = $1
		ORDER BY last_updated DESC NULLS LAST, name`, account)
	if err != nil {
		reply(w, nil, err)
		return
	}
	titles, err := pgx.CollectRows(rows, pgx.RowToStructByName[trophyTitle])
	reply(w, map[string]any{"accounts": accounts, "titles": titles}, err)
}
