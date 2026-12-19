package main

import (
	"context"
	"net/http"
	"strings"
	"sync"
	"time"
)

// syncJob roda um sync de troféus/conquistas em segundo plano: o POST só
// dispara (202) e o front acompanha pelo GET do mesmo caminho. Os dados vão
// sendo gravados em lotes, então o que já foi lido aparece na página mesmo
// antes do fim (e fica gravado se o sync cair no meio).
type syncJob struct {
	mu sync.Mutex
	st syncProgress
}

type syncProgress struct {
	Running       bool                `json:"running"`
	StartedAt     *time.Time          `json:"started_at"`
	FinishedAt    *time.Time          `json:"finished_at"`
	Account       string              `json:"account"` // conta sendo lida agora
	AccountsDone  int                 `json:"accounts_done"`
	AccountsTotal int                 `json:"accounts_total"`
	GamesDone     int                 `json:"games_done"`  // da conta atual
	GamesTotal    int                 `json:"games_total"` // da conta atual (0 = ainda não sabe)
	Saved         int                 `json:"saved"`       // jogos gravados no sync todo
	Results       []syncAccountResult `json:"accounts"`
	Errors        []string            `json:"errors"`
	Error         string              `json:"error,omitempty"` // nenhuma conta deu certo
}

type syncAccountResult struct {
	Account      string `json:"account"`
	Games        int    `json:"games"`
	Level        int    `json:"level"`
	Achievements int    `json:"achievements,omitempty"`
}

// tempo máximo de um sync inteiro
const syncJobTimeout = 30 * time.Minute

func (j *syncJob) snapshot() syncProgress {
	j.mu.Lock()
	defer j.mu.Unlock()
	s := j.st
	s.Results = append([]syncAccountResult{}, s.Results...)
	s.Errors = append([]string{}, s.Errors...)
	return s
}

func (j *syncJob) update(fn func(*syncProgress)) {
	j.mu.Lock()
	defer j.mu.Unlock()
	fn(&j.st)
}

// start dispara run em segundo plano se não houver outro rodando.
func (j *syncJob) start(run func(ctx context.Context) error) bool {
	started := false
	now := time.Now()
	j.update(func(st *syncProgress) {
		if st.Running {
			return
		}
		*st = syncProgress{Running: true, StartedAt: &now, Results: []syncAccountResult{}, Errors: []string{}}
		started = true
	})
	if !started {
		return false
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), syncJobTimeout)
		defer cancel()
		err := run(ctx)
		end := time.Now()
		j.update(func(st *syncProgress) {
			st.Running = false
			st.FinishedAt = &end
			st.Account = ""
			if err != nil {
				st.Errors = append(st.Errors, err.Error())
			}
			if len(st.Results) == 0 && len(st.Errors) > 0 {
				st.Error = strings.Join(st.Errors, " · ")
			}
		})
	}()
	return true
}

// accountDone registra o fim de uma conta (com resultado ou erro).
func (j *syncJob) accountDone(res *syncAccountResult, err error, who string) {
	j.update(func(st *syncProgress) {
		st.AccountsDone++
		if err != nil {
			st.Errors = append(st.Errors, who+": "+err.Error())
		} else if res != nil {
			st.Results = append(st.Results, *res)
		}
	})
}

// serveStart: POST que dispara o job (202 com o status; 409 se já roda).
func serveStart(w http.ResponseWriter, j *syncJob, run func(ctx context.Context) error) {
	if !j.start(run) {
		writeJSON(w, http.StatusConflict, map[string]any{"error": "o sync já está rodando", "status": j.snapshot()})
		return
	}
	writeJSON(w, http.StatusAccepted, j.snapshot())
}
