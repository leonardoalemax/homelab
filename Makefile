.PHONY: sync-remotes inventario-import inventario-steam inventario-ttb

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

# Importa/atualiza a biblioteca da Steam (usa STEAM_API_KEY e STEAM_IDS do container da API).
inventario-steam:
	@KEY="$${INVENTARIO_API_KEY:-$$(grep -s '^INVENTARIO_API_KEY=' .env | cut -d= -f2-)}"; \
	curl -fsS -X POST "$(INVENTARIO_URL)/api/import/steam" -H "Authorization: Bearer $$KEY"; echo

# Dispara o sync de tempo pra terminar pelo IGDB (roda em segundo plano na API;
# acompanhe com GET /api/sync/ttb ou pelo botão na lista de jogos).
inventario-ttb:
	@KEY="$${INVENTARIO_API_KEY:-$$(grep -s '^INVENTARIO_API_KEY=' .env | cut -d= -f2-)}"; \
	curl -fsS -X POST "$(INVENTARIO_URL)/api/sync/ttb" -H "Authorization: Bearer $$KEY"; echo
