package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5"
)

// Importação genérica de biblioteca (usada pela extensão do Chrome para PSN e
// Nintendo, e pela Steam). Jogos novos entram com a conta, o console, a
// modalidade e a capa informados; jogos que já existem (mesmo título
// normalizado na mesma loja) só ganham a conta e o console na lista e a capa
// se não tiverem. Terminado/abandonado/horas/observação nunca são tocados.

type libraryGame struct {
	Title     string   `json:"title"`
	Platforms []string `json:"platforms"`
	Modality  string   `json:"modality"`
	CoverURL  string   `json:"cover_url"`
	// ids na loja (psn:CUSA…, psnp:UP…, ms:9N…, steam:570): somam aos da cópia
	ExternalIDs []string `json:"external_ids"`
}

type libraryResult struct {
	Account string   `json:"account"`
	Store   string   `json:"store"`
	Games   int      `json:"games"`
	Created []string `json:"created"`
	Updated int      `json:"updated"`
	Manual  []string `json:"manual"` // já cadastrados à mão: o sync não mexeu
}

// libraryIndex casa títulos da loja com os já cadastrados, ignorando caixa,
// acento, ™ e pontuação.
type libraryIndex map[string]Game

// As cópias do Game Pass (assinatura) e as outras (compradas, grátis, demo)
// são índices separados: um jogo comprado que também está no Game Pass tem
// duas cópias, uma "Licença" e uma "Game Pass", e um sync não mexe na do outro.
func loadLibraryIndex(ctx context.Context, q querier, store string, gamePass bool) (libraryIndex, error) {
	rows, err := q.Query(ctx, `SELECT * FROM games_view WHERE store = $1 AND (modality = $2) = $3`, store, gamePassModality, gamePass)
	if err != nil {
		return nil, err
	}
	games, err := pgx.CollectRows(rows, pgx.RowToStructByName[Game])
	if err != nil {
		return nil, err
	}
	idx := libraryIndex{}
	for _, g := range games {
		idx[normTitle(g.Title)] = g
	}
	return idx, nil
}

// resultado de upsertLibraryGame
type libraryOutcome int

const (
	libraryUpdated libraryOutcome = iota
	libraryCreated
	libraryManual // já existe cadastrado à mão: o sync não mexe
)

func upsertLibraryGame(ctx context.Context, tx pgx.Tx, idx libraryIndex, store, account string, g libraryGame) (libraryOutcome, error) {
	title := strings.TrimSpace(strings.Join(strings.Fields(g.Title), " "))
	if title == "" {
		return libraryUpdated, errors.New("título vazio")
	}
	platforms := cleanList(g.Platforms)
	fields := map[string]any{"store": store, "auto_sync": true}

	if existing, ok := idx[normTitle(title)]; ok {
		if !existing.AutoSync {
			return libraryManual, nil
		}
		fields["title"] = existing.Title       // mantém a grafia já cadastrada
		fields["modality"] = existing.Modality // faz parte da chave (assinatura ou não)
		fields["accounts"] = cleanList(append(existing.Accounts, account))
		fields["platforms"] = cleanList(append(existing.Platforms, platforms...))
		fields["external_ids"] = cleanList(append(append([]string{}, existing.ExternalIDs...), g.ExternalIDs...))
		if existing.CoverURL == nil && g.CoverURL != "" {
			fields["cover_url"] = g.CoverURL
		}
	} else {
		fields["title"] = title
		fields["type"] = "Digital"
		fields["modality"] = cmp(g.Modality, "Licença")
		fields["platforms"] = platforms
		fields["accounts"] = []string{account}
		fields["external_ids"] = cleanList(g.ExternalIDs)
		if g.CoverURL != "" {
			fields["cover_url"] = g.CoverURL
		}
	}
	raw, _ := json.Marshal(fields)
	saved, created, err := upsert[Game](ctx, tx, raw)
	if err != nil {
		return libraryUpdated, err
	}
	idx[normTitle(saved.Title)] = saved // a mesma biblioteca pode repetir o jogo (PS4 e PS5)
	if created {
		return libraryCreated, nil
	}
	return libraryUpdated, nil
}

func cmp(v, def string) string {
	if strings.TrimSpace(v) == "" {
		return def
	}
	return v
}

// POST /api/import/library
//
//	{"store": "PlayStation Store", "account": "leonardoalemax",
//	 "account_platform": "PSN", "avatar_url": "...",
//	 "games": [{"title": "...", "platforms": ["PS5"], "modality": "Demo", "cover_url": "..."}]}
func (s *server) importLibrary(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Store           string        `json:"store"`
		Account         string        `json:"account"`
		AccountPlatform string        `json:"account_platform"`
		AvatarURL       string        `json:"avatar_url"`
		Games           []libraryGame `json:"games"`
	}
	if !decode(w, r, &body) {
		return
	}
	body.Store, body.Account = strings.TrimSpace(body.Store), strings.TrimSpace(body.Account)
	if body.Store == "" || body.Account == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "store e account são obrigatórios"})
		return
	}
	res, err := s.importLibraryTx(r.Context(), body.Store, body.Account, body.AccountPlatform, body.AvatarURL, body.Games)
	ttbStarted := false
	if err == nil && len(res.Created) > 0 && igdbConfigured() {
		ttbStarted = s.startTTBSync(false)
	}
	reply(w, map[string]any{"result": res, "ttb_sync_started": ttbStarted}, err)
}

