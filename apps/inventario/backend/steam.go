package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

// Importação da biblioteca da Steam pela Web API oficial.
//
//	STEAM_API_KEY  chave de https://steamcommunity.com/dev/apikey
//	STEAM_IDS      SteamID64 das contas, separados por vírgula
//
// Cada conta vira um registro em accounts (plataforma "Steam", com avatar) e
// cada jogo vira um upsert em games com store "Steam" e console "PC". Campos
// que você edita à mão (terminado, abandonado, escondido, horas, notas...) não
// são tocados; a lista de contas do jogo é somada, não substituída.

const (
	steamStore    = "Steam"
	steamPlatform = "PC"
)

type steamClient struct {
	key  string
	base string // sobrescrevível em teste (STEAM_API_BASE)
	http *http.Client
}

func newSteamClient() *steamClient {
	base := os.Getenv("STEAM_API_BASE")
	if base == "" {
		base = "https://api.steampowered.com"
	}
	return &steamClient{key: os.Getenv("STEAM_API_KEY"), base: strings.TrimRight(base, "/"), http: &http.Client{Timeout: 30 * time.Second}}
}

func steamIDs() []string {
	var ids []string
	for _, id := range strings.Split(os.Getenv("STEAM_IDS"), ",") {
		if id = strings.TrimSpace(id); id != "" {
			ids = append(ids, id)
		}
	}
	return ids
}

func (c *steamClient) get(ctx context.Context, path string, params url.Values, out any) error {
	params.Set("key", c.key)
	params.Set("format", "json")
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.base+path+"?"+params.Encode(), nil)
	if err != nil {
		return err
	}
	res, err := c.http.Do(req)
	if err != nil {
		return fmt.Errorf("steam: %w", err)
	}
	defer res.Body.Close()
	switch {
	case res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden:
		return errors.New("steam recusou a STEAM_API_KEY (inválida ou revogada)")
	case res.StatusCode != http.StatusOK:
		return fmt.Errorf("steam respondeu HTTP %d em %s", res.StatusCode, path)
	}
	return json.NewDecoder(res.Body).Decode(out)
}

type steamPlayer struct {
	SteamID    string `json:"steamid"`
	Name       string `json:"personaname"`
	AvatarFull string `json:"avatarfull"`
}

func (c *steamClient) player(ctx context.Context, id string) (steamPlayer, error) {
	var body struct {
		Response struct {
			Players []steamPlayer `json:"players"`
		} `json:"response"`
	}
	if err := c.get(ctx, "/ISteamUser/GetPlayerSummaries/v2/", url.Values{"steamids": {id}}, &body); err != nil {
		return steamPlayer{}, err
	}
	if len(body.Response.Players) == 0 {
		return steamPlayer{}, fmt.Errorf("SteamID %s não encontrado", id)
	}
	return body.Response.Players[0], nil
}

type steamGame struct {
	AppID           int    `json:"appid"`
	Name            string `json:"name"`
	PlaytimeMinutes int    `json:"playtime_forever"`
}

func (c *steamClient) ownedGames(ctx context.Context, id string) ([]steamGame, error) {
	var body struct {
		Response struct {
			GameCount *int        `json:"game_count"`
			Games     []steamGame `json:"games"`
		} `json:"response"`
	}
	params := url.Values{"steamid": {id}, "include_appinfo": {"1"}}
	if err := c.get(ctx, "/IPlayerService/GetOwnedGames/v1/", params, &body); err != nil {
		return nil, err
	}
	// Perfil com "Detalhes de jogos" privado devolve response vazio, sem game_count.
	if body.Response.GameCount == nil {
		return nil, fmt.Errorf("a Steam não devolveu a biblioteca de %s: deixe “Detalhes de jogos” públicos na privacidade do perfil", id)
	}
	return body.Response.Games, nil
}

type steamAccountResult struct {
	SteamID string `json:"steam_id"`
	Account string `json:"account"`
	Games   int    `json:"games"`
	Created int    `json:"created"`
	Updated int    `json:"updated"`
}

