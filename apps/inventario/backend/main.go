package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed API.md
var apiDocs []byte

func main() {
	dsn := env("DATABASE_URL", "postgres://postgres:postgres@postgres:5432/inventario?sslmode=disable")
	addr := env("ADDR", ":8080")

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	// Sem chave a API não sobe: melhor falhar do que expor os dados sem proteção.
	if os.Getenv("API_KEY") == "" {
		log.Fatal("API_KEY é obrigatória (INVENTARIO_API_KEY no .env do homelab)")
	}

	pool, err := retry(ctx, func() (*pgxpool.Pool, error) { return connect(ctx, dsn) })
	if err != nil {
		log.Fatalf("banco: %v", err)
	}
	defer pool.Close()
	s := &server{db: pool, apiKey: os.Getenv("API_KEY")}

	if path := os.Getenv("SEED_FILE"); path != "" {
		if err := seedIfEmpty(ctx, s, path); err != nil {
			log.Printf("seed: %v", err)
		}
	}

	srv := &http.Server{Addr: addr, Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	go func() {
		<-ctx.Done()
		shutdown, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		srv.Shutdown(shutdown)
	}()
	log.Printf("inventario-api ouvindo em %s", addr)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
}

// seedIfEmpty importa o seed.json só quando a tabela de jogos está vazia.
func seedIfEmpty(ctx context.Context, s *server, path string) error {
	var n int
	if err := s.db.QueryRow(ctx, "SELECT count(*) FROM games").Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	f, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		log.Printf("seed: %s não existe, pulando", path)
		return nil
	} else if err != nil {
		return err
	}
	defer f.Close()
	var body map[string][]json.RawMessage
	if err := json.NewDecoder(f).Decode(&body); err != nil {
		return err
	}
	summary, err := importData(ctx, s.db, body)
	if err != nil {
		return err
	}
	log.Printf("seed importado de %s: %v", path, summary)
	return nil
}

// retry espera o postgres subir (o container da API pode iniciar antes).
func retry[T any](ctx context.Context, fn func() (T, error)) (T, error) {
	var zero T
	var err error
	for i := 0; i < 30; i++ {
		var v T
		if v, err = fn(); err == nil {
			return v, nil
		}
		log.Printf("aguardando banco: %v", err)
		select {
		case <-ctx.Done():
			return zero, ctx.Err()
		case <-time.After(2 * time.Second):
		}
	}
	return zero, err
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func (s *server) docs(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
	w.Write(apiDocs)
}
