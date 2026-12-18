package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed schema.sql
var schemaSQL string

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
}

// ptr[T] amarra um tipo de struct ao seu ponteiro que implementa entity.
type ptr[T any] interface {
	*T
	entity
}

var errNotFound = errors.New("registro não encontrado")

// connect abre o pool e, se o banco ainda não existir, cria ele conectando no
// banco "postgres" do mesmo servidor (o init.sql só roda num volume novo).
func connect(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	pool, err := openPool(ctx, dsn)
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) && pgErr.Code == "3D000" {
		if err := createDatabase(ctx, dsn); err != nil {
			return nil, err
		}
		pool, err = openPool(ctx, dsn)
	}
	if err != nil {
		return nil, err
	}
	if _, err := pool.Exec(ctx, schemaSQL); err != nil {
		pool.Close()
		return nil, fmt.Errorf("aplicando schema: %w", err)
	}
	return pool, nil
}

func openPool(ctx context.Context, dsn string) (*pgxpool.Pool, error) {
	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		return nil, err
	}
	if err := pool.Ping(ctx); err != nil {
		pool.Close()
		return nil, err
	}
	return pool, nil
}

func createDatabase(ctx context.Context, dsn string) error {
	u, err := url.Parse(dsn)
	if err != nil {
		return err
	}
	name := strings.TrimPrefix(u.Path, "/")
	u.Path = "/postgres"
	conn, err := pgx.Connect(ctx, u.String())
	if err != nil {
		return fmt.Errorf("conectando no banco postgres para criar %q: %w", name, err)
	}
	defer conn.Close(ctx)
	_, err = conn.Exec(ctx, "CREATE DATABASE "+pgx.Identifier{name}.Sanitize())
	return err
}

// viewed: entidades lidas de uma view (ex.: jogo + dados do IGDB) e gravadas
// na tabela. Depois de gravar, relê pela view para devolver tudo.
type viewed interface {
	view() string
}

func selectSQL[T any, P ptr[T]]() string {
	var p P = new(T)
	if v, ok := any(p).(viewed); ok {
		return "SELECT * FROM " + v.view()
	}
	return "SELECT * FROM " + p.table()
}

// writeReturning roda um INSERT/UPDATE e devolve o registro gravado.
func writeReturning[T any, P ptr[T]](ctx context.Context, q querier, sql string, args ...any) (T, error) {
	var p P = new(T)
	if _, ok := any(p).(viewed); !ok {
		return one[T](ctx, q, sql+" RETURNING *", args...)
	}
	rows, err := q.Query(ctx, sql+" RETURNING id", args...)
	if err != nil {
		var zero T
		return zero, err
	}
	id, err := pgx.CollectOneRow(rows, pgx.RowTo[int64])
	if err != nil {
		var zero T
		if errors.Is(err, pgx.ErrNoRows) {
			err = errNotFound
		}
		return zero, err
	}
	return get[T, P](ctx, q, id)
}

func list[T any, P ptr[T]](ctx context.Context, q querier, r *http.Request) ([]T, error) {
	var p P = new(T)
	sql := selectSQL[T, P]()
	var args []any
	order := "id"
	if f, ok := any(p).(filterable); ok {
		where, a := f.filters(r)
		if len(where) > 0 {
			sql += " WHERE " + strings.Join(where, " AND ")
		}
		args = a
		order = f.orderBy(r)
	}
	rows, err := q.Query(ctx, sql+" ORDER BY "+order, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByName[T])
}

func one[T any](ctx context.Context, q querier, sql string, args ...any) (T, error) {
	rows, err := q.Query(ctx, sql, args...)
	if err != nil {
		var zero T
		return zero, err
	}
	v, err := pgx.CollectOneRow(rows, pgx.RowToStructByName[T])
	if errors.Is(err, pgx.ErrNoRows) {
		err = errNotFound
	}
	return v, err
}

func get[T any, P ptr[T]](ctx context.Context, q querier, id int64) (T, error) {
	return one[T](ctx, q, selectSQL[T, P]()+" WHERE id = $1", id)
}

