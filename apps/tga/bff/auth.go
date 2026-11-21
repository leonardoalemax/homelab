package main

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"net/http"
	"regexp"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/crypto/bcrypt"
)

const (
	sessionCookie = "tga_session"
	codeAlphabet  = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789" // sem 0/O/1/I
)

var usernameRe = regexp.MustCompile(`^[A-Za-z0-9_.-]{3,24}$`)

// A senha trafega por TLS (Cloudflare -> nginx) e é guardada apenas como hash bcrypt.
func hashPassword(pw string) (string, error) {
	b, err := bcrypt.GenerateFromPassword([]byte(pw), 12)
	return string(b), err
}

// hash falso usado para igualar o tempo de resposta quando o usuário não existe.
var dummyHash, _ = bcrypt.GenerateFromPassword([]byte("dummy-password"), 12)

func validatePassword(pw string) string {
	switch {
	case len(pw) < 8:
		return "a senha precisa ter pelo menos 8 caracteres"
	case len(pw) > 72:
		return "a senha pode ter no máximo 72 caracteres"
	}
	return ""
}

func randomToken() (string, error) {
	b := make([]byte, 32)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func tokenHash(t string) string {
	h := sha256.Sum256([]byte(t))
	return hex.EncodeToString(h[:])
}

func generateCode() (string, error) {
	b := make([]byte, 8)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	out := make([]byte, 8)
	for i, v := range b {
		out[i] = codeAlphabet[int(v)%len(codeAlphabet)]
	}
	return string(out[:4]) + "-" + string(out[4:]), nil
}

// normalizeCode aceita o código com ou sem hífen/espaços, em qualquer caixa.
func normalizeCode(c string) string {
	var sb strings.Builder
	for _, r := range strings.ToUpper(c) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			sb.WriteRune(r)
		}
	}
	s := sb.String()
	if len(s) == 8 {
		return s[:4] + "-" + s[4:]
	}
	return s
}

func (a *App) startSession(w http.ResponseWriter, r *http.Request, userID int) error {
	tok, err := randomToken()
	if err != nil {
		return err
	}
	ttl := time.Duration(a.cfg.SessionTTLDays) * 24 * time.Hour
	if _, err := a.db.Exec(r.Context(),
		`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1, $2, $3)`,
		tokenHash(tok), userID, time.Now().Add(ttl)); err != nil {
		return err
	}
	http.SetCookie(w, &http.Cookie{
		Name:     sessionCookie,
		Value:    tok,
		Path:     "/",
		MaxAge:   int(ttl.Seconds()),
		HttpOnly: true,
		Secure:   a.cfg.CookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	return nil
}

func (a *App) currentUser(r *http.Request) (User, error) {
	c, err := r.Cookie(sessionCookie)
	if err != nil || c.Value == "" {
		return User{}, errors.New("sem sessão")
	}
	var u User
	err = a.db.QueryRow(r.Context(), `
		SELECT u.id, u.username, u.role
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND u.username IS NOT NULL`,
		tokenHash(c.Value)).Scan(&u.ID, &u.Username, &u.Role)
	return u, err
}

type credentials struct {
	Code     string `json:"code"`
	Username string `json:"username"`
	Password string `json:"password"`
}

// GET /api/auth/invite?code=XXXX-XXXX — devolve o nome cadastrado para o convite,
// para a tela de entrada cumprimentar a pessoa. Só responde para código ainda válido.
func (a *App) handleInvite(w http.ResponseWriter, r *http.Request) {
	if !a.limiter.allow("invite:" + clientIP(r)) {
		writeErr(w, 429, "muitas tentativas, tente novamente em alguns minutos")
		return
	}
	var name string
	err := a.db.QueryRow(r.Context(), `
		SELECT COALESCE(u.name, '') FROM invite_codes c JOIN users u ON u.id = c.user_id
		WHERE c.code = $1 AND c.redeemed_at IS NULL`, normalizeCode(r.URL.Query().Get("code"))).Scan(&name)
	if err != nil {
		writeErr(w, 404, "código inválido ou já utilizado")
		return
	}
	writeJSON(w, 200, map[string]string{"name": name})
}

// POST /api/auth/redeem — o convite (criado pelo admin para uma pessoa) vira conta:
// a pessoa escolhe username e senha.
func (a *App) handleRedeem(w http.ResponseWriter, r *http.Request) {
	if !a.limiter.allow("redeem:" + clientIP(r)) {
		writeErr(w, 429, "muitas tentativas, tente novamente em alguns minutos")
		return
	}
	var in credentials
	if !readJSON(w, r, &in) {
		return
	}
	in.Username = strings.TrimSpace(in.Username)
	if !usernameRe.MatchString(in.Username) {
		writeErr(w, 400, "username deve ter de 3 a 24 caracteres: letras, números, _ . -")
		return
	}
	if msg := validatePassword(in.Password); msg != "" {
		writeErr(w, 400, msg)
		return
	}
	code := normalizeCode(in.Code)
	hash, err := hashPassword(in.Password)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}

	ctx := r.Context()
	tx, err := a.db.Begin(ctx)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	defer tx.Rollback(ctx)

	var userID int
	err = tx.QueryRow(ctx, `
		SELECT user_id FROM invite_codes
		WHERE code = $1 AND redeemed_at IS NULL AND user_id IS NOT NULL FOR UPDATE`, code).Scan(&userID)
	if errors.Is(err, pgx.ErrNoRows) {
		writeErr(w, 400, "código inválido ou já utilizado")
		return
	} else if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}

	_, err = tx.Exec(ctx, `UPDATE users SET username = $1, password_hash = $2 WHERE id = $3 AND username IS NULL`, in.Username, hash, userID)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		writeErr(w, 409, "esse username já está em uso")
		return
	} else if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if _, err := tx.Exec(ctx, `UPDATE invite_codes SET redeemed_at = now() WHERE code = $1`, code); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if err := tx.Commit(ctx); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if err := a.startSession(w, r, userID); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 201, User{ID: userID, Username: in.Username, Role: "user"})
}

