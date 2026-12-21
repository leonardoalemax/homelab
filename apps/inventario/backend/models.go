package main

import (
	"errors"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

// entity é implementado por cada tabela. Os campos com tag `db` são lidos com
// pgx.RowToStructByName; cols/vals definem o que é gravado em insert/update.
type entity interface {
	table() string
	cols() []string
	vals() []any
	// keyCols são as colunas da chave natural usada no upsert (bulk/import).
	keyCols() []string
	keyVals() []any
	normalize()
	validate() error
}

// filterable permite filtros por query string na listagem.
type filterable interface {
	filters(r *http.Request) (where []string, args []any)
	orderBy(r *http.Request) string
}

type Account struct {
	ID        int64     `json:"id" db:"id"`
	Name      string    `json:"name" db:"name"`
	Platform  string    `json:"platform" db:"platform"`
	Email     string    `json:"email" db:"email"`
	Notes     string    `json:"notes" db:"notes"`
	IsPrimary bool      `json:"is_primary" db:"is_primary"`
	AvatarURL *string   `json:"avatar_url" db:"avatar_url"`
	CreatedAt time.Time `json:"created_at" db:"created_at"`
	UpdatedAt time.Time `json:"updated_at" db:"updated_at"`
}

func (Account) table() string { return "accounts" }
func (Account) cols() []string {
	return []string{"name", "platform", "email", "notes", "is_primary", "avatar_url"}
}
func (a *Account) vals() []any {
	return []any{a.Name, a.Platform, a.Email, a.Notes, a.IsPrimary, a.AvatarURL}
}
func (Account) keyCols() []string { return []string{"name"} }
func (a *Account) keyVals() []any { return []any{a.Name} }
func (a *Account) normalize() {
	a.Name = strings.TrimSpace(a.Name)
	a.AvatarURL = blankToNil(a.AvatarURL)
}
func (a *Account) validate() error { return required("name", a.Name) }

type Console struct {
	ID                 int64      `json:"id" db:"id"`
	Name               string     `json:"name" db:"name"`
	ImageURL           *string    `json:"image_url" db:"image_url"`
	Device             string     `json:"device" db:"device"`
	Serial             string     `json:"serial" db:"serial"`
	ConsoleUsers       []string   `json:"console_users" db:"console_users"`
	Accounts           []string   `json:"accounts" db:"accounts"`
	SharesVirtualCards bool       `json:"shares_virtual_cards" db:"shares_virtual_cards"`
	LastUpdate         *time.Time `json:"last_update" db:"last_update"`
	CreatedAt          time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at" db:"updated_at"`
}

func (Console) table() string { return "consoles" }
func (Console) cols() []string {
	return []string{"name", "image_url", "device", "serial", "console_users", "accounts", "shares_virtual_cards", "last_update"}
}
func (c *Console) vals() []any {
	return []any{c.Name, c.ImageURL, c.Device, c.Serial, c.ConsoleUsers, c.Accounts, c.SharesVirtualCards, c.LastUpdate}
}
func (Console) keyCols() []string { return []string{"name"} }
func (c *Console) keyVals() []any { return []any{c.Name} }
func (c *Console) normalize() {
	c.Name = strings.TrimSpace(c.Name)
	c.ImageURL = blankToNil(c.ImageURL)
	c.ConsoleUsers = cleanList(c.ConsoleUsers)
	c.Accounts = cleanList(c.Accounts)
}
func (c *Console) validate() error { return required("name", c.Name) }

type Subscription struct {
	ID             int64      `json:"id" db:"id"`
	Account        string     `json:"account" db:"account"`
	ImageURL       *string    `json:"image_url" db:"image_url"`
	Service        string     `json:"service" db:"service"`
	Plan           string     `json:"plan" db:"plan"`
	ExpiresAt      *time.Time `json:"expires_at" db:"expires_at"`
	AutoRenew      bool       `json:"auto_renew" db:"auto_renew"`
	CancelDeadline *time.Time `json:"cancel_deadline" db:"cancel_deadline"`
	Price          *float64   `json:"price" db:"price"`
	Period         string     `json:"period" db:"period"`
	CreatedAt      time.Time  `json:"created_at" db:"created_at"`
	UpdatedAt      time.Time  `json:"updated_at" db:"updated_at"`
}

func (Subscription) table() string { return "subscriptions" }
func (Subscription) cols() []string {
	return []string{"account", "image_url", "service", "plan", "expires_at", "auto_renew", "cancel_deadline", "price", "period"}
}
func (s *Subscription) vals() []any {
	return []any{s.Account, s.ImageURL, s.Service, s.Plan, s.ExpiresAt, s.AutoRenew, s.CancelDeadline, s.Price, s.Period}
}
func (Subscription) keyCols() []string { return []string{"account", "service"} }
func (s *Subscription) keyVals() []any { return []any{s.Account, s.Service} }
func (s *Subscription) normalize() {
	s.Account = strings.TrimSpace(s.Account)
	s.Service = strings.TrimSpace(s.Service)
	s.ImageURL = blankToNil(s.ImageURL)
}
func (s *Subscription) validate() error {
	return errors.Join(required("account", s.Account), required("service", s.Service))
}
func (Subscription) filters(r *http.Request) ([]string, []any) {
	b := &whereBuilder{}
	b.eq("account", r.URL.Query().Get("account"))
	return b.where, b.args
}
func (Subscription) orderBy(*http.Request) string { return "expires_at NULLS LAST, id" }

type Game struct {
	ID          int64    `json:"id" db:"id"`
	Title       string   `json:"title" db:"title"`
	CoverURL    *string  `json:"cover_url" db:"cover_url"`
	Type        string   `json:"type" db:"type"`
	Modality    string   `json:"modality" db:"modality"`
	Store       string   `json:"store" db:"store"`
	Platforms   []string `json:"platforms" db:"platforms"`
	HoursToBeat *float64 `json:"hours_to_beat" db:"hours_to_beat"`
	Installed   bool     `json:"installed" db:"installed"`
	Finished    bool     `json:"finished" db:"finished"`
	Abandoned   bool     `json:"abandoned" db:"abandoned"`
	// Backlog marca os jogos que você pretende jogar: só eles entram na lista
	// do backlog e nas estatísticas. A coleção mostra todos.
	Backlog bool `json:"backlog" db:"backlog"`
	// IgdbID é o jogo do IGDB usado no sync de tempo pra terminar. Preencher à
	// mão corrige um casamento errado pelo título.
	IgdbID *int64 `json:"igdb_id" db:"igdb_id"`
	// TitleID é o jogo único (tabela titles) desta cópia, só leitura: um
	// gatilho no banco mantém igual ao título do igdb_id. Página: /jogo/{title_id}.
	TitleID *int64 `json:"title_id" db:"title_id"`
	// TTBCheckedAt é escrito só pelo sync (fora de cols), para não repetir a
	// busca de jogos que o IGDB não tem.
	TTBCheckedAt *time.Time `json:"ttb_checked_at" db:"ttb_checked_at"`
	// Dados do jogo ligado no IGDB, só leitura: vêm da tabela titles pela
	// view games_view (o backlog mostra estes no lugar do título e da capa da loja).
	IgdbName     *string    `json:"igdb_name" db:"igdb_name"`
	IgdbURL      *string    `json:"igdb_url" db:"igdb_url"`
	IgdbCoverURL *string    `json:"igdb_cover_url" db:"igdb_cover_url"`
	ReleaseDate  *time.Time `json:"release_date" db:"release_date"`
	// GamePassLeavingAt: data de saída do Game Pass (só leitura; só nas cópias
	// "Game Pass" que estão na lista "Saindo em breve").
	GamePassLeavingAt *time.Time `json:"gamepass_leaving_at" db:"gamepass_leaving_at"`
	Accounts          []string   `json:"accounts" db:"accounts"`
	// AutoSync: veio de um sync automático (extensão, Steam, Game Pass) e os
	// syncs podem atualizar e remover. Falso = cadastrada à mão, só o usuário
	// altera (nenhum sync toca, nem o do IGDB).
	AutoSync bool `json:"auto_sync" db:"auto_sync"`
	// ExternalIDs: ids na loja de origem (psn:CUSA…, psnp:UP…, ms:9N…, steam:570),
	// gravados pelos syncs e usados para ligar ao IGDB.
	ExternalIDs []string  `json:"external_ids" db:"external_ids"`
	Notes       string    `json:"notes" db:"notes"`
	CreatedAt   time.Time `json:"created_at" db:"created_at"`
	UpdatedAt   time.Time `json:"updated_at" db:"updated_at"`
}

func (Game) table() string { return "games" }
func (Game) view() string  { return "games_view" }
func (Game) cols() []string {
	return []string{"title", "cover_url", "type", "modality", "store", "platforms", "hours_to_beat", "installed", "finished", "abandoned", "backlog", "igdb_id", "accounts", "notes", "auto_sync", "external_ids"}
}
func (g *Game) vals() []any {
	return []any{g.Title, g.CoverURL, g.Type, g.Modality, g.Store, g.Platforms, g.HoursToBeat, g.Installed, g.Finished, g.Abandoned, g.Backlog, g.IgdbID, g.Accounts, g.Notes, g.AutoSync, g.ExternalIDs}
}

// Chave: título + loja + assinatura ou não. Um jogo comprado que também está
// no Game Pass tem duas cópias na mesma loja: "Licença" e "Game Pass".
func (Game) keyCols() []string { return []string{"title", "store", "(modality = 'Game Pass')"} }
func (g *Game) keyVals() []any { return []any{g.Title, g.Store, g.Modality == "Game Pass"} }
func (g *Game) normalize() {
	g.Title = strings.TrimSpace(g.Title)
	g.Store = strings.TrimSpace(g.Store)
	g.CoverURL = blankToNil(g.CoverURL)
	g.Platforms = cleanList(g.Platforms)
	g.Accounts = cleanList(g.Accounts)
	g.ExternalIDs = cleanList(g.ExternalIDs)
	if g.Type == "" {
		g.Type = "Digital"
	}
	if g.Modality == "" {
		g.Modality = "Licença"
	}
}
func (g *Game) validate() error {
	var errs []error
	errs = append(errs, required("title", g.Title), required("store", g.Store))
	if g.HoursToBeat != nil && *g.HoursToBeat < 0 {
		errs = append(errs, errors.New("hours_to_beat não pode ser negativo"))
	}
	return errors.Join(errs...)
}

// Filtros de /api/games. Repetir um parâmetro seleciona vários valores (OU
// dentro do mesmo filtro, E entre filtros diferentes):
//
//	q=texto  platform=PS4&platform=PS5  store=...  modality=Licença  type=...
//	account=...  finished=true|false  installed=true|false  abandoned=true|false
//	igdb=true|false (ligado ou não a um jogo do IGDB)
//	backlog=true (só o backlog) | backlog=false (só os fora dele); sem o parâmetro, a coleção toda
func (Game) filters(r *http.Request) ([]string, []any) {
	q := r.URL.Query()
	b := &whereBuilder{}
	if s := searchKey(q.Get("q")); s != "" {
		// acha pelo título da loja ou pelo do IGDB, os dois minificados (ver searchKey)
		b.add("search_key(concat_ws(' ', title, igdb_name)) LIKE '%' || %s || '%'", s)
	}
	// arrays: basta ter algum dos valores pedidos
	if v := values(q, "platform"); len(v) > 0 {
		b.add("platforms && %s", v)
	}
	if v := values(q, "account"); len(v) > 0 {
		b.add("accounts && %s", v)
	}
	for _, col := range []string{"store", "modality", "type"} {
		if v := values(q, col); len(v) > 0 {
			b.add(col+" = ANY(%s)", v)
		}
	}
	if v, err := strconv.ParseBool(q.Get("igdb")); err == nil {
		if v {
			b.where = append(b.where, "igdb_id IS NOT NULL")
		} else {
			b.where = append(b.where, "igdb_id IS NULL")
		}
	}
	for _, col := range []string{"finished", "installed", "abandoned", "backlog", "auto_sync"} {
		if v, err := strconv.ParseBool(q.Get(col)); err == nil {
			b.add(col+" = %s", v)
		}
	}
	return b.where, b.args
}

// gameSort mapeia as chaves aceitas em ?sort= para expressões SQL. Prefixo "-"
// inverte a ordem (ex.: sort=-hours). Fora da lista, ordena por título.
var gameSort = map[string]string{
	"title":     "lower(title)",
	"store":     "store",
	"modality":  "modality",
	"type":      "type",
	"platforms": "array_to_string(platforms, ', ')",
	"accounts":  "lower(array_to_string(accounts, ', '))",
	"hours":     "hours_to_beat",
	"installed": "installed",
	"finished":  "finished",
	"abandoned": "abandoned",
	"backlog":   "backlog",
	"release":   "release_date",
	"updated":   "updated_at",
	"created":   "created_at",
}

func (Game) orderBy(r *http.Request) string {
	key := r.URL.Query().Get("sort")
	dir := "ASC"
	if strings.HasPrefix(key, "-") {
		key, dir = key[1:], "DESC"
	}
	expr, ok := gameSort[key]
	if !ok {
		key, expr, dir = "title", gameSort["title"], "ASC"
	}
	// o backlog mostra o título do IGDB quando há ligação: ordena por ele
	if key == "title" && r.URL.Query().Get("backlog") == "true" {
		expr = "lower(coalesce(igdb_name, title))"
	}
	// título e loja desempatam, para a ordem ser estável entre requisições
	return expr + " " + dir + " NULLS LAST, lower(title), store, id"
}

// values junta os valores repetidos de um parâmetro, ignorando vazios.
func values(q url.Values, key string) []string {
	var out []string
	for _, v := range q[key] {
		if v = strings.TrimSpace(v); v != "" {
			out = append(out, v)
		}
	}
	return out
}

func required(field, v string) error {
	if strings.TrimSpace(v) == "" {
		return errors.New(field + " é obrigatório")
	}
	return nil
}

func blankToNil(s *string) *string {
	if s == nil || strings.TrimSpace(*s) == "" {
		return nil
	}
	t := strings.TrimSpace(*s)
	return &t
}

func cleanList(in []string) []string {
	out := make([]string, 0, len(in))
	seen := map[string]bool{}
	for _, s := range in {
		s = strings.TrimSpace(s)
		if s != "" && !seen[s] {
			seen[s] = true
			out = append(out, s)
		}
	}
	return out
}

type whereBuilder struct {
	where []string
	args  []any
}

// add recebe uma expressão com um único %s, trocado pelo placeholder $n.
func (b *whereBuilder) add(expr string, arg any) {
	b.args = append(b.args, arg)
	b.where = append(b.where, strings.Replace(expr, "%s", "$"+strconv.Itoa(len(b.args)), 1))
}

func (b *whereBuilder) eq(col, v string) {
	if v != "" {
		b.add(col+" = %s", v)
	}
}
