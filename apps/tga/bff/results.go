package main

import (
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

	writeJSON(w, 200, map[string]any{
		"bolao":      map[string]int{"decided": decided, "total": totalCats, "maxPoints": maxPoints},
		"bingo":      map[string]int{"events": events, "happened": happened, "cardItems": itemsPerCard},
		"entries":    entries,
		"bingoCards": bingoCards,
	})
}
