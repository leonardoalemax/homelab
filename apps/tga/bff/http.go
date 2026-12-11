package main

import (
	"context"
	"encoding/json"
	"errors"
	"net"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type App struct {
	db      *pgxpool.Pool
	cfg     Config
	limiter *limiter
}

type User struct {
	ID       int    `json:"id"`
	Username string `json:"username"`
	Role     string `json:"role"`
	// senha temporária definida pelo admin: precisa trocar antes de usar o site
	MustChangePassword bool `json:"mustChangePassword"`
}

func (a *App) routes() http.Handler {
	m := http.NewServeMux()

	m.HandleFunc("GET /api/health", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]string{"status": "ok"})
	})

	// público
	m.HandleFunc("POST /api/auth/register", a.handleRegister)
	m.HandleFunc("POST /api/auth/login", a.handleLogin)
	m.HandleFunc("POST /api/auth/logout", a.handleLogout)
	m.HandleFunc("GET /api/ranking", a.handleRanking)
	m.HandleFunc("GET /api/results", a.handleResults)
	m.HandleFunc("GET /api/bingo/events", a.handlePublicEvents)

	// usuário logado
	m.HandleFunc("GET /api/me", a.auth("", a.handleMe))
	m.HandleFunc("PUT /api/me/password", a.auth("", a.handleChangePassword))
	m.HandleFunc("PUT /api/me/username", a.auth("", a.handleChangeUsername))
	m.HandleFunc("GET /api/bolao", a.auth("", a.handleBolao))
	m.HandleFunc("PUT /api/bolao/picks/{id}", a.auth("", a.handlePutPick))
	m.HandleFunc("GET /api/bingo/cards", a.auth("", a.handleMyCards))
	m.HandleFunc("POST /api/bingo/cards", a.auth("", a.handleRequestCard))
	m.HandleFunc("DELETE /api/bingo/cards/{id}", a.auth("", a.handleCancelCard))

	// admin
	m.HandleFunc("GET /api/admin/users", a.auth("admin", a.handleAdminUsers))
	m.HandleFunc("PUT /api/admin/users/{id}", a.auth("admin", a.handleRenameUser))
	m.HandleFunc("POST /api/admin/users/{id}/reset-password", a.auth("admin", a.handleResetPassword))
	m.HandleFunc("PUT /api/admin/users/{id}/bolao-paid", a.auth("admin", a.handleSetBolaoPaid))
	m.HandleFunc("DELETE /api/admin/users/{id}", a.auth("admin", a.handleDeleteUser))
	m.HandleFunc("PUT /api/admin/bolao/lock", a.auth("admin", a.handleSetLock))
	m.HandleFunc("POST /api/admin/categories", a.auth("admin", a.handleAddCategory))
	m.HandleFunc("DELETE /api/admin/categories/{id}", a.auth("admin", a.handleDeleteCategory))
	m.HandleFunc("POST /api/admin/categories/{id}/nominees", a.auth("admin", a.handleAddNominee))
	m.HandleFunc("PUT /api/admin/categories/{id}/winner", a.auth("admin", a.handleSetWinner))
	m.HandleFunc("PUT /api/admin/categories/{id}/weight", a.auth("admin", a.handleSetWeight))
	m.HandleFunc("DELETE /api/admin/nominees/{id}", a.auth("admin", a.handleDeleteNominee))

	m.HandleFunc("GET /api/admin/bingo/events", a.auth("admin", a.handleListEvents))
	m.HandleFunc("POST /api/admin/bingo/events", a.auth("admin", a.handleAddEvents))
	m.HandleFunc("PUT /api/admin/bingo/events/{id}", a.auth("admin", a.handleUpdateEvent))
	m.HandleFunc("DELETE /api/admin/bingo/events/{id}", a.auth("admin", a.handleDeleteEvent))
	m.HandleFunc("GET /api/admin/bingo/cards", a.auth("admin", a.handleAdminCards))
	m.HandleFunc("POST /api/admin/bingo/cards", a.auth("admin", a.handleCreateCards))
	m.HandleFunc("PUT /api/admin/bingo/cards/{id}/paid", a.auth("admin", a.handleSetPaid))
	m.HandleFunc("DELETE /api/admin/bingo/cards/{id}", a.auth("admin", a.handleDeleteCard))
	m.HandleFunc("GET /api/admin/bingo/alerts", a.auth("admin", a.handleAlerts))
	m.HandleFunc("POST /api/admin/bingo/notify-test", a.auth("admin", a.handleNotifyTest))
	m.HandleFunc("GET /api/admin/bingo/settings", a.auth("admin", a.handleGetBingoSettings))
	m.HandleFunc("PUT /api/admin/bingo/settings", a.auth("admin", a.handleSetBingoSettings))

	return securityHeaders(m)
}

func securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Cache-Control", "no-store")
		// mutações só aceitam JSON: junto com SameSite=Lax isso barra CSRF simples.
		if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodOptions {
			if r.ContentLength != 0 && !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") {
				writeErr(w, 415, "content-type deve ser application/json")
				return
			}
		}
		next.ServeHTTP(w, r)
	})
}

// auth exige sessão válida; role "admin" exige usuário admin.
func (a *App) auth(role string, h func(http.ResponseWriter, *http.Request, User)) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		u, err := a.currentUser(r)
		if err != nil {
			writeErr(w, 401, "não autenticado")
			return
		}
		// com senha temporária, só pode ver quem é e escolher a senha nova
		if u.MustChangePassword && r.URL.Path != "/api/me" && r.URL.Path != "/api/me/password" {
			writeErr(w, 403, "defina uma nova senha antes de continuar")
			return
		}
		if role == "admin" && u.Role != "admin" {
			writeErr(w, 403, "acesso restrito")
			return
		}
		h(w, r, u)
	}
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeErr(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func readJSON(w http.ResponseWriter, r *http.Request, v any) bool {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	if err := json.NewDecoder(r.Body).Decode(v); err != nil {
		writeErr(w, 400, "json inválido")
		return false
	}
	return true
}

func pathID(r *http.Request, name string) (int, error) {
	id, err := strconv.Atoi(r.PathValue(name))
	if err != nil || id <= 0 {
		return 0, errors.New("id inválido")
	}
	return id, nil
}

func clientIP(r *http.Request) string {
	if v := r.Header.Get("CF-Connecting-IP"); v != "" {
		return v
	}
	if v := r.Header.Get("X-Forwarded-For"); v != "" {
		return strings.TrimSpace(strings.Split(v, ",")[0])
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

// limiter: janela deslizante simples em memória, por chave (IP).
type limiter struct {
	mu     sync.Mutex
	max    int
	window time.Duration
	hits   map[string][]time.Time
}

func newLimiter(max int, window time.Duration) *limiter {
	return &limiter{max: max, window: window, hits: map[string][]time.Time{}}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	kept := make([]time.Time, 0, len(l.hits[key])+1)
	for _, t := range l.hits[key] {
		if now.Sub(t) < l.window {
			kept = append(kept, t)
		}
	}
	if len(kept) >= l.max {
		l.hits[key] = kept
		return false
	}
	l.hits[key] = append(kept, now)
	return true
}

func (a *App) setting(ctx context.Context, key string) string {
	var v string
	_ = a.db.QueryRow(ctx, `SELECT value FROM settings WHERE key = $1`, key).Scan(&v)
	return v
}
