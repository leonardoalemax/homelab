-- a view depende de games: sai antes de qualquer migração e volta no fim
DROP VIEW IF EXISTS games_view;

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
-- sync de tempo pra terminar (IGDB): id casado e quando foi consultado
ALTER TABLE games ADD COLUMN IF NOT EXISTS igdb_id        BIGINT;
ALTER TABLE games ADD COLUMN IF NOT EXISTS ttb_checked_at TIMESTAMPTZ;
-- Cache dos jogos do IGDB: cada id é buscado no IGDB uma vez só e servido
-- daqui (o backlog continua mostrando título, capa e ano se o IGDB cair).
CREATE TABLE IF NOT EXISTS igdb_games (
    id                BIGINT PRIMARY KEY,
    name              TEXT NOT NULL,
    url               TEXT,
    cover_url         TEXT,
    release_date      DATE,
    platforms         TEXT[] NOT NULL DEFAULT '{}',
    parent_id         BIGINT,               -- jogo principal de edições/versões
    hours             NUMERIC(7,1),         -- tempo "normal" (ou do jogo principal)
    hours_from_parent BOOLEAN NOT NULL DEFAULT FALSE,
    fetched_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS igdb_games_name_idx ON igdb_games (lower(name));

-- versão anterior guardava esses dados direto em games
DROP TRIGGER IF EXISTS games_igdb_changed ON games;
DROP FUNCTION IF EXISTS games_igdb_changed();
ALTER TABLE games DROP COLUMN IF EXISTS igdb_name;
ALTER TABLE games DROP COLUMN IF EXISTS igdb_url;
ALTER TABLE games DROP COLUMN IF EXISTS release_date;

CREATE INDEX IF NOT EXISTS games_platforms_idx ON games USING GIN (platforms);
CREATE INDEX IF NOT EXISTS games_accounts_idx ON games USING GIN (accounts);

-- games_view: o jogo com os dados do IGDB ligado; é o que a API lê. Ela é
-- apagada no começo deste arquivo e recriada aqui, porque "g.*" muda quando
-- games ganha ou perde colunas.
CREATE VIEW games_view AS
SELECT g.*,
       i.name         AS igdb_name,
       i.url          AS igdb_url,
       i.cover_url    AS igdb_cover_url,
       i.release_date AS release_date
FROM games g
LEFT JOIN igdb_games i ON i.id = g.igdb_id;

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