func getByKey[T any, P ptr[T]](ctx context.Context, q querier, p P) (T, error) {
	var where []string
	for i, c := range p.keyCols() {
		where = append(where, fmt.Sprintf("%s = $%d", c, i+1))
	}
	return one[T](ctx, q, selectSQL[T, P]()+" WHERE "+strings.Join(where, " AND "), p.keyVals()...)
}

func insert[T any, P ptr[T]](ctx context.Context, q querier, p P) (T, error) {
	p.normalize()
	if err := p.validate(); err != nil {
		var zero T
		return zero, validationError{err}
	}
	cols := p.cols()
	ph := make([]string, len(cols))
	for i := range cols {
		ph[i] = fmt.Sprintf("$%d", i+1)
	}
	sql := fmt.Sprintf("INSERT INTO %s (%s) VALUES (%s)",
		p.table(), strings.Join(cols, ", "), strings.Join(ph, ", "))
	return writeReturning[T, P](ctx, q, sql, p.vals()...)
}

func update[T any, P ptr[T]](ctx context.Context, q querier, id int64, p P) (T, error) {
	p.normalize()
	if err := p.validate(); err != nil {
		var zero T
		return zero, validationError{err}
	}
	cols := p.cols()
	set := make([]string, len(cols))
	for i, c := range cols {
		set[i] = fmt.Sprintf("%s = $%d", c, i+1)
	}
	args := append(p.vals(), id)
	sql := fmt.Sprintf("UPDATE %s SET %s, updated_at = now() WHERE id = $%d",
		p.table(), strings.Join(set, ", "), len(args))
	return writeReturning[T, P](ctx, q, sql, args...)
}

// patch aplica um JSON parcial sobre o registro atual: campos ausentes ficam como estão.
func patch[T any, P ptr[T]](ctx context.Context, q querier, id int64, raw json.RawMessage) (T, error) {
	cur, err := get[T, P](ctx, q, id)
	if err != nil {
		return cur, err
	}
	if err := json.Unmarshal(raw, P(&cur)); err != nil {
		return cur, validationError{err}
	}
	return update[T, P](ctx, q, id, P(&cur))
}

func remove[T any, P ptr[T]](ctx context.Context, q querier, id int64) error {
	var p P = new(T)
	rows, err := q.Query(ctx, "DELETE FROM "+p.table()+" WHERE id = $1 RETURNING id", id)
	if err != nil {
		return err
	}
	_, err = pgx.CollectOneRow(rows, pgx.RowTo[int64])
	if errors.Is(err, pgx.ErrNoRows) {
		return errNotFound
	}
	return err
}

// upsert procura pela chave natural (ex.: título+loja do jogo). Se achar, faz
// merge só dos campos enviados; senão cria. Pensado para a IA mandar dados
// parciais sem precisar saber o id.
func upsert[T any, P ptr[T]](ctx context.Context, q querier, raw json.RawMessage) (T, bool, error) {
	var probe T
	if err := json.Unmarshal(raw, P(&probe)); err != nil {
		return probe, false, validationError{err}
	}
	P(&probe).normalize()
	cur, err := getByKey[T, P](ctx, q, P(&probe))
	switch {
	case errors.Is(err, errNotFound):
		v, err := insert[T, P](ctx, q, P(&probe))
		return v, true, err
	case err != nil:
		return cur, false, err
	}
	id := idOf(any(cur))
	if err := json.Unmarshal(raw, P(&cur)); err != nil {
		return cur, false, validationError{err}
	}
	v, err := update[T, P](ctx, q, id, P(&cur))
	return v, false, err
}

func idOf(v any) int64 {
	switch e := v.(type) {
	case Account:
		return e.ID
	case Console:
		return e.ID
	case Subscription:
		return e.ID
	case Game:
		return e.ID
	}
	panic(fmt.Sprintf("idOf: tipo inesperado %T", v))
}

type validationError struct{ error }

func (v validationError) Unwrap() error { return v.error }