// importSteam: POST /api/import/steam. Corpo opcional {"steam_ids": ["..."]};
// sem corpo usa STEAM_IDS. Tudo numa transação.
func (s *server) importSteam(w http.ResponseWriter, r *http.Request) {
	c := newSteamClient()
	if c.key == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "STEAM_API_KEY não configurada (INVENTARIO_STEAM_API_KEY no .env do homelab)"})
		return
	}
	var body struct {
		SteamIDs []string `json:"steam_ids"`
	}
	if r.ContentLength > 0 && !decode(w, r, &body) {
		return
	}
	ids := cleanList(body.SteamIDs)
	if len(ids) == 0 {
		ids = steamIDs()
	}
	if len(ids) == 0 {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "nenhum SteamID: configure STEAM_IDS (INVENTARIO_STEAM_IDS) ou envie {\"steam_ids\": [...]}"})
		return
	}

	// Busca tudo na Steam antes de abrir a transação.
	type fetched struct {
		player steamPlayer
		games  []steamGame
	}
	var all []fetched
	for _, id := range ids {
		if _, err := strconv.ParseUint(id, 10, 64); err != nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": fmt.Sprintf("SteamID inválido %q: use o SteamID64 (17 dígitos)", id)})
			return
		}
		p, err := c.player(r.Context(), id)
		if err == nil {
			var games []steamGame
			games, err = c.ownedGames(r.Context(), id)
			all = append(all, fetched{p, games})
		}
		if err != nil {
			writeJSON(w, http.StatusBadGateway, map[string]string{"error": err.Error()})
			return
		}
	}

	var results []steamAccountResult
	err := pgx.BeginFunc(r.Context(), s.db, func(tx pgx.Tx) error {
		for _, f := range all {
			res := steamAccountResult{SteamID: f.player.SteamID, Account: f.player.Name, Games: len(f.games)}
			acc, _ := json.Marshal(map[string]any{"name": f.player.Name, "platform": "Steam", "avatar_url": f.player.AvatarFull})
			if _, _, err := upsert[Account](r.Context(), tx, acc); err != nil {
				return fmt.Errorf("conta %s: %w", f.player.Name, err)
			}
			for _, g := range f.games {
				created, err := upsertSteamGame(r.Context(), tx, f.player.Name, g)
				if err != nil {
					return fmt.Errorf("%s: %w", g.Name, err)
				}
				if created {
					res.Created++
				} else {
					res.Updated++
				}
			}
			results = append(results, res)
		}
		return nil
	})
	ttbStarted := false
	if err == nil && igdbConfigured() {
		ttbStarted = s.startTTBSync(false)
	}
	reply(w, map[string]any{"accounts": results, "ttb_sync_started": ttbStarted}, err)
}

func upsertSteamGame(ctx context.Context, tx pgx.Tx, account string, g steamGame) (bool, error) {
	title := strings.TrimSpace(g.Name)
	if title == "" {
		title = fmt.Sprintf("Steam app %d", g.AppID)
	}
	fields := map[string]any{"title": title, "store": steamStore}

	existing, err := getByKey[Game](ctx, tx, &Game{Title: title, Store: steamStore})
	switch {
	case errors.Is(err, errNotFound):
		fields["type"] = "Digital"
		fields["modality"] = "Licença"
		fields["platforms"] = []string{steamPlatform}
		fields["accounts"] = []string{account}
		fields["cover_url"] = fmt.Sprintf("https://cdn.akamai.steamstatic.com/steam/apps/%d/header.jpg", g.AppID)
	case err != nil:
		return false, err
	default:
		// soma a conta e o console sem perder o que já estava lá
		fields["accounts"] = cleanList(append(existing.Accounts, account))
		fields["platforms"] = cleanList(append(existing.Platforms, steamPlatform))
		if existing.CoverURL == nil {
			fields["cover_url"] = fmt.Sprintf("https://cdn.akamai.steamstatic.com/steam/apps/%d/header.jpg", g.AppID)
		}
	}
	raw, _ := json.Marshal(fields)
	_, created, err := upsert[Game](ctx, tx, raw)
	return created, err
}
