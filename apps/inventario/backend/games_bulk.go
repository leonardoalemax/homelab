package main

import (
	"net/http"

	"github.com/jackc/pgx/v5"
)

// POST /api/games/bulk {"ids": [1, 2], "action": "delete" | "backlog" | "unbacklog"}
//
// Ação em lote da lista da coleção, numa transação só. Responde quantos jogos
// foram afetados; ids que não existem são ignorados.
func (s *server) bulkGames(w http.ResponseWriter, r *http.Request) {
	var req struct {
		IDs    []int64 `json:"ids"`
		Action string  `json:"action"`
	}
	if !decode(w, r, &req) {
		return
	}
	var sql string
	switch req.Action {
	case "delete":
		sql = `DELETE FROM games WHERE id = ANY($1)`
	case "backlog":
		sql = `UPDATE games SET backlog = true, updated_at = now() WHERE id = ANY($1) AND NOT backlog`
	case "unbacklog":
		sql = `UPDATE games SET backlog = false, updated_at = now() WHERE id = ANY($1) AND backlog`
	default:
		http.Error(w, `action deve ser "delete", "backlog" ou "unbacklog"`, http.StatusBadRequest)
		return
	}
	if len(req.IDs) == 0 {
		http.Error(w, "ids vazio", http.StatusBadRequest)
		return
	}
	var affected int64
	err := pgx.BeginFunc(r.Context(), s.db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(r.Context(), sql, req.IDs)
		affected = tag.RowsAffected()
		return err
	})
	reply(w, map[string]any{"action": req.Action, "affected": affected}, err)
}
