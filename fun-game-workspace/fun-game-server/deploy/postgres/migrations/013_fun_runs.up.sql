CREATE TABLE fp.fp_run (
    run_id        TEXT PRIMARY KEY CHECK (run_id ~ '^[0-9a-f]{32}$'),
    user_id       BIGINT NOT NULL CHECK (user_id > 0),
    started_at    TIMESTAMPTZ NOT NULL,
    expires_at    TIMESTAMPTZ NOT NULL CHECK (expires_at > started_at),
    ended_at      TIMESTAMPTZ CHECK (ended_at BETWEEN started_at AND expires_at),
    won           BOOLEAN CHECK (won IS NULL OR ended_at IS NOT NULL),
    species_no    INTEGER NOT NULL CHECK (species_no > 0),
    level         INTEGER NOT NULL CHECK (level >= 1),
    encounters    JSONB NOT NULL CHECK (jsonb_typeof(encounters) = 'array' AND jsonb_array_length(encounters) = 3),
    rules_version INTEGER NOT NULL CHECK (rules_version > 0),
    first_run     BOOLEAN NOT NULL
);
CREATE UNIQUE INDEX fp_run_active ON fp.fp_run (user_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX fp_run_first ON fp.fp_run (user_id) WHERE first_run;

CREATE TABLE fp.fp_run_capture (
    run_id       TEXT NOT NULL REFERENCES fp.fp_run (run_id),
    slot         INTEGER NOT NULL CHECK (slot BETWEEN 0 AND 2),
    ball_kind    TEXT NOT NULL CHECK (ball_kind IN ('normal', 'advanced', 'master')),
    probability  DOUBLE PRECISION NOT NULL CHECK (probability BETWEEN 0 AND 1),
    roll         DOUBLE PRECISION NOT NULL CHECK (roll >= 0 AND roll < 1),
    pity         BOOLEAN NOT NULL,
    hit          BOOLEAN NOT NULL,
    sprite_id    TEXT REFERENCES fp.fp_sprite (sprite_id),
    PRIMARY KEY (run_id, slot),
    CHECK (hit = (sprite_id IS NOT NULL))
);

ALTER TABLE fp.fp_user_daily
    ADD COLUMN fun_ms BIGINT NOT NULL DEFAULT 0 CHECK (fun_ms >= 0),
    ADD COLUMN fun_run_count INTEGER NOT NULL DEFAULT 0 CHECK (fun_run_count >= 0);
