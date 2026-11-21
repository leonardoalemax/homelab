#!/bin/bash
# Sobe o TGA local: Postgres (docker) + BFF (go run) + front (next dev).
#   ./dev.sh up     sobe tudo   -> http://localhost:3100
#   ./dev.sh down   para tudo (o banco local é preservado)
#   ./dev.sh reset  para tudo e apaga o banco local
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$PWD"
mkdir -p "$ROOT/.dev"
PG=tga-local-pg

case "${1:-up}" in
  up)
    set -a; source .env.local; set +a
    docker start $PG >/dev/null 2>&1 || docker run -d --name $PG -v tga-local-pgdata:/var/lib/postgresql/data \
      -e POSTGRES_USER=postgres -e POSTGRES_PASSWORD=postgres -p 55432:5432 postgres:14 >/dev/null
    until docker exec $PG pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done

    (cd "$ROOT/bff" && PORT=18080 nohup go run . > "$ROOT/.dev/bff.log" 2>&1 &
     echo $! > "$ROOT/.dev/bff.pid")
    [ -d "$ROOT/web/node_modules" ] || (cd "$ROOT/web" && npm install --no-audit --no-fund >/dev/null)
    (cd "$ROOT/web" && TGA_BFF_URL=http://localhost:18080 nohup npm run dev > "$ROOT/.dev/web.log" 2>&1 &
     echo $! > "$ROOT/.dev/web.pid")

    for i in $(seq 1 40); do curl -sf localhost:18080/api/health >/dev/null 2>&1 && break; sleep 1; done
    echo "TGA no ar:  http://localhost:3100"
    echo "admin:      $TGA_ADMIN_USERNAME  (senha em apps/tga/.env.local)"
    ;;
  down|reset)
    for s in bff web; do
      [ -f .dev/$s.pid ] && pkill -P "$(cat .dev/$s.pid)" 2>/dev/null || true
      [ -f .dev/$s.pid ] && kill "$(cat .dev/$s.pid)" 2>/dev/null || true
      rm -f .dev/$s.pid
    done
    pkill -f "tga-bff|bff/tga" 2>/dev/null || true
    docker stop $PG >/dev/null 2>&1 || true
    if [ "$1" = reset ]; then docker rm $PG >/dev/null 2>&1 || true; docker volume rm tga-local-pgdata >/dev/null 2>&1 || true; fi
    echo "parado."
    ;;
esac
