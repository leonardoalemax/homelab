CREATE TABLE IF NOT EXISTS users (
    id            SERIAL PRIMARY KEY,
    username      TEXT,
    password_hash TEXT,
    role          TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS users_username_lower_idx ON users (lower(username));

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
    id                SERIAL PRIMARY KEY,
    name              TEXT NOT NULL,
    position          INT NOT NULL DEFAULT 0,
    winner_nominee_id INT
);

CREATE TABLE IF NOT EXISTS nominees (
    id          SERIAL PRIMARY KEY,
    category_id INT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    name        TEXT NOT NULL
);

DO $$ BEGIN
    ALTER TABLE categories
        ADD CONSTRAINT categories_winner_fk
        FOREIGN KEY (winner_nominee_id) REFERENCES nominees(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS picks (
    user_id            INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id        INT NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    heart_nominee_id   INT REFERENCES nominees(id) ON DELETE SET NULL,
    predict_nominee_id INT REFERENCES nominees(id) ON DELETE SET NULL,
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, category_id)
);

-- Nome (rótulo) opcional exibido no lugar do username; o admin pode editar.
ALTER TABLE users ADD COLUMN IF NOT EXISTS name TEXT;

-- Peso da categoria: multiplica a pontuação (Game of the Year vale o dobro).
-- O UPDATE só roda na migração que cria a coluna, para não sobrescrever ajustes do admin.
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'categories' AND column_name = 'weight') THEN
        ALTER TABLE categories ADD COLUMN weight INT NOT NULL DEFAULT 1 CHECK (weight BETWEEN 1 AND 5);
        UPDATE categories SET weight = 2 WHERE name = 'Game of the Year';
    END IF;
END $$;

-- ===== Bingo =====
CREATE TABLE IF NOT EXISTS bingo_events (
    id          SERIAL PRIMARY KEY,
    label       TEXT NOT NULL,
    happened    BOOLEAN NOT NULL DEFAULT false,
    happened_at TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Descrição opcional do evento: aparece como tooltip na casa da cartela.
ALTER TABLE bingo_events ADD COLUMN IF NOT EXISTS description TEXT NOT NULL DEFAULT '';
-- Ícone opcional (Font Awesome), no formato "estilo:nome", ex.: solid:trophy, brands:playstation. Aparece na casa da cartela.
ALTER TABLE bingo_events ADD COLUMN IF NOT EXISTS icon TEXT NOT NULL DEFAULT '';

-- A cartela existe desde o pedido, mas só vale (e só mostra o conteúdo) depois de paga (paid_at).
CREATE TABLE IF NOT EXISTS bingo_cards (
    id         SERIAL PRIMARY KEY,
    user_id    INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    paid_at    TIMESTAMPTZ,
    by_admin   BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS bingo_cards_user_idx ON bingo_cards (user_id);
-- Identificador público da cartela (é o que aparece para o usuário e que o admin busca).
ALTER TABLE bingo_cards ADD COLUMN IF NOT EXISTS uuid UUID NOT NULL DEFAULT gen_random_uuid();
CREATE UNIQUE INDEX IF NOT EXISTS bingo_cards_uuid_idx ON bingo_cards (uuid);

CREATE TABLE IF NOT EXISTS bingo_card_items (
    card_id  INT NOT NULL REFERENCES bingo_cards(id) ON DELETE CASCADE,
    position INT NOT NULL CHECK (position BETWEEN 0 AND 24),
    event_id INT NOT NULL REFERENCES bingo_events(id) ON DELETE RESTRICT,
    PRIMARY KEY (card_id, position)
);
CREATE INDEX IF NOT EXISTS bingo_card_items_event_idx ON bingo_card_items (event_id);
-- A célula do meio (posição 12) é o coringa TGA: não tem evento e conta como marcada em toda cartela.
DELETE FROM bingo_card_items WHERE position = 12;

-- Um aviso por cartela e por tipo de linha (não repete se o admin desmarcar e marcar de novo).
CREATE TABLE IF NOT EXISTS bingo_alerts (
    id         SERIAL PRIMARY KEY,
    card_id    INT NOT NULL REFERENCES bingo_cards(id) ON DELETE CASCADE,
    kind       TEXT NOT NULL,
    event_id   INT REFERENCES bingo_events(id) ON DELETE SET NULL,
    notified   BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (card_id, kind)
);

-- Diagonais deixaram de contar como bingo: descarta avisos antigos desse tipo.
DELETE FROM bingo_alerts WHERE kind LIKE 'diag-%';

-- Cadastro aberto: o sistema de convites foi removido. Pessoas que foram convidadas mas
-- nunca criaram conta (sem username/senha, logo sem palpites) não servem mais.
DELETE FROM users WHERE username IS NULL AND password_hash IS NULL AND role = 'user';
DROP TABLE IF EXISTS invite_codes;
DELETE FROM settings WHERE key = 'invite_template';

-- Bolão ativado mediante pagamento: o admin confirma e só então a pessoa palpita e entra
-- no ranking. Quem já estava no bolão quando a coluna foi criada fica ativo.
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                   WHERE table_name = 'users' AND column_name = 'bolao_paid_at') THEN
        ALTER TABLE users ADD COLUMN bolao_paid_at TIMESTAMPTZ;
        UPDATE users SET bolao_paid_at = now() WHERE role = 'user' AND username IS NOT NULL;
    END IF;
END $$;

-- Recuperação de senha: o admin redefine para a senha temporária e a pessoa é obrigada a trocá-la ao entrar.
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT false;
