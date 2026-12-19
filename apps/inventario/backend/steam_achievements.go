package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// Conquistas da Steam pela Web API oficial, com a mesma STEAM_API_KEY e os
// mesmos STEAM_IDS da importação da biblioteca. Para cada jogo já jogado
// (playtime > 0) pedimos as conquistas do jogador; jogos sem conquistas ficam
// de fora. O perfil precisa ter "Detalhes de jogos" públicos.

// quantos jogos consultamos ao mesmo tempo (uma chamada por jogo)
const steamAchievementWorkers = 8

var errSteamNoStats = errors.New("jogo sem conquistas")

// steamGameError: um jogo específico falhou (a Steam responde 5xx ou 429 para
// alguns apps, ex.: jogos tirados da loja). Não derruba a conta: o jogo é
// pulado e fica com os dados do sync anterior.
type steamGameError struct{ msg string }

func (e steamGameError) Error() string { return e.msg }

// tentativas extras e a espera antes de cada uma (sobrescrito nos testes)
var steamRetryDelays = []time.Duration{time.Second, 3 * time.Second}

// playerAchievements com novas tentativas nos erros de um jogo só.
func (c *steamClient) playerAchievements(ctx context.Context, steamID string, appID int) (int, int, *time.Time, error) {
	for i := 0; ; i++ {
		got, total, last, err := c.playerAchievementsOnce(ctx, steamID, appID)
		var gerr steamGameError
		if !errors.As(err, &gerr) || i >= len(steamRetryDelays) {
			return got, total, last, err
		}
		select {
		case <-ctx.Done():
			return 0, 0, nil, ctx.Err()
		case <-time.After(steamRetryDelays[i]):
		}
	}
}

type steamAchievement struct {
	Achieved   int   `json:"achieved"`
	UnlockTime int64 `json:"unlocktime"`
}

// playerAchievementsOnce devolve (desbloqueadas, total, último desbloqueio).
func (c *steamClient) playerAchievementsOnce(ctx context.Context, steamID string, appID int) (int, int, *time.Time, error) {
	q := url.Values{"steamid": {steamID}, "appid": {fmt.Sprint(appID)}, "key": {c.key}, "format": {"json"}}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+"/ISteamUserStats/GetPlayerAchievements/v1/?"+q.Encode(), nil)
	if err != nil {
		return 0, 0, nil, err
	}
	res, err := c.http.Do(req)
	if err != nil {
		if ctx.Err() != nil {
			return 0, 0, nil, ctx.Err()
		}
		return 0, 0, nil, steamGameError{fmt.Sprintf("app %d: %v", appID, err)}
	}
	defer res.Body.Close()
	var body struct {
		PlayerStats struct {
			Success      bool               `json:"success"`
			Error        string             `json:"error"`
			Achievements []steamAchievement `json:"achievements"`
		} `json:"playerstats"`
	}
	raw, _ := io.ReadAll(io.LimitReader(res.Body, 4<<20))
	_ = json.Unmarshal(raw, &body)
	msg := strings.ToLower(body.PlayerStats.Error)
	switch {
	case strings.Contains(msg, "no stats"):
		return 0, 0, nil, errSteamNoStats
	case strings.Contains(msg, "not public"):
		return 0, 0, nil, fmt.Errorf("perfil %s privado: deixe “Detalhes de jogos” públicos na privacidade da Steam", steamID)
	case res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden:
		return 0, 0, nil, errors.New("steam recusou a STEAM_API_KEY (inválida ou revogada)")
	case res.StatusCode != http.StatusOK || !body.PlayerStats.Success:
		return 0, 0, nil, steamGameError{fmt.Sprintf("app %d: HTTP %d", appID, res.StatusCode)}
	}
	achieved, last := 0, int64(0)
	for _, a := range body.PlayerStats.Achievements {
		if a.Achieved == 1 {
			achieved++
			last = max(last, a.UnlockTime)
		}
	}
	var lastAt *time.Time
	if last > 0 {
		t := time.Unix(last, 0).UTC()
		lastAt = &t
	}
	return achieved, len(body.PlayerStats.Achievements), lastAt, nil
}

