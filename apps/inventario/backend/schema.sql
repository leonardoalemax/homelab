-- a view depende de games: sai antes de qualquer migração e volta no fim
DROP VIEW IF EXISTS games_view;

-- search_key: texto "minificado" das buscas, igual ao searchKey do Go: sem
-- acento, minúsculo, todo caractere especial (":", "-", "™"…) vira espaço e
-- espaços repetidos viram um. "Need for Speed™ Unbound" = "need for speed unbound".
CREATE OR REPLACE FUNCTION search_key(t text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
    SELECT btrim(regexp_replace(
        translate(lower(coalesce(t, '')),
                  'áàâãäåéèêëíìîïóòôõöúùûüçñýÿ',
                  'aaaaaaeeeeiiiiooooouuuucnyy'),
        '[^[:alnum:]]+', ' ', 'g'))
$$;

CREATE TABLE IF NOT EXISTS accounts (
    id          BIGSERIAL PRIMARY KEY,
    name        TEXT NOT NULL UNIQUE,
    platform    TEXT NOT NULL DEFAULT '',
    email       TEXT NOT NULL DEFAULT '',
    notes       TEXT NOT NULL DEFAULT '',
    is_primary  BOOLEAN NOT NULL DEFAULT FALSE,
    avatar_url  TEXT,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS consoles (
    id                    BIGSERIAL PRIMARY KEY,
    name                  TEXT NOT NULL UNIQUE,
    image_url             TEXT,
    device                TEXT NOT NULL DEFAULT '',
    serial                TEXT NOT NULL DEFAULT '',
    console_users         TEXT[] NOT NULL DEFAULT '{}',
    accounts              TEXT[] NOT NULL DEFAULT '{}',
    shares_virtual_cards  BOOLEAN NOT NULL DEFAULT FALSE,
    last_update           TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS subscriptions (
    id               BIGSERIAL PRIMARY KEY,
    account          TEXT NOT NULL,
    image_url        TEXT,
    service          TEXT NOT NULL,
    plan             TEXT NOT NULL DEFAULT '',
    expires_at       TIMESTAMPTZ,
    auto_renew       BOOLEAN NOT NULL DEFAULT FALSE,
    cancel_deadline  TIMESTAMPTZ,
    price            NUMERIC(10,2),
    period           TEXT NOT NULL DEFAULT '',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (account, service)
);

CREATE TABLE IF NOT EXISTS games (
    id             BIGSERIAL PRIMARY KEY,
    title          TEXT NOT NULL,
    cover_url      TEXT,
    type           TEXT NOT NULL DEFAULT 'Digital',
    modality       TEXT NOT NULL DEFAULT 'Licença',
    store          TEXT NOT NULL DEFAULT '',
    platforms      TEXT[] NOT NULL DEFAULT '{}',
    hours_to_beat  NUMERIC(7,1),
    installed      BOOLEAN NOT NULL DEFAULT FALSE,
    finished       BOOLEAN NOT NULL DEFAULT FALSE,
    accounts       TEXT[] NOT NULL DEFAULT '{}',
    notes          TEXT NOT NULL DEFAULT '',
    created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (title, store)
);

-- adicionadas depois da primeira versão (o schema roda a cada subida)
-- a mesma loja pode ter o jogo duas vezes: comprado e no Game Pass (assinatura)
ALTER TABLE games DROP CONSTRAINT IF EXISTS games_title_store_key;
CREATE UNIQUE INDEX IF NOT EXISTS games_title_store_sub_key ON games (title, store, (modality = 'Game Pass'));
ALTER TABLE games ADD COLUMN IF NOT EXISTS abandoned BOOLEAN NOT NULL DEFAULT FALSE;
-- backlog: os jogos que você pretende jogar. Substituiu "hidden" (escondido):
-- quem não estava escondido entra no backlog, uma vez só.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
               WHERE table_schema = current_schema() AND table_name = 'games' AND column_name = 'hidden') THEN
        ALTER TABLE games ADD COLUMN IF NOT EXISTS backlog BOOLEAN NOT NULL DEFAULT FALSE;
        UPDATE games SET backlog = NOT hidden;
        ALTER TABLE games DROP COLUMN hidden;
    END IF;
END $$;
ALTER TABLE games ADD COLUMN IF NOT EXISTS backlog   BOOLEAN NOT NULL DEFAULT FALSE;
-- auto_sync: a cópia veio de um sync (extensão, Steam, Game Pass) e os syncs
-- podem atualizá-la e removê-la. Falso = cadastrada à mão: só você mexe nela.
-- Na primeira vez, as cópias digitais das lojas que têm sync viram automáticas
-- e o resto (mídia física, outras lojas) fica manual.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_schema = current_schema() AND table_name = 'games' AND column_name = 'auto_sync') THEN
        ALTER TABLE games ADD COLUMN auto_sync BOOLEAN NOT NULL DEFAULT FALSE;
        UPDATE games SET auto_sync = TRUE
        WHERE type = 'Digital' AND store IN ('PlayStation Store', 'Nintendo eShop', 'Microsoft Store', 'Xbox Store', 'Steam');
    END IF;
END $$;
-- external_ids: ids do jogo na loja de origem, com prefixo da fonte, gravados
-- pelos syncs: psn:CUSA12345 / psn:PPSA01234 (title id), psnp:UP0001-CUSA…
-- (produto da PS Store), ms:9NBLGGH4R315 (Microsoft Store/Xbox), steam:570.
-- A ligação automática com o IGDB procura primeiro por eles (external_games).
ALTER TABLE games ADD COLUMN IF NOT EXISTS external_ids TEXT[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS games_external_ids_idx ON games USING gin (external_ids);
-- sync de tempo pra terminar (IGDB): id casado e quando foi consultado
ALTER TABLE games ADD COLUMN IF NOT EXISTS igdb_id        BIGINT;
ALTER TABLE games ADD COLUMN IF NOT EXISTS ttb_checked_at TIMESTAMPTZ;
-- titles: um jogo só por id do IGDB, com os dados de lá em cache na própria
-- linha (cada id é buscado no IGDB uma vez só e servido daqui; o backlog
-- continua mostrando título, capa e ano se o IGDB cair). As cópias das
-- bibliotecas (games) e os troféus/conquistas de cada plataforma apontam para
-- ele por title_id. Linha com fetched_at nulo ainda não foi buscada no IGDB.
CREATE TABLE IF NOT EXISTS titles (
    id                BIGSERIAL PRIMARY KEY,
    igdb_id           BIGINT NOT NULL UNIQUE,
    name              TEXT NOT NULL DEFAULT '',
    url               TEXT,
    cover_url         TEXT,
    release_date      DATE,
    platforms         TEXT[] NOT NULL DEFAULT '{}',
    parent_id         BIGINT,               -- id no IGDB do jogo principal de edições/versões
    hours             NUMERIC(7,1),         -- tempo "normal" (ou do jogo principal)
    hours_from_parent BOOLEAN NOT NULL DEFAULT FALSE,
    fetched_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS titles_name_idx ON titles (lower(name));

-- versão anterior: cache separado em igdb_games (id = id do IGDB)
DO $$
BEGIN
    IF to_regclass('igdb_games') IS NOT NULL THEN
        INSERT INTO titles (igdb_id, name, url, cover_url, release_date, platforms, parent_id, hours, hours_from_parent, fetched_at)
        SELECT id, name, url, cover_url, release_date, platforms, parent_id, hours, hours_from_parent, fetched_at FROM igdb_games
        ON CONFLICT (igdb_id) DO NOTHING;
        DROP TABLE igdb_games;
    END IF;
END $$;

-- games.igdb_id continua sendo o jeito de ligar uma cópia (formulário, sync
-- de tempos, modal do IGDB); o gatilho mantém title_id apontando pro título
-- desse id, criando a linha do título se ainda não existir.
ALTER TABLE games ADD COLUMN IF NOT EXISTS title_id BIGINT REFERENCES titles(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS games_title_idx ON games (title_id);
CREATE OR REPLACE FUNCTION games_title_sync() RETURNS trigger AS $$
BEGIN
    IF NEW.igdb_id IS NULL THEN
        NEW.title_id := NULL;
    ELSE
        INSERT INTO titles (igdb_id) VALUES (NEW.igdb_id) ON CONFLICT (igdb_id) DO NOTHING;
        SELECT id INTO NEW.title_id FROM titles WHERE igdb_id = NEW.igdb_id;
    END IF;
    RETURN NEW;
END $$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS games_title_sync ON games;
CREATE TRIGGER games_title_sync BEFORE INSERT OR UPDATE OF igdb_id, title_id ON games
    FOR EACH ROW EXECUTE FUNCTION games_title_sync();
-- cópias ligadas antes do gatilho existir
INSERT INTO titles (igdb_id) SELECT DISTINCT igdb_id FROM games WHERE igdb_id IS NOT NULL ON CONFLICT (igdb_id) DO NOTHING;
UPDATE games g SET title_id = t.id FROM titles t
WHERE t.igdb_id = g.igdb_id AND g.title_id IS DISTINCT FROM t.id;

-- versão anterior guardava esses dados direto em games
DROP TRIGGER IF EXISTS games_igdb_changed ON games;
DROP FUNCTION IF EXISTS games_igdb_changed();
ALTER TABLE games DROP COLUMN IF EXISTS igdb_name;
ALTER TABLE games DROP COLUMN IF EXISTS igdb_url;
ALTER TABLE games DROP COLUMN IF EXISTS release_date;

CREATE INDEX IF NOT EXISTS games_platforms_idx ON games USING GIN (platforms);
CREATE INDEX IF NOT EXISTS games_accounts_idx ON games USING GIN (accounts);

-- jogos do Xbox: a loja era "Microsoft Store", agora é "Xbox Store". Se a
-- mesma cópia já existe na Xbox Store, junta contas, consoles e marcações nela.
UPDATE games x SET
    accounts  = ARRAY(SELECT DISTINCT unnest(x.accounts || m.accounts)),
    platforms = ARRAY(SELECT DISTINCT unnest(x.platforms || m.platforms)),
    installed = x.installed OR m.installed,
    finished  = x.finished OR m.finished,
    abandoned = x.abandoned OR m.abandoned,
    backlog   = x.backlog OR m.backlog,
    auto_sync = x.auto_sync AND m.auto_sync,
    notes     = concat_ws(E'\n', nullif(x.notes, ''), nullif(m.notes, '')),
    updated_at = now()
FROM games m
WHERE m.store = 'Microsoft Store' AND x.store = 'Xbox Store' AND m.title = x.title
  AND (m.modality = 'Game Pass') = (x.modality = 'Game Pass');
DELETE FROM games m USING games x
WHERE m.store = 'Microsoft Store' AND x.store = 'Xbox Store' AND m.title = x.title
  AND (m.modality = 'Game Pass') = (x.modality = 'Game Pass');
UPDATE games SET store = 'Xbox Store', updated_at = now() WHERE store = 'Microsoft Store';

-- Catálogo do Game Pass (sync em POST /api/sync/gamepass, listas públicas da
-- Microsoft). Uma linha por produto da Microsoft Store; o que sai do catálogo
-- ganha removed_at e some da lista. leaving_at só vem para os jogos da lista
-- "Saindo em breve" (nos outros a data do catálogo é contrato, não saída: TBD).
CREATE TABLE IF NOT EXISTS gamepass_games (
    product_id     TEXT PRIMARY KEY,
    name           TEXT NOT NULL,
    cover_url      TEXT,
    store_url      TEXT NOT NULL DEFAULT '',
    pc             BOOLEAN NOT NULL DEFAULT FALSE,  -- no PC Game Pass
    console        BOOLEAN NOT NULL DEFAULT FALSE,  -- no Game Pass de console
    leaving_at     DATE,
    game_id        BIGINT REFERENCES games(id) ON DELETE SET NULL,  -- cópia "Game Pass" na coleção
    first_seen_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
    seen_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
    removed_at     TIMESTAMPTZ
);
ALTER TABLE gamepass_games ADD COLUMN IF NOT EXISTS owned_id BIGINT REFERENCES games(id) ON DELETE SET NULL;  -- cópia comprada
CREATE INDEX IF NOT EXISTS gamepass_games_game_idx ON gamepass_games (game_id);

-- games_view: o jogo com os dados do IGDB ligado; é o que a API lê. Ela é
-- apagada no começo deste arquivo e recriada aqui, porque "g.*" muda quando
-- games ganha ou perde colunas. gamepass_leaving_at: data de saída do Game
-- Pass, só nas cópias de assinatura (Game Pass) ainda no catálogo.
CREATE VIEW games_view AS
SELECT g.*,
       nullif(t.name, '') AS igdb_name,
       t.url              AS igdb_url,
       t.cover_url        AS igdb_cover_url,
       t.release_date     AS release_date,
       (SELECT min(gp.leaving_at) FROM gamepass_games gp
         WHERE gp.game_id = g.id AND gp.removed_at IS NULL AND g.modality = 'Game Pass') AS gamepass_leaving_at
FROM games g
LEFT JOIN titles t ON t.id = g.title_id;

-- Troféus da PSN (sync em POST /api/sync/trophies). Uma linha por conta com
-- o resumo (nível e contagem) e uma por jogo com troféus da conta.
CREATE TABLE IF NOT EXISTS psn_trophy_accounts (
    account       TEXT PRIMARY KEY,        -- = accounts.name (onlineId da PSN)
    account_id    TEXT NOT NULL DEFAULT '',
    avatar_url    TEXT,
    trophy_level  INT NOT NULL DEFAULT 0,
    progress      INT NOT NULL DEFAULT 0,  -- % até o próximo nível
    tier          INT NOT NULL DEFAULT 0,
    platinum      INT NOT NULL DEFAULT 0,
    gold          INT NOT NULL DEFAULT 0,
    silver        INT NOT NULL DEFAULT 0,
    bronze        INT NOT NULL DEFAULT 0,
    synced_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS psn_trophy_titles (
    account              TEXT NOT NULL,
    np_communication_id  TEXT NOT NULL,
    np_service_name      TEXT NOT NULL DEFAULT 'trophy',
    name                 TEXT NOT NULL,
    icon_url             TEXT,
    platforms            TEXT[] NOT NULL DEFAULT '{}',
    progress             INT NOT NULL DEFAULT 0,
    defined_platinum     INT NOT NULL DEFAULT 0,
    defined_gold         INT NOT NULL DEFAULT 0,
    defined_silver       INT NOT NULL DEFAULT 0,
    defined_bronze       INT NOT NULL DEFAULT 0,
    earned_platinum      INT NOT NULL DEFAULT 0,
    earned_gold          INT NOT NULL DEFAULT 0,
    earned_silver        INT NOT NULL DEFAULT 0,
    earned_bronze        INT NOT NULL DEFAULT 0,
    last_updated         TIMESTAMPTZ,
    PRIMARY KEY (account, np_communication_id)
);
CREATE INDEX IF NOT EXISTS psn_trophy_titles_updated_idx ON psn_trophy_titles (last_updated DESC);

-- Conquistas da Steam (sync em POST /api/sync/achievements): resumo por conta
-- e uma linha por jogo jogado que tem conquistas.
CREATE TABLE IF NOT EXISTS steam_achievement_accounts (
    account        TEXT PRIMARY KEY,        -- = accounts.name (nome do perfil Steam)
    steam_id       TEXT NOT NULL,
    avatar_url     TEXT,
    steam_level    INT NOT NULL DEFAULT 0,
    achievements   INT NOT NULL DEFAULT 0,  -- desbloqueadas, somando todos os jogos
    perfect_games  INT NOT NULL DEFAULT 0,  -- jogos com 100%
    synced_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS steam_achievement_titles (
    account           TEXT NOT NULL,
    app_id            INT NOT NULL,
    name              TEXT NOT NULL,
    icon_url          TEXT,
    achieved          INT NOT NULL DEFAULT 0,
    total             INT NOT NULL DEFAULT 0,
    playtime_minutes  INT NOT NULL DEFAULT 0,
    last_unlocked     TIMESTAMPTZ,
    PRIMARY KEY (account, app_id)
);

-- sync em lotes: cada jogo marca quando foi lido; no fim do sync somem os
-- que não vieram (jogo escondido, sem mais conquistas…)
ALTER TABLE psn_trophy_titles ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE steam_achievement_titles ADD COLUMN IF NOT EXISTS synced_at TIMESTAMPTZ NOT NULL DEFAULT now();

-- Conquistas do Xbox: a extensão do Chrome lê de xbox.com (com a sessão do
-- navegador) e manda em lotes para POST /api/import/xbox-achievements.
CREATE TABLE IF NOT EXISTS xbox_achievement_accounts (
    account        TEXT PRIMARY KEY,        -- = accounts.name (gamertag)
    xuid           TEXT NOT NULL DEFAULT '',
    avatar_url     TEXT,
    gamerscore     INT NOT NULL DEFAULT 0,
    achievements   INT NOT NULL DEFAULT 0,  -- desbloqueadas, somando todos os jogos
    perfect_games  INT NOT NULL DEFAULT 0,
    synced_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS xbox_achievement_titles (
    account           TEXT NOT NULL,
    title_id          TEXT NOT NULL,
    name              TEXT NOT NULL,
    icon_url          TEXT,
    platforms         TEXT[] NOT NULL DEFAULT '{}',
    achieved          INT NOT NULL DEFAULT 0,
    total             INT NOT NULL DEFAULT 0,
    gamerscore        INT NOT NULL DEFAULT 0,
    gamerscore_total  INT NOT NULL DEFAULT 0,
    progress          INT NOT NULL DEFAULT 0,
    last_played       TIMESTAMPTZ,
    synced_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (account, title_id)
);
-- Xbox: o perfil não traz a data em que cada jogo foi jogado, só a ordem (mais
-- recente primeiro); recent_rank guarda essa posição
ALTER TABLE xbox_achievement_titles ADD COLUMN IF NOT EXISTS recent_rank INT;

-- Troféus e conquistas ligados ao título (jogo do IGDB) por title_ref (no Xbox
-- title_id já é o id do jogo lá): o sync liga sozinho
-- (Steam pelo app id, PSN/Xbox pelo nome, senão busca no IGDB) e a página do
-- jogo permite ligar à mão. title_checked_at: já tentou ligar sozinho; não
-- tenta de novo (só à mão). title_manual: ligação feita à mão, o automático
-- não mexe.
ALTER TABLE psn_trophy_titles        ADD COLUMN IF NOT EXISTS title_ref BIGINT REFERENCES titles(id) ON DELETE SET NULL;
ALTER TABLE steam_achievement_titles ADD COLUMN IF NOT EXISTS title_ref BIGINT REFERENCES titles(id) ON DELETE SET NULL;
ALTER TABLE xbox_achievement_titles  ADD COLUMN IF NOT EXISTS title_ref BIGINT REFERENCES titles(id) ON DELETE SET NULL;
ALTER TABLE psn_trophy_titles        ADD COLUMN IF NOT EXISTS title_checked_at TIMESTAMPTZ;
ALTER TABLE steam_achievement_titles ADD COLUMN IF NOT EXISTS title_checked_at TIMESTAMPTZ;
ALTER TABLE xbox_achievement_titles  ADD COLUMN IF NOT EXISTS title_checked_at TIMESTAMPTZ;
ALTER TABLE psn_trophy_titles        ADD COLUMN IF NOT EXISTS title_manual BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE steam_achievement_titles ADD COLUMN IF NOT EXISTS title_manual BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE xbox_achievement_titles  ADD COLUMN IF NOT EXISTS title_manual BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS psn_trophy_titles_title_ref_idx ON psn_trophy_titles (title_ref);
CREATE INDEX IF NOT EXISTS steam_achievement_titles_title_ref_idx ON steam_achievement_titles (title_ref);
CREATE INDEX IF NOT EXISTS xbox_achievement_titles_title_ref_idx ON xbox_achievement_titles (title_ref);

-- ids externos dos jogos de troféus/conquistas, para a ligação automática:
-- Xbox: produto da Microsoft Store (a extensão manda); PSN: o title id
-- (CUSA/PPSA) de cada NPWR, perguntado à PSN a partir dos title ids das cópias
-- da coleção (np_communication_id nulo = a PSN não tem troféus para ele).
ALTER TABLE xbox_achievement_titles ADD COLUMN IF NOT EXISTS product_id TEXT NOT NULL DEFAULT '';
CREATE TABLE IF NOT EXISTS psn_np_title_ids (
    account              TEXT NOT NULL,
    np_title_id          TEXT NOT NULL,  -- CUSA12345 (sem o _00)
    np_communication_id  TEXT,
    checked_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (account, np_title_id)
);
CREATE INDEX IF NOT EXISTS psn_np_title_ids_comm_idx ON psn_np_title_ids (account, np_communication_id);
