package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Conquistas do Xbox. Não há API simples (a oficial pede um app no Azure e
// OAuth), então a extensão do Chrome lê em xbox.com, com a sessão que você já
// tem aberta no navegador, e manda aqui em lotes:
//
//	POST /api/import/xbox-achievements
//	{account, xuid, avatar_url, gamerscore, started_at, final, titles: [...]}
//
// Todos os lotes de um mesmo sync levam o mesmo started_at; o lote com
// final=true apaga os jogos da conta que não vieram nesse sync e recalcula os
// totais. Os jogos da conta vão por POST /api/import/library (loja "Microsoft
// Store") e o Game Pass por POST /api/subscriptions/upsert.

// loja dos jogos do Xbox (comprados e Game Pass, console e PC)
const xboxStore = "Xbox Store"

type xboxTitleIn struct {
	TitleID         string     `json:"title_id"`
	Name            string     `json:"name"`
	IconURL         string     `json:"icon_url"`
	Platforms       []string   `json:"platforms"`
	Achieved        int        `json:"achieved"`
	Total           int        `json:"total"`
	Gamerscore      int        `json:"gamerscore"`
	GamerscoreTotal int        `json:"gamerscore_total"`
	Progress        int        `json:"progress"`
	LastPlayed      *time.Time `json:"last_played"`
	Rank            *int       `json:"rank"`       // posição na lista do Xbox (0 = jogado mais recentemente)
	ProductID       string     `json:"product_id"` // produto na Microsoft Store (liga ao IGDB)
}

type xboxImport struct {
	Account    string        `json:"account"`
	XUID       string        `json:"xuid"`
	AvatarURL  string        `json:"avatar_url"`
	Gamerscore *int          `json:"gamerscore"` // só no lote que traz o perfil
	StartedAt  *time.Time    `json:"started_at"`
	Final      bool          `json:"final"`
	Titles     []xboxTitleIn `json:"titles"`
}

type xboxTitle struct {
	Account         string     `json:"account" db:"account"`
	TitleID         string     `json:"title_id" db:"title_id"`
	Name            string     `json:"name" db:"name"`
	IconURL         *string    `json:"icon_url" db:"icon_url"`
	Platforms       []string   `json:"platforms" db:"platforms"`
	Achieved        int        `json:"achieved" db:"achieved"`
	Total           int        `json:"total" db:"total"`
	Gamerscore      int        `json:"gamerscore" db:"gamerscore"`
	GamerscoreTotal int        `json:"gamerscore_total" db:"gamerscore_total"`
	Progress        int        `json:"progress" db:"progress"`
	LastPlayed      *time.Time `json:"last_played" db:"last_played"`
	RecentRank      *int       `json:"recent_rank" db:"recent_rank"`
	SyncedAt        time.Time  `json:"-" db:"synced_at"`
	// title_ref: jogo único (titles) ligado; ver titles.go
	TitleRef       *int64     `json:"title_ref" db:"title_ref"`
	TitleCheckedAt *time.Time `json:"-" db:"title_checked_at"`
	TitleManual    bool       `json:"title_manual" db:"title_manual"`
	ProductID      string     `json:"product_id" db:"product_id"`
}

type xboxAccount struct {
	Account      string    `json:"account" db:"account"`
	XUID         string    `json:"xuid" db:"xuid"`
	AvatarURL    *string   `json:"avatar_url" db:"avatar_url"`
	Gamerscore   int       `json:"gamerscore" db:"gamerscore"`
	Achievements int       `json:"achievements" db:"achievements"`
	PerfectGames int       `json:"perfect_games" db:"perfect_games"`
	Games        int       `json:"games" db:"games"`
	SyncedAt     time.Time `json:"synced_at" db:"synced_at"`
}

// importXboxAchievements: POST /api/import/xbox-achievements (um lote).
func (s *server) importXboxAchievements(w http.ResponseWriter, r *http.Request) {
	var in xboxImport
	if !decode(w, r, &in) {
		return
	}
	in.Account = strings.TrimSpace(in.Account)
	if in.Account == "" || in.StartedAt == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "account e started_at são obrigatórios"})
		return
	}
	var removed int64
	err := pgx.BeginFunc(r.Context(), s.db, func(tx pgx.Tx) error {
		var err error
		removed, err = saveXboxBatch(r.Context(), tx, in)
		return err
	})
	if err == nil && in.Final {
		s.linkTrophiesAsync()
	}
	reply(w, map[string]any{"account": in.Account, "saved": len(in.Titles), "final": in.Final, "removed": removed}, err)
}

