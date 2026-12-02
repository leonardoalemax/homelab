package main

import (
	"context"
	"log"
	"net/http"
	"sort"
	"time"
)

// resultCard é uma cartela ativa que fechou pelo menos um bingo. Só estas ficam visíveis para todos.
type resultCard struct {
	Code     string    `json:"code"`
	Username string    `json:"username"`
	Bingos   int       `json:"bingos"` // linhas + colunas fechadas
	Full     bool      `json:"full"`   // cartela cheia
	Marked   int       `json:"marked"`
	Lines    []string  `json:"lines"`
	Items    []itemDTO `json:"items"`
	At       time.Time `json:"at"` // quando a cartela fez o primeiro bingo
}

// Votos por categoria (❤️ coração ou 🏆 troféu "vai ganhar"): quantos participantes escolheram cada indicado (só contagens, sem nomes de quem votou).
type heartNominee struct {
	Name   string `json:"name"`
	Votes  int    `json:"votes"`
	Leader bool   `json:"leader"` // está na frente (empates dividem a liderança)
	Winner bool   `json:"winner"` // venceu de verdade na premiação
}

type heartCategory struct {
	Name     string         `json:"name"`
	Votes    int            `json:"votes"` // participantes que votaram no coração nesta categoria
	Decided  bool           `json:"decided"`
	Nominees []heartNominee `json:"nominees"`
}

// heartResults conta o ❤️ de cada indicado entre os jogadores (admin não entra, como no ranking).
func (a *App) heartResults(ctx context.Context) ([]heartCategory, error) {
	return a.voteResults(ctx, "heart_nominee_id")
}

// trophyResults conta o 🏆 ("vai ganhar") de cada indicado, com as mesmas regras do coração.
func (a *App) trophyResults(ctx context.Context) ([]heartCategory, error) {
	return a.voteResults(ctx, "predict_nominee_id")
}

