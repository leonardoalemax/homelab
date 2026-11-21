package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Config struct {
	Port           string
	DatabaseURL    string
	AdminUsername  string
	AdminPassword  string
	NotifyURL      string
	CookieSecure   bool
	SessionTTLDays int
}

func getenv(key, def string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return def
}

func loadConfig() Config {
	return Config{
		Port:           getenv("PORT", "8080"),
		DatabaseURL:    getenv("TGA_DATABASE_URL", "postgres://postgres:postgres@postgres:5432/tga?sslmode=disable"),
		AdminUsername:  os.Getenv("TGA_ADMIN_USERNAME"),
		AdminPassword:  os.Getenv("TGA_ADMIN_PASSWORD"),
		NotifyURL:      os.Getenv("TGA_NOTIFY_URL"),
		CookieSecure:   getenv("TGA_COOKIE_SECURE", "true") != "false",
		SessionTTLDays: 30,
	}
}

func main() {
	cfg := loadConfig()
	ctx := context.Background()

	if err := retry(30, 2*time.Second, func() error { return ensureDatabase(ctx, cfg.DatabaseURL) }); err != nil {
		log.Fatalf("banco indisponível: %v", err)
	}
	pool, err := pgxpool.New(ctx, cfg.DatabaseURL)
	if err != nil {
		log.Fatalf("pool: %v", err)
	}
	defer pool.Close()
	if err := retry(30, 2*time.Second, func() error { return pool.Ping(ctx) }); err != nil {
		log.Fatalf("ping: %v", err)
	}
	if err := migrate(ctx, pool); err != nil {
		log.Fatalf("migrate: %v", err)
	}
	if err := seedCategories(ctx, pool); err != nil {
		log.Fatalf("seed categorias: %v", err)
	}
	if err := seedAdmin(ctx, pool, cfg); err != nil {
		log.Fatalf("seed admin: %v", err)
	}

	app := &App{db: pool, cfg: cfg, limiter: newLimiter(10, 10*time.Minute)}
	srv := &http.Server{
		Addr:              ":" + cfg.Port,
		Handler:           app.routes(),
		ReadHeaderTimeout: 10 * time.Second,
		ReadTimeout:       30 * time.Second,
		WriteTimeout:      30 * time.Second,
	}
	log.Printf("tga-bff ouvindo em :%s", cfg.Port)
	log.Fatal(srv.ListenAndServe())
}

func retry(attempts int, wait time.Duration, fn func() error) error {
	var err error
	for i := 0; i < attempts; i++ {
		if err = fn(); err == nil {
			return nil
		}
		log.Printf("tentativa %d/%d falhou: %v", i+1, attempts, err)
		time.Sleep(wait)
	}
	return err
}