func (c *steamClient) level(ctx context.Context, steamID string) (int, error) {
	var body struct {
		Response struct {
			Level int `json:"player_level"`
		} `json:"response"`
	}
	err := c.get(ctx, "/IPlayerService/GetSteamLevel/v1/", url.Values{"steamid": {steamID}}, &body)
	return body.Response.Level, err
}

type achievementTitle struct {
	Account         string     `json:"account" db:"account"`
	AppID           int        `json:"app_id" db:"app_id"`
	Name            string     `json:"name" db:"name"`
	IconURL         *string    `json:"icon_url" db:"icon_url"`
	Achieved        int        `json:"achieved" db:"achieved"`
	Total           int        `json:"total" db:"total"`
	PlaytimeMinutes int        `json:"playtime_minutes" db:"playtime_minutes"`
	LastUnlocked    *time.Time `json:"last_unlocked" db:"last_unlocked"`
	SyncedAt        time.Time  `json:"-" db:"synced_at"`
	// title_ref: jogo único (titles) ligado; ver titles.go
	TitleRef       *int64     `json:"title_ref" db:"title_ref"`
	TitleCheckedAt *time.Time `json:"-" db:"title_checked_at"`
	TitleManual    bool       `json:"title_manual" db:"title_manual"`
}

type achievementAccount struct {
	Account      string    `json:"account" db:"account"`
	SteamID      string    `json:"steam_id" db:"steam_id"`
	AvatarURL    *string   `json:"avatar_url" db:"avatar_url"`
	SteamLevel   int       `json:"steam_level" db:"steam_level"`
	Achievements int       `json:"achievements" db:"achievements"`
	PerfectGames int       `json:"perfect_games" db:"perfect_games"`
	Games        int       `json:"games" db:"games"`
	SyncedAt     time.Time `json:"synced_at" db:"synced_at"`
}

// jogos gravados por lote
const steamBatchSize = 25

// steamOutcome: o resultado de um jogo, como sai dos workers.
type steamOutcome struct {
	game    steamGame
	title   *achievementTitle // nil: jogo sem conquistas, pulado ou erro
	skipped bool              // a Steam não respondeu este jogo (fica o dado anterior)
	err     error             // erro que para a conta (chave, perfil privado…)
}

func playedGames(games []steamGame) []steamGame {
	out := games[:0:0]
	for _, g := range games {
		if g.PlaytimeMinutes > 0 {
			out = append(out, g)
		}
	}
	return out
}

// achievements consulta as conquistas de cada jogo com steamAchievementWorkers
// em paralelo e entrega um resultado por jogo no canal (fechado no fim).
func (c *steamClient) achievements(ctx context.Context, steamID, account string, games []steamGame) <-chan steamOutcome {
	out := make(chan steamOutcome)
	jobs := make(chan steamGame)
	var wg sync.WaitGroup
	for range steamAchievementWorkers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for g := range jobs {
				o := steamOutcome{game: g}
				got, total, last, err := c.playerAchievements(ctx, steamID, g.AppID)
				switch {
				case errors.Is(err, errSteamNoStats) || (err == nil && total == 0):
				case errors.As(err, new(steamGameError)):
					o.skipped = true
				case err != nil:
					o.err = err
				default:
					lib := g.library()
					o.title = &achievementTitle{Account: account, AppID: g.AppID, Name: lib.Title, IconURL: &lib.CoverURL,
						Achieved: got, Total: total, PlaytimeMinutes: g.PlaytimeMinutes, LastUnlocked: last}
				}
				out <- o
			}
		}()
	}
	go func() {
		for _, g := range games {
			if ctx.Err() != nil {
				break
			}
			jobs <- g
		}
		close(jobs)
		wg.Wait()
		close(out)
	}()
	return out
}