func saveXboxBatch(ctx context.Context, tx pgx.Tx, in xboxImport) (int64, error) {
	acc := map[string]any{"name": in.Account, "platform": "Xbox"}
	if in.AvatarURL != "" {
		acc["avatar_url"] = in.AvatarURL
	}
	raw, _ := json.Marshal(acc)
	if _, _, err := upsert[Account](ctx, tx, raw); err != nil {
		return 0, fmt.Errorf("conta %s: %w", in.Account, err)
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO xbox_achievement_accounts (account, xuid, avatar_url, gamerscore, synced_at)
		VALUES ($1, $2, NULLIF($3, ''), COALESCE($4, 0), now())
		ON CONFLICT (account) DO UPDATE SET
			xuid = COALESCE(NULLIF(EXCLUDED.xuid, ''), xbox_achievement_accounts.xuid),
			avatar_url = COALESCE(EXCLUDED.avatar_url, xbox_achievement_accounts.avatar_url),
			gamerscore = COALESCE($4, xbox_achievement_accounts.gamerscore), synced_at = now()`,
		in.Account, in.XUID, in.AvatarURL, in.Gamerscore)
	if err != nil {
		return 0, err
	}
	b := &pgx.Batch{}
	for _, t := range in.Titles {
		name := strings.TrimSpace(t.Name)
		if t.TitleID == "" || name == "" {
			return 0, validationError{fmt.Errorf("jogo sem title_id ou nome: %+v", t)}
		}
		var icon *string
		if t.IconURL != "" {
			icon = &t.IconURL
		}
		progress := t.Progress
		if progress == 0 && t.Total > 0 {
			progress = t.Achieved * 100 / t.Total
		}
		b.Queue(`
			INSERT INTO xbox_achievement_titles (account, title_id, name, icon_url, platforms, achieved, total,
				gamerscore, gamerscore_total, progress, last_played, recent_rank, synced_at, product_id)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
			ON CONFLICT (account, title_id) DO UPDATE SET name = EXCLUDED.name, icon_url = EXCLUDED.icon_url,
				platforms = EXCLUDED.platforms, achieved = EXCLUDED.achieved, total = EXCLUDED.total,
				gamerscore = EXCLUDED.gamerscore, gamerscore_total = EXCLUDED.gamerscore_total,
				progress = EXCLUDED.progress, last_played = EXCLUDED.last_played, recent_rank = EXCLUDED.recent_rank, synced_at = EXCLUDED.synced_at,
				product_id = CASE WHEN EXCLUDED.product_id <> '' THEN EXCLUDED.product_id ELSE xbox_achievement_titles.product_id END`,
			in.Account, t.TitleID, name, icon, cleanList(t.Platforms), t.Achieved, t.Total,
			t.Gamerscore, t.GamerscoreTotal, progress, t.LastPlayed, t.Rank, *in.StartedAt, strings.TrimSpace(t.ProductID))
	}
	if err := tx.SendBatch(ctx, b).Close(); err != nil {
		return 0, err
	}
	var removed int64
	if in.Final {
		tag, err := tx.Exec(ctx, "DELETE FROM xbox_achievement_titles WHERE account = $1 AND synced_at < $2", in.Account, *in.StartedAt)
		if err != nil {
			return 0, err
		}
		removed = tag.RowsAffected()
	}
	_, err = tx.Exec(ctx, `
		UPDATE xbox_achievement_accounts a SET
			achievements = (SELECT coalesce(sum(achieved), 0) FROM xbox_achievement_titles t WHERE t.account = a.account),
			perfect_games = (SELECT count(*) FROM xbox_achievement_titles t WHERE t.account = a.account AND t.total > 0 AND t.achieved = t.total)
		WHERE a.account = $1`, in.Account)
	return removed, err
}

// xboxAchievements: GET /api/xbox-achievements[?account=nome].
func (s *server) xboxAchievements(w http.ResponseWriter, r *http.Request) {
	rows, err := s.db.Query(r.Context(), `
		SELECT a.*, (SELECT count(*) FROM xbox_achievement_titles t WHERE t.account = a.account)::int AS games
		FROM xbox_achievement_accounts a ORDER BY a.gamerscore DESC, a.account`)
	if err != nil {
		reply(w, nil, err)
		return
	}
	accounts, err := pgx.CollectRows(rows, pgx.RowToStructByName[xboxAccount])
	if err != nil {
		reply(w, nil, err)
		return
	}
	rows, err = s.db.Query(r.Context(), `
		SELECT * FROM xbox_achievement_titles
		WHERE $1 = '' OR account = $1
		ORDER BY last_played DESC NULLS LAST, recent_rank NULLS LAST, name`, r.URL.Query().Get("account"))
	if err != nil {
		reply(w, nil, err)
		return
	}
	titles, err := pgx.CollectRows(rows, pgx.RowToStructByName[xboxTitle])
	reply(w, map[string]any{"accounts": accounts, "titles": titles}, err)
}