func (s *server) importLibraryTx(ctx context.Context, store, account, accountPlatform, avatar string, games []libraryGame) (libraryResult, error) {
	res := libraryResult{Account: account, Store: store, Games: len(games), Created: []string{}, Manual: []string{}}
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		acc := map[string]any{"name": account}
		if accountPlatform != "" {
			acc["platform"] = accountPlatform
		}
		if avatar != "" {
			acc["avatar_url"] = avatar
		}
		raw, _ := json.Marshal(acc)
		if _, _, err := upsert[Account](ctx, tx, raw); err != nil {
			return fmt.Errorf("conta %s: %w", account, err)
		}
		idx, err := loadLibraryIndex(ctx, tx, store, false)
		if err != nil {
			return err
		}
		for _, g := range games {
			out, err := upsertLibraryGame(ctx, tx, idx, store, account, g)
			if err != nil {
				return fmt.Errorf("%s: %w", g.Title, err)
			}
			switch out {
			case libraryCreated:
				res.Created = append(res.Created, strings.TrimSpace(g.Title))
			case libraryManual:
				res.Manual = append(res.Manual, strings.TrimSpace(g.Title))
			default:
				res.Updated++
			}
		}
		return nil
	})
	return res, err
}

type pruneResult struct {
	Account  string   `json:"account"`
	Store    string   `json:"store"`
	Unlinked []string `json:"unlinked"`  // perderam a conta, mas continuam (outra conta ou dados seus)
	Deleted  []string `json:"deleted"`   // sem conta nenhuma e sem dados seus: apagados
	NotFound []string `json:"not_found"` // não estavam nessa loja com essa conta
	Manual   []string `json:"manual"`    // cadastrados à mão: o sync não remove
}

// keepsUserData diz se o jogo tem algo que você marcou à mão (não some sozinho).
func keepsUserData(g Game) bool {
	return g.Finished || g.Abandoned || g.Backlog || g.Installed || strings.TrimSpace(g.Notes) != ""
}

// POST /api/import/library/remove
//
//	{"store": "Xbox Store", "account": "LeuAlemax87", "titles": ["..."]}
//
// Tira a conta dos jogos dessa loja (título normalizado). Jogo que fica sem
// conta e não tem nada marcado por você (terminado, abandonado, backlog,
// instalado, observação) é apagado; os outros só perdem a conta.
func (s *server) removeLibraryGames(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Store   string   `json:"store"`
		Account string   `json:"account"`
		Titles  []string `json:"titles"`
	}
	if !decode(w, r, &body) {
		return
	}
	body.Store, body.Account = strings.TrimSpace(body.Store), strings.TrimSpace(body.Account)
	if body.Store == "" || body.Account == "" {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": "store e account são obrigatórios"})
		return
	}
	res := pruneResult{Account: body.Account, Store: body.Store, Unlinked: []string{}, Deleted: []string{}, NotFound: []string{}, Manual: []string{}}
	ctx := r.Context()
	err := pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		idx, err := loadLibraryIndex(ctx, tx, body.Store, false)
		if err != nil {
			return err
		}
		return pruneLibrary(ctx, tx, idx, body.Account, body.Titles, &res)
	})
	reply(w, res, err)
}

// pruneLibrary tira a conta dos jogos (por título normalizado no índice da
// loja); o que fica sem conta e sem dados seus é apagado.
func pruneLibrary(ctx context.Context, tx pgx.Tx, idx libraryIndex, account string, titles []string, res *pruneResult) error {
	for _, t := range titles {
		g, ok := idx[normTitle(t)]
		if !ok || !contains(g.Accounts, account) {
			res.NotFound = append(res.NotFound, t)
			continue
		}
		if !g.AutoSync {
			res.Manual = append(res.Manual, g.Title)
			continue
		}
		rest := []string{}
		for _, a := range g.Accounts {
			if a != account {
				rest = append(rest, a)
			}
		}
		if len(rest) == 0 && !keepsUserData(g) {
			if _, err := tx.Exec(ctx, `DELETE FROM games WHERE id = $1`, g.ID); err != nil {
				return fmt.Errorf("%s: %w", g.Title, err)
			}
			res.Deleted = append(res.Deleted, g.Title)
			delete(idx, normTitle(t))
			continue
		}
		if _, err := tx.Exec(ctx, `UPDATE games SET accounts = $2, updated_at = now() WHERE id = $1`, g.ID, rest); err != nil {
			return fmt.Errorf("%s: %w", g.Title, err)
		}
		g.Accounts = rest
		idx[normTitle(t)] = g
		res.Unlinked = append(res.Unlinked, g.Title)
	}
	return nil
}

func contains(list []string, v string) bool {
	for _, x := range list {
		if x == v {
			return true
		}
	}
	return false
}
