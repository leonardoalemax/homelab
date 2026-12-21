# Inventário de jogos — API

Base: `https://inventario-api.alemax.dev.br/api` (na rede local: `http://192.168.0.200:8079/api`).
Todas as respostas são JSON. Toda requisição exige a chave, leitura inclusive
(só esta doc e `/healthz` são abertas):

    Authorization: Bearer <API_KEY>     (ou X-API-Key: <API_KEY>)

Datas usam RFC 3339 com fuso, ex.: `2027-09-08T14:51:00-03:00`.
Listas (`platforms`, `accounts`, `console_users`) são arrays de strings.

## Recursos

| Recurso          | Chave natural (usada no upsert) |
|------------------|----------------------------------|
| `games`          | `title` + `store`                |
| `accounts`       | `name`                           |
| `consoles`       | `name`                           |
| `subscriptions`  | `account` + `service`            |

Para cada recurso:

    GET    /api/{recurso}              lista
    POST   /api/{recurso}              cria (409 se a chave natural já existe)
    POST   /api/{recurso}/upsert       cria ou atualiza pela chave natural; aceita objeto ou lista
    GET    /api/{recurso}/{id}
    PUT    /api/{recurso}/{id}         substitui o registro inteiro
    PATCH  /api/{recurso}/{id}         altera só os campos enviados
    DELETE /api/{recurso}/{id}

**Para a IA, prefira `POST /api/{recurso}/upsert`.** Num registro que já existe,
só os campos enviados mudam; os outros ficam como estão. Uma lista é gravada numa
transação: se um item falhar, nada é gravado e o erro diz qual índice falhou.

## Campos

### games
| Campo           | Tipo       | Valores usados hoje |
|-----------------|------------|---------------------|
| `title`         | string*    | |
| `store`         | string*    | `PlayStation Store`, `Nintendo eShop`, `Xbox Store`, `Steam` |
| `cover_url`     | string     | URL da capa |
| `type`          | string     | `Digital` (padrão), `Físico` |
| `modality`      | string     | `Licença` (padrão), `Free to play`, `Demo`, `Game Pass` |
| `platforms`     | string[]   | `PS4`, `PS5`, `Switch`, `Switch 2` |
| `hours_to_beat` | number     | horas pra terminar (HowLongToBeat, história principal) |
| `auto_sync`     | bool       | `true` = veio de um sync (extensão, Steam, Game Pass): os syncs atualizam e removem. `false` (padrão ao criar pela API/tela) = cadastro manual: nenhum sync mexe, nem o de tempos do IGDB; o import devolve em `manual` |
| `external_ids`  | string[]   | ids na loja, com prefixo: `psn:CUSA12345`/`psn:PPSA…` (title id), `psnp:UP0001-CUSA…` (produto PS Store), `ms:9NBLGGH4R315` (Microsoft Store/Xbox), `steam:570`. Gravados pelos syncs (somam); a ligação automática com o IGDB procura primeiro por eles (`external_games` do IGDB) e só depois pelo título. Troféus PSN herdam a ligação da cópia com o mesmo CUSA (a PSN diz o NPWR de cada CUSA), conquistas do Xbox usam o `product_id` |
| `installed`     | bool       | |
| `finished`      | bool       | |
| `abandoned`     | bool       | desistiu de jogar; não conta como pendente nas estatísticas |
| `backlog`       | bool       | no backlog (jogos que você pretende jogar); só eles entram nas estatísticas. Padrão `false` |
| `igdb_id`       | number     | jogo no IGDB usado pelo sync de tempos; corrija aqui um casamento errado |
| `ttb_checked_at`| data       | só leitura: quando o sync de tempos consultou este jogo |
| `igdb_name`     | string     | só leitura: nome do jogo ligado no IGDB (o backlog mostra este no lugar do título) |
| `igdb_url`      | string     | só leitura: página do jogo ligado no IGDB |
| `igdb_cover_url`| string     | só leitura: capa do jogo ligado no IGDB |
| `release_date`  | data       | só leitura: primeiro lançamento segundo o IGDB |
| `title_id`      | number     | só leitura: o jogo único (`titles`) do `igdb_id`; o banco mantém sozinho. Página do front: `/jogo/{title_id}` |

