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

	"github.com/jackc/pgx/v5/pgconn"
	"golang.org/x/crypto/bcrypt"
)

const sessionCookie = "tga_session"

// tempPassword é a senha que o admin coloca em quem esqueceu a sua; a troca é obrigatória no login.
const tempPassword = "RESETSUASENHA"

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
	case strings.EqualFold(pw, tempPassword):
		return "essa é a senha temporária; escolha outra"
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
		SELECT u.id, u.username, u.role, u.must_change_password
		FROM sessions s JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.expires_at > now() AND u.username IS NOT NULL`,
		tokenHash(c.Value)).Scan(&u.ID, &u.Username, &u.Role, &u.MustChangePassword)
	return u, err
}

type credentials struct {
	Username string `json:"username"`
	Password string `json:"password"`
	Confirm  string `json:"confirm"`
}

// POST /api/auth/register — cadastro aberto: qualquer pessoa cria a própria conta
// com username e senha (a senha precisa ser repetida igual em "confirm").
func (a *App) handleRegister(w http.ResponseWriter, r *http.Request) {
	if !a.limiter.allow("register:" + clientIP(r)) {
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
	if in.Password != in.Confirm {
		writeErr(w, 400, "as senhas não conferem")
		return
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}

	var userID int
	err = a.db.QueryRow(r.Context(),
		`INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING id`, in.Username, hash).Scan(&userID)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "23505" {
		writeErr(w, 409, "esse username já está em uso")
		return
	} else if err != nil {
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
		`SELECT id, username, role, must_change_password, password_hash FROM users WHERE lower(username) = lower($1) AND password_hash IS NOT NULL`,
		strings.TrimSpace(in.Username)).Scan(&u.ID, &u.Username, &u.Role, &u.MustChangePassword, &hash)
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

// PUT /api/me/password {password, confirm} — troca obrigatória de quem entrou com a senha temporária.
func (a *App) handleChangePassword(w http.ResponseWriter, r *http.Request, u User) {
	if !u.MustChangePassword {
		writeErr(w, 409, "não há troca de senha pendente")
		return
	}
	var in credentials
	if !readJSON(w, r, &in) {
		return
	}
	if msg := validatePassword(in.Password); msg != "" {
		writeErr(w, 400, msg)
		return
	}
	if in.Password != in.Confirm {
		writeErr(w, 400, "as senhas não conferem")
		return
	}
	hash, err := hashPassword(in.Password)
	if err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	ctx := r.Context()
	if _, err := a.db.Exec(ctx, `UPDATE users SET password_hash = $1, must_change_password = false WHERE id = $2`, hash, u.ID); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	// derruba qualquer sessão aberta com a senha temporária e abre uma nova para esta pessoa
	if _, err := a.db.Exec(ctx, `DELETE FROM sessions WHERE user_id = $1`, u.ID); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	if err := a.startSession(w, r, u.ID); err != nil {
		writeErr(w, 500, "erro interno")
		return
	}
	u.MustChangePassword = false
	writeJSON(w, 200, u)
}
