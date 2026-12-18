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

CREATE INDEX IF NOT EXISTS games_platforms_idx ON games USING GIN (platforms);
CREATE INDEX IF NOT EXISTS games_accounts_idx ON games USING GIN (accounts);
