package main

import (
	"context"
	_ "embed"
	"encoding/json"
	"fmt"
	"log"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed schema.sql
var schemaSQL string

//go:embed seed/tga2026.json
var seedJSON []byte

// ensureDatabase cria o banco alvo caso ele ainda não exista (o init.sql do
// postgres do homelab só roda na primeira inicialização do volume).
func ensureDatabase(ctx context.Context, url string) error {
	cfg, err := pgx.ParseConfig(url)
	if err != nil {
		return err
	}
	target := cfg.Database
	cfg.Database = "postgres"
	conn, err := pgx.ConnectConfig(ctx, cfg)
	if err != nil {
		return err
	}
	defer conn.Close(ctx)

	var exists bool
	if err := conn.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM pg_database WHERE datname = $1)`, target).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return nil
	}
	_, err = conn.Exec(ctx, `CREATE DATABASE `+pgx.Identifier{target}.Sanitize())
	return err
}

func migrate(ctx context.Context, db *pgxpool.Pool) error {
	_, err := db.Exec(ctx, schemaSQL)
	return err
}

type seedCategory struct {
	Category string   `json:"category"`
	Weight   int      `json:"weight"`
	Nominees []string `json:"nominees"`
}

// seedCategories importa os indicados do TGA 2026 apenas se não houver categorias.
func seedCategories(ctx context.Context, db *pgxpool.Pool) error {
	var n int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM categories`).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return nil
	}
	var cats []seedCategory
	if err := json.Unmarshal(seedJSON, &cats); err != nil {
		return fmt.Errorf("seed json: %w", err)
	}
	tx, err := db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for i, c := range cats {
		if c.Weight < 1 {
			c.Weight = 1
		}
		var id int
		if err := tx.QueryRow(ctx, `INSERT INTO categories (name, position, weight) VALUES ($1, $2, $3) RETURNING id`, c.Category, i, c.Weight).Scan(&id); err != nil {
			return err
		}
		for _, nm := range c.Nominees {
			if _, err := tx.Exec(ctx, `INSERT INTO nominees (category_id, name) VALUES ($1, $2)`, id, nm); err != nil {
				return err
			}
		}
	}
	return tx.Commit(ctx)
}

func seedAdmin(ctx context.Context, db *pgxpool.Pool, cfg Config) error {
	if cfg.AdminUsername == "" || cfg.AdminPassword == "" {
		log.Printf("AVISO: TGA_ADMIN_USERNAME/TGA_ADMIN_PASSWORD não definidos; nenhuma conta admin será criada")
		return nil
	}
	var exists bool
	if err := db.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE lower(username) = lower($1))`, cfg.AdminUsername).Scan(&exists); err != nil {
		return err
	}
	if exists {
		return nil
	}
	hash, err := hashPassword(cfg.AdminPassword)
	if err != nil {
		return err
	}
	_, err = db.Exec(ctx, `INSERT INTO users (name, username, password_hash, role) VALUES ($1, $1, $2, 'admin')`, cfg.AdminUsername, hash)
	return err
}