// GET /api/sync/achievements: progresso/resultado do último sync.
func (s *server) achievementSyncStatus(w http.ResponseWriter, r *http.Request) {
	reply(w, s.steamSync.snapshot(), nil)
}

// POST /api/sync/achievements: dispara o sync de todas as contas de STEAM_IDS
// em segundo plano. Uma conta com erro não impede as outras.
func (s *server) syncAchievements(w http.ResponseWriter, r *http.Request) {
	if newSteamClient().key == "" || len(steamIDs()) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Steam não configurada (INVENTARIO_STEAM_API_KEY e INVENTARIO_STEAM_IDS no .env do homelab)"})
		return
	}
	serveStart(w, &s.steamSync, s.runSteamSync)
}

func (s *server) runSteamSync(ctx context.Context) error {
	ids := steamIDs()
	s.steamSync.update(func(st *syncProgress) { st.AccountsTotal = len(ids) })
	for _, id := range ids {
		res, skipped, err := s.syncSteamAccount(ctx, id)
		who := res.Account
		if who == "" {
			who = id
		}
		s.steamSync.accountDone(&res, err, who)
		if err == nil && len(skipped) > 0 {
			names := make([]string, 0, 6)
			for i, g := range skipped {
				if i == 5 {
					names = append(names, "…")
					break
				}
				names = append(names, g.library().Title)
			}
			msg := fmt.Sprintf("%s: a Steam não respondeu as conquistas de %d jogo(s), que ficaram com os dados do sync anterior: %s",
				who, len(skipped), strings.Join(names, ", "))
			s.steamSync.update(func(st *syncProgress) { st.Errors = append(st.Errors, msg) })
		}
	}
	s.linkTrophiesAsync()
	return nil
}

// syncSteamAccount grava a conta e depois os jogos em lotes de steamBatchSize,
// à medida que os workers respondem. Se a conta parar no meio, o que já foi
// gravado fica; só um sync completo apaga os jogos que não vieram.
func (s *server) syncSteamAccount(ctx context.Context, id string) (syncAccountResult, []steamGame, error) {
	res := syncAccountResult{}
	c := newSteamClient()
	player, err := c.player(ctx, id)
	if err != nil {
		return res, nil, err
	}
	res.Account = player.Name
	level, err := c.level(ctx, id)
	if err != nil {
		return res, nil, err
	}
	res.Level = level
	owned, err := c.ownedGames(ctx, id)
	if err != nil {
		return res, nil, err
	}
	played := playedGames(owned)
	name := player.Name
	s.steamSync.update(func(st *syncProgress) { st.Account, st.GamesDone, st.GamesTotal = name, 0, len(played) })

	run := time.Now()
	if err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error { return saveSteamAccount(ctx, tx, id, player, level) }); err != nil {
		return res, nil, err
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		batch   []achievementTitle
		skipped []steamGame
		fatal   error
	)
	flush := func() error {
		if len(batch) == 0 {
			return nil
		}
		err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
			if err := upsertSteamTitles(ctx, tx, batch, run); err != nil {
				return err
			}
			return refreshSteamTotals(ctx, tx, name)
		})
		if err == nil {
			n := len(batch)
			s.steamSync.update(func(st *syncProgress) { st.Saved += n })
			batch = batch[:0]
		}
		return err
	}
	for o := range c.achievements(ctx, id, name, played) { // lê até o fim, mesmo depois de um erro
		s.steamSync.update(func(st *syncProgress) { st.GamesDone++ })
		if fatal != nil {
			continue
		}
		switch {
		case o.err != nil:
			fatal = o.err
		case o.skipped:
			skipped = append(skipped, o.game)
		case o.title != nil:
			res.Games++
			res.Achievements += o.title.Achieved
			batch = append(batch, *o.title)
			if len(batch) >= steamBatchSize {
				fatal = flush()
			}
		}
		if fatal != nil {
			cancel()
		}
	}
	if fatal != nil {
		return res, skipped, fatal
	}
	if err := flush(); err != nil {
		return res, skipped, err
	}
	keep := make([]int, 0, len(skipped))
	for _, g := range skipped {
		keep = append(keep, g.AppID)
	}
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		// some o que não veio neste sync, exceto os jogos pulados por erro (ficam como estavam)
		if _, err := tx.Exec(ctx, "DELETE FROM steam_achievement_titles WHERE account = $1 AND synced_at < $2 AND NOT (app_id = ANY($3))", name, run, keep); err != nil {
			return err
		}
		return refreshSteamTotals(ctx, tx, name)
	})
	return res, skipped, err
}

