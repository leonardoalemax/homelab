.PHONY: sync-remotes inventario-import

INVENTARIO_URL ?= http://localhost:8079

sync-remotes:
	@bash apps/remotes/sync.sh

# Reimporta apps/inventario/seed/seed.json (upsert: não apaga nada).
# Lê INVENTARIO_API_KEY do ambiente ou do .env.
inventario-import:
	@KEY="$${INVENTARIO_API_KEY:-$$(grep -s '^INVENTARIO_API_KEY=' .env | cut -d= -f2-)}"; \
	curl -fsS -X POST "$(INVENTARIO_URL)/api/import" \
		-H "Authorization: Bearer $$KEY" -H "Content-Type: application/json" \
		--data-binary @apps/inventario/seed/seed.json; echo
