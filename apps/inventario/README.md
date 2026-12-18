# Inventário de jogos

Substitui a planilha "inventario" (jogos do Switch e da PSN, contas, consoles e
assinaturas). Backend em Go + front em Next.js, dados no Postgres do homelab.

```
apps/inventario/
├── backend/    # API Go (net/http + pgx). Schema em schema.sql, doc da API em API.md
├── frontend/   # Next.js (App Router). /api/* é um proxy pro backend com a API key
└── seed/       # seed.json com os dados da planilha (fora do git: tem e-mails e seriais)
```

| Serviço           | Porta (host) | Notas |
|-------------------|--------------|-------|
| `inventario-api`  | 8079         | API REST. Doc em `GET /api`. Exposta em `inventario-api.${DOMAIN}` |
| `inventario-web`  | 3080         | Front. Exposto em `inventario.${DOMAIN}` pelo nginx |

## Subir

1. No `.env`, defina `INVENTARIO_API_KEY` (qualquer string longa).
2. Copie `seed/seed.json` para `apps/inventario/seed/` no servidor (não vai pelo git).
3. `docker compose up -d --build inventario-api inventario-web`

Na primeira subida a API cria o banco `inventario` (se ainda não existir), aplica o
schema e importa o `seed.json` se a tabela de jogos estiver vazia. Depois disso o
seed é ignorado. Para reimportar por cima (upsert, não apaga nada):

```bash
make inventario-import INVENTARIO_URL=http://<servidor>:8079
```

## Para a IA preencher

Leia `GET http://<servidor>:8079/api` (é o [API.md](backend/API.md)). Resumo:

- `POST /api/games/upsert` cria ou atualiza pelo par `title` + `store`; só os
  campos enviados mudam. Aceita um objeto ou uma lista.
- Escritas exigem `Authorization: Bearer $INVENTARIO_API_KEY`. Leituras são abertas.

## Desenvolvimento

```bash
# backend (precisa de um Postgres; sem Go local, dá pra buildar com docker)
cd backend && DATABASE_URL=postgres://postgres:postgres@localhost:5432/inventario?sslmode=disable ADDR=:8079 go run .

# frontend
cd frontend && npm install
printf 'BACKEND_URL=http://localhost:8079\nAPI_KEY=<key>\n' > .env.local
npm run dev   # http://localhost:3080
```

## Segurança

O front não tem login: quem abre `inventario.${DOMAIN}` consegue editar, porque o
proxy do Next injeta a API key. Se for expor publicamente, ponha autenticação na
frente (ex.: basic auth no nginx) ou deixe só na rede local.