Os campos `igdb_*` e `release_date` vêm da tabela `titles` (um jogo único por id do
IGDB, com os dados de lá em cache): cada jogo do IGDB é baixado uma vez só (pelo sync,
pela busca ou pela ligação) e servido de lá, então continuam aparecendo se o IGDB cair.
As cópias (`games`) apontam para o título por `title_id`, e os troféus/conquistas de
PSN, Steam e Xbox por `title_ref`. Jogo sem IGDB não tem título: aparece com os dados
da loja (coleção) ou do troféu (página de troféus).
| `accounts`      | string[]   | nomes de `accounts` que têm a licença |
| `notes`         | string     | |

Filtros de `GET /api/games`: `q` (título contém), `platform`, `store`, `modality`,
`type`, `account`, `finished=true|false`, `installed=true|false`, `abandoned=true|false`.
`igdb=true|false` (ligado ou não ao IGDB). Sem filtro vem a **coleção** inteira; `backlog=true` traz só o backlog e
`backlog=false` só o que está fora dele.
Repita o parâmetro para vários valores: `platform=PS4&platform=PS5` traz jogos de
PS4 **ou** PS5; filtros diferentes se somam (E).

Ordenação: `sort=<coluna>` crescente ou `sort=-<coluna>` decrescente, com
`title` (padrão), `hours`, `platforms`, `modality`, `store`, `type`, `accounts`,
`installed`, `finished`, `abandoned`, `backlog`, `release`, `updated`, `created`. Ex.: `sort=-hours` (mais longos primeiro).

### accounts
`name`*, `platform` (`Nintendo`, `PSN`), `email`, `notes`, `is_primary` (bool), `avatar_url`.

### consoles
`name`*, `device` (ex.: `Nintendo Switch 2`, `PlayStation 5`), `serial`, `image_url`,
`console_users` (string[]), `accounts` (string[]), `shares_virtual_cards` (bool),
`last_update` (data).

### subscriptions
`account`*, `service`*, `plan`, `image_url`, `expires_at` (data), `auto_renew` (bool),
`cancel_deadline` (data), `price` (number, em R$), `period` (ex.: `365 dias`).
Filtro: `account`.

