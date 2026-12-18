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

1. No `.env`, defina `INVENTARIO_API_KEY` (qualquer string longa) e
   `INVENTARIO_WEB_PASSWORD` (login do app; usuário em `INVENTARIO_WEB_USER`, padrão `admin`).
   Sem a chave a API não sobe; sem a senha o app web responde 503.
2. Copie `seed/seed.json` para `apps/inventario/seed/` no servidor (não vai pelo git).
3. `docker compose up -d --build inventario-api inventario-web`

Na primeira subida a API cria o banco `inventario` (se ainda não existir), aplica o
schema e importa o `seed.json` se a tabela de jogos estiver vazia. Depois disso o
seed é ignorado. Para reimportar por cima (upsert, não apaga nada):

```bash
make inventario-import INVENTARIO_URL=http://<servidor>:8079
```

## Steam

A biblioteca da Steam entra pela Web API oficial (botão "Importar da Steam" na
lista de jogos, ou `make inventario-steam INVENTARIO_URL=...`). Precisa de:

1. Uma chave em <https://steamcommunity.com/dev/apikey> → `INVENTARIO_STEAM_API_KEY`.
2. O SteamID64 de cada conta (17 dígitos, aparece em steamid.io) → `INVENTARIO_STEAM_IDS`,
   separados por vírgula.
3. "Detalhes de jogos" públicos na privacidade do perfil Steam; senão a Steam
   devolve a biblioteca vazia e a importação avisa.

Pode rodar quantas vezes quiser: só cria os jogos novos e atualiza conta/console,
sem mexer no que você marcou. A Steam não informa tempo pra terminar (fica vazio),
e jogos free to play que você só jogou não entram.

## PSN e Nintendo (extensão do Chrome)

A pasta [`extension/`](extension/README.md) tem uma extensão que abre uma janela
na Game Library da PSN e nos cartões de jogo virtuais da Nintendo, lê a biblioteca da
conta logada e sincroniza pelo `POST /api/import/library`. Instalação e uso no
README dela.

## Tempo pra terminar (IGDB)

O botão "Buscar tempos (IGDB)" na lista de jogos (ou `make inventario-ttb`)
preenche as horas dos jogos que estão sem, usando o tempo "normal" do IGDB
(equivale à história principal do HowLongToBeat). Precisa de um app gratuito em
<https://dev.twitch.tv/console/apps> → `INVENTARIO_IGDB_CLIENT_ID` e
`INVENTARIO_IGDB_CLIENT_SECRET`.

- Nunca sobrescreve horas que já existem; demos ficam de fora.
- O jogo é casado pelo título (limpando sufixos como "– Nintendo Switch 2 Edition").
  O id casado fica em "IGDB id" no formulário: se estiver errado, troque pelo id
  certo, apague as horas e rode de novo.
- Os que o IGDB não tem não são consultados de novo, a não ser por
  "tentar de novo os sem dado" (`POST /api/sync/ttb?retry=true`).
- Depois de importar da Steam o sync roda sozinho.

## Para a IA preencher

Leia `GET http://<servidor>:8079/api` (é o [API.md](backend/API.md)). Resumo:

- `POST /api/games/upsert` cria ou atualiza pelo par `title` + `store`; só os
  campos enviados mudam. Aceita um objeto ou uma lista.
- Toda requisição exige `Authorization: Bearer $INVENTARIO_API_KEY` (leitura inclusive).

## Desenvolvimento

```bash
# backend (precisa de um Postgres; sem Go local, dá pra buildar com docker)
cd backend && DATABASE_URL=postgres://postgres:postgres@localhost:5432/inventario?sslmode=disable ADDR=:8079 API_KEY=<key> go run .

# frontend
cd frontend && npm install
printf 'BACKEND_URL=http://localhost:8079\nAPI_KEY=<key>\nWEB_PASSWORD=<senha>\n' > .env.local
npm run dev   # http://localhost:3080
```

## Segurança

- API: toda rota exige a chave, exceto `GET /api` (doc) e `/healthz`.
- App web: basic auth (`WEB_USER`/`WEB_PASSWORD`) em todas as páginas e no
  `/api/*` do Next, que é o proxy que injeta a chave. Usa HTTPS via Cloudflare.