// voteResults: col é sempre uma constante interna (heart_nominee_id ou predict_nominee_id).
func (a *App) voteResults(ctx context.Context, col string) ([]heartCategory, error) {
	rows, err := a.db.Query(ctx, `
		SELECT c.id, c.name, c.winner_nominee_id, n.id, n.name,
		       count(p.user_id) FILTER (WHERE u.role = 'user' AND u.username IS NOT NULL AND u.bolao_paid_at IS NOT NULL)::int AS votes
		FROM categories c
		JOIN nominees n ON n.category_id = c.id
		LEFT JOIN picks p ON p.`+col+` = n.id
		LEFT JOIN users u ON u.id = p.user_id
		GROUP BY c.id, c.name, c.position, c.winner_nominee_id, n.id, n.name
		ORDER BY c.position, c.id, votes DESC, lower(n.name)`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := []heartCategory{}
	lastCat := -1
	for rows.Next() {
		var catID, nomID, votes int
		var catName, nomName string
		var winner *int
		if err := rows.Scan(&catID, &catName, &winner, &nomID, &nomName, &votes); err != nil {
			return nil, err
		}
		if catID != lastCat {
			out = append(out, heartCategory{Name: catName, Decided: winner != nil, Nominees: []heartNominee{}})
			lastCat = catID
		}
		c := &out[len(out)-1]
		c.Votes += votes
		c.Nominees = append(c.Nominees, heartNominee{Name: nomName, Votes: votes, Winner: winner != nil && *winner == nomID})
	}
	for i := range out {
		top := 0
		for _, n := range out[i].Nominees {
			if n.Votes > top {
				top = n.Votes
			}
		}
		for j := range out[i].Nominees {
			out[i].Nominees[j].Leader = top > 0 && out[i].Nominees[j].Votes == top
		}
	}
	return out, rows.Err()
}

type resultEntry struct {
	Username    string `json:"username"`
	BolaoPoints int    `json:"bolaoPoints"`
	Position    int    `json:"bolaoPosition"`
	HeartHits   int    `json:"heartHits"`
	PredictHits int    `json:"predictHits"`
	Picks       int    `json:"picks"`
}

// GET /api/results — público: classificação do bolão e as cartelas do bingo que fecharam bingo
// (sem pontuação nem desempate no bingo: a lista vem na ordem em que os bingos aconteceram).
func (a *App) handleResults(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	rank, err := a.rankingEntries(ctx)
	if err != nil {
		log.Printf("resultados: ranking: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}
	entries := make([]resultEntry, 0, len(rank))
	players := map[string]bool{}
	for _, e := range rank {
		players[e.Username] = true
		entries = append(entries, resultEntry{
			Username: e.Username, BolaoPoints: e.Points, Position: e.Position,
			HeartHits: e.HeartHits, PredictHits: e.PredictHits, Picks: e.Picks,
		})
	}

	// bingo: só cartelas ativas (as pendentes ainda não valem) que fecharam alguma linha/coluna
	cards, err := a.loadCards(ctx, `WHERE c.paid_at IS NOT NULL`, nil, true)
	if err != nil {
		log.Printf("resultados: cartelas: %v", err)
		writeErr(w, 500, "erro interno")
		return
	}
	first := map[int]time.Time{} // card_id -> primeiro aviso de bingo
	if rows, err := a.db.Query(ctx, `SELECT card_id, min(created_at) FROM bingo_alerts GROUP BY card_id`); err == nil {
		for rows.Next() {
			var id int
			var at time.Time
			if rows.Scan(&id, &at) == nil {
				first[id] = at
			}
		}
		rows.Close()
	}
	bingoCards := []resultCard{}
	for _, c := range cards {
		if !players[c.Username] {
			continue // admin e contas sem username ficam fora, como no ranking do bolão
		}
		rc := resultCard{Code: c.Code, Username: c.Username, Marked: c.Marked, Lines: c.Lines, Items: c.Items}
		for _, l := range c.Lines {
			if l == "full" {
				rc.Full = true
			} else {
				rc.Bingos++
			}
		}
		if rc.Bingos == 0 && !rc.Full {
			continue
		}
		if at, ok := first[c.ID]; ok {
			rc.At = at
		} else if c.PaidAt != nil {
			rc.At = *c.PaidAt
		} else {
			rc.At = c.CreatedAt
		}
		bingoCards = append(bingoCards, rc)
	}
	sort.SliceStable(bingoCards, func(x, y int) bool {
		if !bingoCards[x].At.Equal(bingoCards[y].At) {
			return bingoCards[x].At.Before(bingoCards[y].At)
		}
		return bingoCards[x].Code < bingoCards[y].Code
	})

	var decided, totalCats, maxPoints, events, happened int
	if err := a.db.QueryRow(ctx, `
		SELECT count(*) FILTER (WHERE winner_nominee_id IS NOT NULL)::int, count(*)::int,
		       (COALESCE(sum(weight), 0) * ($1::int + $2::int))::int
		FROM categories`, heartPoints, predictPoints).Scan(&decided, &totalCats, &maxPoints); err != nil {
		log.Printf("resultados: categorias: %v", err)
	}
	if err := a.db.QueryRow(ctx, `SELECT count(*)::int, count(*) FILTER (WHERE happened)::int FROM bingo_events`).Scan(&events, &happened); err != nil {
		log.Printf("resultados: eventos: %v", err)
	}

	hearts, err := a.heartResults(ctx)
	if err != nil {
		log.Printf("resultados: corações: %v", err)
		hearts = []heartCategory{}
	}

	trophies, err := a.trophyResults(ctx)
	if err != nil {
		log.Printf("resultados: troféus: %v", err)
		trophies = []heartCategory{}
	}

	writeJSON(w, 200, map[string]any{
		"hearts":     hearts,
		"trophies":   trophies,
		"bolao":      map[string]int{"decided": decided, "total": totalCats, "maxPoints": maxPoints},
		"bingo":      map[string]int{"events": events, "happened": happened, "cardItems": itemsPerCard},
		"entries":    entries,
		"bingoCards": bingoCards,
	})
}