## Outros

    GET  /api/stats    resumo (igual à aba dashboard): totais só de "Licença", por plataforma, modalidade e conta.
                       Itens ligados ao mesmo jogo do IGDB contam como um jogo (status somado, como no backlog).
                       Só jogos do backlog ("collection" e "not_in_backlog" dão o tamanho da coleção
                       e quantos estão fora do backlog); abandonados não entram em "remaining" nem nas horas
    GET  /api/meta     valores distintos já usados (plataformas, lojas, contas...)
    POST /api/import   {"accounts":[...],"consoles":[...],"subscriptions":[...],"games":[...]} — upsert de tudo
    POST /api/import/steam   importa a biblioteca da Steam (STEAM_API_KEY + STEAM_IDS no servidor, ou
                       corpo {"steam_ids":["7656119..."]}). Jogos entram com store "Steam" e console "PC";
                       não mexe em terminado/abandonado/backlog/horas e soma a conta à lista do jogo.
                       Com o IGDB configurado, dispara o sync de tempos em seguida
    GET  /api/igdb/search?q=título   candidatos no IGDB (q só com dígitos busca pelo id):
                       {"results": [{id, name, url, cover_url, platforms, release_date, hours, hours_from_parent}],
                        "offline": false}. Com o IGDB fora do ar, procura no cache e responde "offline": true
    POST /api/games/bulk   {"ids": [1, 2], "action": "delete" | "backlog" | "unbacklog"} — ação em lote
                       (numa transação): apaga os jogos, põe ou tira do backlog. Responde {action, affected}
    GET  /api/titles/{id}   jogo único: {title: {id, igdb_id, name, url, cover_url, release_date, platforms,
                       hours, ...}, copies: [games], psn: [troféus], steam: [conquistas], xbox: [conquistas]}
    GET  /api/trophy-links?q=nome[&platform=psn|steam|xbox][&unlinked=true]   jogos de troféus/conquistas
                       de todas as contas, para ligar à mão: [{platform, account, key, name, icon_url,
                       title_ref, title_manual}] (key = np_communication_id, app_id ou title_id do Xbox)
    PUT  /api/trophy-links   {"platform", "account", "key", "title_id": 12 | null} liga/desliga à mão
                       (fica marcado como manual: a ligação automática não mexe mais)
    POST /api/sync/title-links   liga em segundo plano os troféus/conquistas sem título: pelo nome
                       (títulos, cópias, troféus já ligados), Steam pelo app id nos ids externos do IGDB,
                       senão busca no IGDB (uma vez por jogo). Roda sozinho no fim dos syncs de PSN,
                       Steam e do último lote do Xbox. GET no mesmo caminho: {running, checked, linked, error}
    PUT  /api/games/{id}/igdb   {"igdb_id": 1234} liga o jogo (troca as horas pelas do IGDB, se ele tiver;
                       usa o cache e só consulta o IGDB se o jogo não estiver lá); {"igdb_id": null} desliga
    POST /api/import/library   importa uma biblioteca já lida de uma loja (usado pela extensão do Chrome):
                       {"store": "PlayStation Store", "account": "leonardoalemax", "account_platform": "PSN",
                        "avatar_url": "...", "games": [{"title": "...", "platforms": ["PS5"],
                        "modality": "Demo", "cover_url": "..."}]}
                       cria a conta se não existir; jogo novo entra com esses dados; jogo existente (mesmo título
                       normalizado na loja: sem ™, acento, caixa ou sufixos de edição) só ganha a conta, o console
                       e a capa se faltar. Com o IGDB configurado e jogos novos, dispara o sync de tempos
    POST /api/import/library/remove   tira uma conta de jogos de uma loja (a extensão usa para os jogos da
                       conta que não estão em nenhuma lista de compras): {"store", "account", "titles": [...]}.
                       Jogo que fica sem conta e sem nada marcado à mão (terminado, abandonado, backlog,
                       instalado, observação) é apagado; os outros só perdem a conta.
                       Resposta: {account, store, unlinked, deleted, not_found}
    POST /api/sync/ttb[?retry=true]   preenche hours_to_beat pelo IGDB (tempo "normal") nos jogos sem
                       horas, exceto demos, e liga ao IGDB (pelo título) os que já têm horas mas não têm ligação; no fim
                       baixa pro cache os jogos do IGDB ligados que ainda não estão lá.
                       Roda em segundo plano (202); nunca sobrescreve horas existentes.
                       retry=true reconsulta os que o IGDB não tinha
    GET  /api/sync/ttb progresso/resultado do último sync: running, done/total, updated, linked, cached, matched, not_found
    POST /api/sync/trophies   dispara em segundo plano (202) o sync dos troféus da PSN de cada conta em
                       PSN_NPSSO (um NPSSO por conta): nível, contagem por tipo e os jogos com troféus,
                       gravados em lotes de 100 (uma página da PSN por vez). Cria/atualiza a conta (onlineId,
                       plataforma "PSN", avatar). 409 se já houver um rodando
    GET  /api/sync/trophies   progresso/resultado do último sync: running, account (a atual), accounts_done/
                       accounts_total, games_done/games_total (da conta atual), saved (jogos gravados),
                       accounts: [{account, games, level}], errors: ["conta: motivo"], error (nenhuma deu certo).
                       Uma conta com erro (ex.: NPSSO vencido) não impede as outras; o que já foi gravado fica
    GET  /api/trophies[?account=nome]   {accounts: [{account, trophy_level, progress, tier, platinum, gold,
                       silver, bronze, games, synced_at, avatar_url}], titles: [{account, name, icon_url,
                       platforms, progress, defined_*/earned_* (platinum, gold, silver, bronze),
                       last_updated, np_communication_id}]}, jogos mais recentes primeiro
    POST /api/sync/achievements   dispara em segundo plano (202) o sync das conquistas da Steam de cada conta
                       em STEAM_IDS (mesma STEAM_API_KEY da importação): nível Steam e, por jogo já jogado que
                       tem conquistas, desbloqueadas/total e a data da última. Uma chamada à Steam por jogo
                       (8 em paralelo), gravadas em lotes de 25. Jogo em que a Steam falha (5xx/429) é tentado
                       de novo e, se continuar, fica com o dado anterior (aparece em errors). 409 se já roda.
                       O perfil precisa de "Detalhes de jogos" públicos
    GET  /api/sync/achievements   progresso/resultado, no mesmo formato de GET /api/sync/trophies
                       (accounts traz também achievements)
    GET  /api/achievements[?account=nome]   {accounts: [{account, steam_id, avatar_url, steam_level,
                       achievements, perfect_games, games, synced_at}], titles: [{account, app_id, name,
                       icon_url, achieved, total, playtime_minutes, last_unlocked}]}, mais recentes primeiro
    POST /api/import/xbox-achievements   um lote de conquistas do Xbox (quem manda é a extensão do Chrome):
                       {account, xuid, avatar_url, gamerscore?, started_at, final, titles: [{title_id, name,
                       icon_url, platforms, achieved, total, gamerscore, gamerscore_total, progress,
                       last_played, rank}]}. Todos os lotes de uma leitura usam o mesmo started_at; o lote
                       com final=true apaga os jogos da conta que não vieram (synced_at < started_at).
                       gamerscore ausente mantém o valor salvo; rank é a posição na lista do Xbox (0 = mais recente)
    GET  /api/xbox-achievements[?account=nome]   {accounts: [{account, xuid, avatar_url, gamerscore,
                       achievements, perfect_games, games, synced_at}], titles: [{account, title_id, name,
                       icon_url, platforms, achieved, total, gamerscore, gamerscore_total, progress,
                       last_played, recent_rank}]}, mais recentes primeiro
    GET  /api/igdb-links[?source=games|psn|steam|xbox][&q=nome][&linked=true|false]   todas as fontes de
                       jogo e a ligação com o IGDB: {rows: [{source, source_label, account, key (id na fonte:
                       cópia, NPWR…, app id, title id), name, image_url, platforms, manual, title_id, igdb_id,
                       igdb_name, igdb_cover_url, igdb_url, igdb_release_date}], counts: {fonte: {total, linked}}}.
                       Sem ligação primeiro; counts considera só q
    PUT  /api/igdb-links   {source, account, key, igdb_id|null} liga/desliga qualquer fonte. Cópia (games):
                       igdb_id e tempo do IGDB; troféus/conquistas: title_ref (título criado do cache/IGDB),
                       marcado como manual
    GET  /api/gamepass  catálogo do Game Pass no Brasil: {games: [{product_id, name, cover_url, store_url, pc,
                       console, leaving_at, game_id, first_seen_at, seen_at}], subscription, synced_at}.
                       Saindo primeiro. leaving_at só nos jogos da lista "Saindo em breve" (null = TBD);
                       game_id = cópia "Game Pass" na coleção; owned_id = cópia comprada do mesmo jogo.
                       Cópias de assinatura e compradas são separadas: a chave de games é título + loja +
                       (modalidade = "Game Pass"), então um jogo comprado e no Game Pass tem as duas
    POST /api/sync/gamepass   atualiza o catálogo em segundo plano (202; 409 se já roda; GET = resultado:
                       {running, games, leaving, library: {account, plan, added, removed}}). Lê as listas
                       públicas da Microsoft (PC, console, saindo em breve) e o catálogo da loja. Com uma
                       assinatura "Xbox Game Pass" ativa em subscriptions, os jogos do plano (PC → PC;
                       Ultimate/Premium → PC e console; Essential → nenhum) entram na conta da assinatura,
                       loja Xbox Store, modalidade "Game Pass"; cópias "Game Pass" fora do plano/catálogo
                       saem (como em /import/library/remove); as compradas nunca são tocadas. A extensão dispara este sync ao sincronizar o Xbox.
                       games.gamepass_leaving_at traz a data de saída nas cópias "Game Pass"

## Exemplos

Adicionar ou atualizar um jogo:

    curl -X POST https://inventario-api.alemax.dev.br/api/games/upsert \
      -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
      -d '{"title":"Hades II","store":"Nintendo eShop","platforms":["Switch 2"],"accounts":["leonardobr"],"hours_to_beat":30}'

Marcar como terminado (sem saber o id):

    curl -X POST https://inventario-api.alemax.dev.br/api/games/upsert \
      -H "Authorization: Bearer $API_KEY" -H "Content-Type: application/json" \
      -d '{"title":"Hades II","store":"Nintendo eShop","finished":true}'

Vários de uma vez: mande uma lista `[{...},{...}]` para o mesmo endpoint.