func saveSteamAccount(ctx context.Context, tx pgx.Tx, steamID string, p steamPlayer, level int) error {
	acc, _ := json.Marshal(map[string]any{"name": p.Name, "platform": "Steam", "avatar_url": p.AvatarFull})
	if _, _, err := upsert[Account](ctx, tx, acc); err != nil {
		return fmt.Errorf("conta %s: %w", p.Name, err)
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO steam_achievement_accounts (account, steam_id, avatar_url, steam_level, synced_at)
		VALUES ($1, $2, NULLIF($3, ''), $4, now())
		ON CONFLICT (account) DO UPDATE SET steam_id = EXCLUDED.steam_id, avatar_url = EXCLUDED.avatar_url,
			steam_level = EXCLUDED.steam_level, synced_at = now()`,
		p.Name, steamID, p.AvatarFull, level)
	return err
}

func upsertSteamTitles(ctx context.Context, tx pgx.Tx, titles []achievementTitle, run time.Time) error {
	b := &pgx.Batch{}
	for _, t := range titles {
		b.Queue(`
			INSERT INTO steam_achievement_titles (account, app_id, name, icon_url, achieved, total, playtime_minutes, last_unlocked, synced_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			ON CONFLICT (account, app_id) DO UPDATE SET name = EXCLUDED.name, icon_url = EXCLUDED.icon_url,
				achieved = EXCLUDED.achieved, total = EXCLUDED.total, playtime_minutes = EXCLUDED.playtime_minutes,
				last_unlocked = EXCLUDED.last_unlocked, synced_at = EXCLUDED.synced_at`,
			t.Account, t.AppID, t.Name, t.IconURL, t.Achieved, t.Total, t.PlaytimeMinutes, t.LastUnlocked, run)
	}
	return tx.SendBatch(ctx, b).Close()
}

// refreshSteamTotals recalcula o resumo da conta pela tabela de jogos.
func refreshSteamTotals(ctx context.Context, tx pgx.Tx, account string) error {
	_, err := tx.Exec(ctx, `
		UPDATE steam_achievement_accounts a SET
			achievements = (SELECT coalesce(sum(achieved), 0) FROM steam_achievement_titles t WHERE t.account = a.account),
			perfect_games = (SELECT count(*) FROM steam_achievement_titles t WHERE t.account = a.account AND t.total > 0 AND t.achieved = t.total)
		WHERE a.account = $1`, account)
	return err
}

// achievements: GET /api/achievements[?account=nome].
func (s *server) achievements(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(r.Context(), `
		SELECT a.*, (SELECT count(*) FROM steam_achievement_titles t WHERE t.account = a.account)::int AS games
		FROM steam_achievement_accounts a ORDER BY a.achievements DESC, a.account`)
	if err != nil {
		reply(w, nil, err)
		return
	}
	accounts, err := pgx.CollectRows(rows, pgx.RowToStructByName[achievementAccount])
	if err != nil {
		reply(w, nil, err)
		return
	}
	rows, err = s.db.Query(r.Context(), `
		SELECT * FROM steam_achievement_titles
		WHERE $1 = '' OR account = $1
		ORDER BY last_unlocked DESC NULLS LAST, name`, r.URL.Query().Get("account"))
	if err != nil {
		reply(w, nil, err)
		return
	}
	titles, err := pgx.CollectRows(rows, pgx.RowToStructByName[achievementTitle])
	reply(w, map[string]any{"accounts": accounts, "titles": titles}, err)
}
