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

type steamAchFetched struct {
	player  steamPlayer
	level   int
	titles  []achievementTitle
	skipped []steamGame // falharam mesmo depois das novas tentativas
}

func (c *steamClient) fetchAchievements(ctx context.Context, id string) (steamAchFetched, error) {
	f := steamAchFetched{}
	var err error
	if f.player, err = c.player(ctx, id); err != nil {
		return f, err
	}
	if f.level, err = c.level(ctx, id); err != nil {
		return f, err
	}
	games, err := c.ownedGames(ctx, id)
	if err != nil {
		return f, err
	}
	played := games[:0:0]
	for _, g := range games {
		if g.PlaytimeMinutes > 0 {
			played = append(played, g)
		}
	}

	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	var (
		mu       sync.Mutex
		wg       sync.WaitGroup
		firstErr error
		jobs     = make(chan steamGame)
	)
	for range steamAchievementWorkers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for g := range jobs {
				got, total, last, err := c.playerAchievements(ctx, id, g.AppID)
				mu.Lock()
				switch {
				case errors.Is(err, errSteamNoStats) || (err == nil && total == 0):
				case errors.As(err, new(steamGameError)):
					f.skipped = append(f.skipped, g)
				case err != nil:
					if firstErr == nil {
						firstErr = err
						cancel()
					}
				default:
					icon := g.library().CoverURL
					f.titles = append(f.titles, achievementTitle{Account: f.player.Name, AppID: g.AppID, Name: g.library().Title, IconURL: &icon,
						Achieved: got, Total: total, PlaytimeMinutes: g.PlaytimeMinutes, LastUnlocked: last})
				}
				mu.Unlock()
			}
		}()
	}
	for _, g := range played {
		if ctx.Err() != nil {
			break
		}
		jobs <- g
	}
	close(jobs)
	wg.Wait()
	return f, firstErr
}

var steamAchSyncMu sync.Mutex

// syncAchievements: POST /api/sync/achievements. Uma conta com erro não impede as outras.
func (s *server) syncAchievements(w http.ResponseWriter, r *http.Request) {
	c := newSteamClient()
	ids := steamIDs()
	if c.key == "" || len(ids) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "Steam não configurada (INVENTARIO_STEAM_API_KEY e INVENTARIO_STEAM_IDS no .env do homelab)"})
		return
	}
	if !steamAchSyncMu.TryLock() {
		writeJSON(w, http.StatusConflict, map[string]string{"error": "já tem um sync de conquistas rodando"})
		return
	}
	defer steamAchSyncMu.Unlock()

	type result struct {
		Account      string `json:"account"`
		Games        int    `json:"games"`
		Achievements int    `json:"achievements"`
	}
	results := []result{}
	errs := []string{}
	for _, id := range ids {
		f, err := c.fetchAchievements(r.Context(), id)
		if err == nil {
			err = pgx.BeginFunc(r.Context(), s.db, func(tx pgx.Tx) error { return saveAchievements(r.Context(), tx, id, f) })
		}
		if err != nil {
			who := f.player.Name
			if who == "" {
				who = id
			}
			errs = append(errs, fmt.Sprintf("%s: %v", who, err))
			continue
		}
		if len(f.skipped) > 0 {
			names := make([]string, 0, 5)
			for i, g := range f.skipped {
				if i == 5 {
					names = append(names, "…")
					break
				}
				names = append(names, g.library().Title)
			}
			errs = append(errs, fmt.Sprintf("%s: a Steam não respondeu as conquistas de %d jogo(s), que ficaram com os dados do sync anterior: %s",
				f.player.Name, len(f.skipped), strings.Join(names, ", ")))
		}
		n := 0
		for _, t := range f.titles {
			n += t.Achieved
		}
		results = append(results, result{Account: f.player.Name, Games: len(f.titles), Achievements: n})
	}
	body := map[string]any{"accounts": results, "errors": errs}
	if len(results) == 0 {
		body["error"] = strings.Join(errs, " · ")
		writeJSON(w, http.StatusBadGateway, body)
		return
	}
	writeJSON(w, http.StatusOK, body)
}

func saveAchievements(ctx context.Context, tx pgx.Tx, steamID string, f steamAchFetched) error {
	name := f.player.Name
	acc, _ := json.Marshal(map[string]any{"name": name, "platform": "Steam", "avatar_url": f.player.AvatarFull})
	if _, _, err := upsert[Account](ctx, tx, acc); err != nil {
		return fmt.Errorf("conta %s: %w", name, err)
	}
	unlocked, perfect := 0, 0
	rows := make([][]any, 0, len(f.titles))
	for _, t := range f.titles {
		unlocked += t.Achieved
		if t.Achieved == t.Total {
			perfect++
		}
		rows = append(rows, []any{name, t.AppID, t.Name, t.IconURL, t.Achieved, t.Total, t.PlaytimeMinutes, t.LastUnlocked})
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO steam_achievement_accounts (account, steam_id, avatar_url, steam_level, achievements, perfect_games, synced_at)
		VALUES ($1, $2, NULLIF($3, ''), $4, $5, $6, now())
		ON CONFLICT (account) DO UPDATE SET steam_id = EXCLUDED.steam_id, avatar_url = EXCLUDED.avatar_url,
			steam_level = EXCLUDED.steam_level, achievements = EXCLUDED.achievements,
			perfect_games = EXCLUDED.perfect_games, synced_at = now()`,
		name, steamID, f.player.AvatarFull, f.level, unlocked, perfect)
	if err != nil {
		return err
	}
	// some o que não veio neste sync, exceto os jogos pulados por erro (ficam como estavam)
	keep := make([]int, 0, len(f.skipped))
	for _, g := range f.skipped {
		keep = append(keep, g.AppID)
	}
	if _, err := tx.Exec(ctx, "DELETE FROM steam_achievement_titles WHERE account = $1 AND NOT (app_id = ANY($2))", name, keep); err != nil {
		return err
	}
	_, err = tx.CopyFrom(ctx, pgx.Identifier{"steam_achievement_titles"},
		[]string{"account", "app_id", "name", "icon_url", "achieved", "total", "playtime_minutes", "last_unlocked"},
		pgx.CopyFromRows(rows))
	if err != nil {
		return err
	}
	// totais pela tabela, contando os jogos pulados que ficaram do sync anterior
	_, err = tx.Exec(ctx, `
		UPDATE steam_achievement_accounts a SET
			achievements = (SELECT coalesce(sum(achieved), 0) FROM steam_achievement_titles t WHERE t.account = a.account),
			perfect_games = (SELECT count(*) FROM steam_achievement_titles t WHERE t.account = a.account AND t.total > 0 AND t.achieved = t.total)
		WHERE a.account = $1`, name)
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
