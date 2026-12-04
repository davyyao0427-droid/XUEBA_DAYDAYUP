CREATE TABLE fp.fp_sprite (
    sprite_id    TEXT PRIMARY KEY CHECK (sprite_id ~ '^[0-9a-f]{32}$'),
    user_id      BIGINT NOT NULL CHECK (user_id > 0),
    species_no   INTEGER NOT NULL CHECK (species_no > 0),
    level        INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1),
    xp           BIGINT NOT NULL DEFAULT 0 CHECK (xp >= 0),
    questions    BIGINT NOT NULL DEFAULT 0 CHECK (questions >= 0),
    source_type  TEXT NOT NULL CHECK (source_type IN ('starter','capture','exchange','milestone','event','purchase')),
    source_ref   TEXT NOT NULL CHECK (source_ref <> ''),
    status       TEXT NOT NULL DEFAULT 'normal' CHECK (status IN ('normal','consumed')),
    appearance   TEXT,
    obtained_at  TIMESTAMPTZ NOT NULL,
    UNIQUE (source_type, source_ref),
    UNIQUE (user_id, sprite_id)
);

-- The user-leading index above supports both the owner's collection and this FK.
ALTER TABLE fp.fp_practice_profile
    ADD COLUMN active_sprite TEXT,
    ADD FOREIGN KEY (user_id, active_sprite) REFERENCES fp.fp_sprite (user_id, sprite_id);

CREATE TABLE fp.fp_sprite_dex (
    user_id        BIGINT NOT NULL CHECK (user_id > 0),
    species_no     INTEGER NOT NULL CHECK (species_no > 0),
    first_seen_at  TIMESTAMPTZ NOT NULL,
    first_owned_at TIMESTAMPTZ CHECK (first_owned_at >= first_seen_at),
    PRIMARY KEY (user_id, species_no)
);

-- Normal balls are unlimited. Only advanced and master balls have a balance.
CREATE TABLE fp.fp_ball_balance (
    user_id     BIGINT NOT NULL CHECK (user_id > 0),
    ball_kind   TEXT NOT NULL CHECK (ball_kind IN ('advanced','master')),
    balance     BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
    PRIMARY KEY (user_id, ball_kind)
);

CREATE TABLE fp.fp_asset_ledger (
    id            BIGSERIAL PRIMARY KEY,
    user_id       BIGINT NOT NULL CHECK (user_id > 0),
    idem_key      TEXT NOT NULL CHECK (idem_key <> ''),
    ball_kind     TEXT NOT NULL CHECK (ball_kind IN ('advanced','master')),
    delta         BIGINT NOT NULL CHECK (delta <> 0),
    reason        TEXT NOT NULL CHECK (reason <> ''),
    balance_after BIGINT NOT NULL CHECK (balance_after >= 0),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE (user_id, idem_key)
);

CREATE TABLE fp.fp_capture_pity (
    user_id    BIGINT NOT NULL CHECK (user_id > 0),
    species_no INTEGER NOT NULL CHECK (species_no > 0),
    misses     BIGINT NOT NULL DEFAULT 0 CHECK (misses >= 0),
    PRIMARY KEY (user_id, species_no)
);