// POST /api/auth/login — username + senha.
func (a *App) handleLogin(w http.ResponseWriter, r *http.Request) {
	if !a.limiter.allow("login:" + clientIP(r)) {
		writeErr(w, 429, "muitas tentativas, tente novamente em alguns minutos")
		return
	}
	var in credentials
	if !readJSON(w, r, &in) {
		return
	}
	var u User
	var hash string
	err := a.db.QueryRow(r.Context(),
		`SELECT id, username, role, password_hash FROM users WHERE lower(username) = lower($1) AND password_hash IS NOT NULL`,
		strings.TrimSpace(in.Username)).Scan(&u.ID, &u.Username, &u.Role, &hash)
	if err != nil {
		_ = bcrypt.CompareHashAndPassword(dummyHash, []byte(in.Password))
		writeErr(w, 401, "username ou senha incorretos")
		return
	}
	if bcrypt.CompareHashAndPassword([]byte(hash), []byte(in.Password)) != nil {
		writeErr(w, 401, "username ou senha incorretos")
		return
	}
	if err := a.startSession(w, r, u.ID); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	writeJSON(w, 200, u)
}

func (a *App) handleLogout(w http.ResponseWriter, r *http.Request) {
	if c, err := r.Cookie(sessionCookie); err == nil {
		_, _ = a.db.Exec(r.Context(), `DELETE FROM sessions WHERE token_hash = $1`, tokenHash(c.Value))
	}
	http.SetCookie(w, &http.Cookie{Name: sessionCookie, Value: "", Path: "/", MaxAge: -1, HttpOnly: true, Secure: a.cfg.CookieSecure, SameSite: http.SameSiteLaxMode})
	writeJSON(w, 200, map[string]bool{"ok": true})
}

func (a *App) handleMe(w http.ResponseWriter, r *http.Request, u User) {
	writeJSON(w, 200, u)
}

// PUT /api/me/username — a pessoa troca o próprio username (aparece no ranking).
func (a *App) handleChangeUsername(w http.ResponseWriter, r *http.Request, u User) {
	var in struct {
		Username string `json:"username"`
	}
	if !readJSON(w, r, &in) {
		return
	}
	in.Username = strings.TrimSpace(in.Username)
	if !usernameRe.MatchString(in.Username) {
		writeErr(w, 400, "username deve ter de 3 a 24 caracteres: letras, números, _ . -")
		return
	}
	_, err := a.db.Exec(r.Context(), `UPDATE users SET username = $1 WHERE id = $2`, in.Username, u.ID)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		writeErr(w, 409, "esse username já está em uso")
		return
	} else if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	u.Username = in.Username
	writeJSON(w, 200, u)
}
