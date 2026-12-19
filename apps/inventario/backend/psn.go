package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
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

type psnFetched struct {
	npsso   string
	summary psnSummary
	profile psnProfile
	titles  []psnTitle
}

func (c *psnClient) fetch(ctx context.Context, npsso string) (psnFetched, error) {
	f := psnFetched{npsso: npsso}
	if err := c.login(ctx, npsso); err != nil {
		return f, err
	}
	if err := c.get(ctx, "/api/trophy/v1/users/me/trophySummary", &f.summary); err != nil {
		return f, err
	}
	if err := c.get(ctx, "/api/userProfile/v1/internal/users/"+url.PathEscape(f.summary.AccountID)+"/profiles", &f.profile); err != nil {
		return f, err
	}
	if f.profile.OnlineID == "" {
		return f, errors.New("psn: perfil sem onlineId")
	}
	for offset, guard := 0, 0; guard < 50; guard++ {
		var page struct {
			Titles     []psnTitle `json:"trophyTitles"`
			Total      int        `json:"totalItemCount"`
			NextOffset *int       `json:"nextOffset"`
		}
		if err := c.get(ctx, fmt.Sprintf("/api/trophy/v1/users/me/trophyTitles?limit=800&offset=%d", offset), &page); err != nil {
			return f, err
		}
		f.titles = append(f.titles, page.Titles...)
		if page.NextOffset == nil || *page.NextOffset <= offset || len(page.Titles) == 0 {
			break
		}
		offset = *page.NextOffset
	}
	return f, nil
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
}

// um sync por vez (o botão pode ser clicado de novo enquanto o outro roda)
var psnSyncMu sync.Mutex

type psnSyncResult struct {
	Account string `json:"account"`
	Titles  int    `json:"titles"`
	Level   int    `json:"trophy_level"`
}

// syncTrophies: POST /api/sync/trophies. Lê todas as contas de PSN_NPSSO e
// grava o que deu certo; as que falharam vêm em "errors" (as outras não param).
func (s *server) syncTrophies(w http.ResponseWriter, r *http.Request) {
	tokens := psnTokens()
	if len(tokens) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "nenhum NPSSO configurado (INVENTARIO_PSN_NPSSO no .env do homelab)"})
		return
	}
	if !psnSyncMu.TryLock() {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "já tem um sync de troféus rodando"})
		return
	}
	defer psnSyncMu.Unlock()

	results := []psnSyncResult{}
	errs := []string{}
	for i, npsso := range tokens {
		f, err := newPSNClient().fetch(r.Context(), npsso)
		if err == nil {
			err = pgx.BeginFunc(r.Context(), s.db, func(tx pgx.Tx) error { return saveTrophies(r.Context(), tx, f) })
		}
		if err != nil {
			who := f.profile.OnlineID
			if who == "" {
				who = fmt.Sprintf("conta %d (%s)", i+1, psnHint(npsso))
			}
			errs = append(errs, fmt.Sprintf("%s: %v", who, err))
			continue
		}
		results = append(results, psnSyncResult{Account: f.profile.OnlineID, Titles: len(f.titles), Level: f.summary.Level})
	}
	body := map[string]any{"accounts": results, "errors": errs}
	if len(results) == 0 {
		body["error"] = strings.Join(errs, " · ")
		writeJSON(w, http.StatusBadGateway, body)
		return
	}
	writeJSON(w, http.StatusOK, body)
}

func saveTrophies(ctx context.Context, tx pgx.Tx, f psnFetched) error {
	name := f.profile.OnlineID
	avatar := f.profile.avatar()
	acc := map[string]any{"name": name, "platform": "PSN"}
	if avatar != "" {
		acc["avatar_url"] = avatar
	}
	raw, _ := json.Marshal(acc)
	if _, _, err := upsert[Account](ctx, tx, raw); err != nil {
		return fmt.Errorf("conta %s: %w", name, err)
	}
	e := f.summary.Earned
	_, err := tx.Exec(ctx, `
		INSERT INTO psn_trophy_accounts (account, account_id, avatar_url, trophy_level, progress, tier, platinum, gold, silver, bronze, synced_at)
		VALUES ($1, $2, NULLIF($3, ''), $4, $5, $6, $7, $8, $9, $10, now())
		ON CONFLICT (account) DO UPDATE SET account_id = EXCLUDED.account_id, avatar_url = EXCLUDED.avatar_url,
			trophy_level = EXCLUDED.trophy_level, progress = EXCLUDED.progress, tier = EXCLUDED.tier,
			platinum = EXCLUDED.platinum, gold = EXCLUDED.gold, silver = EXCLUDED.silver, bronze = EXCLUDED.bronze,
			synced_at = now()`,
		name, f.summary.AccountID, avatar, f.summary.Level, f.summary.Progress, f.summary.Tier, e.Platinum, e.Gold, e.Silver, e.Bronze)
	if err != nil {
		return err
	}
	// a lista da PSN é a verdade: some o que saiu dela (ex.: jogo escondido no perfil)
	if _, err := tx.Exec(ctx, "DELETE FROM psn_trophy_titles WHERE account = $1", name); err != nil {
		return err
	}
	rows := make([][]any, 0, len(f.titles))
	for _, t := range f.titles {
		var icon *string
		if t.IconURL != "" {
			icon = &t.IconURL
		}
		rows = append(rows, []any{name, t.CommunicationID, t.ServiceName, strings.TrimSpace(t.Name), icon, cleanList(strings.Split(t.Platform, ",")), t.Progress,
			t.Defined.Platinum, t.Defined.Gold, t.Defined.Silver, t.Defined.Bronze,
			t.Earned.Platinum, t.Earned.Gold, t.Earned.Silver, t.Earned.Bronze, t.LastUpdated})
	}
	_, err = tx.CopyFrom(ctx, pgx.Identifier{"psn_trophy_titles"}, []string{
		"account", "np_communication_id", "np_service_name", "name", "icon_url", "platforms", "progress",
		"defined_platinum", "defined_gold", "defined_silver", "defined_bronze",
		"earned_platinum", "earned_gold", "earned_silver", "earned_bronze", "last_updated",
	}, pgx.CopyFromRows(rows))
	return err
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
