CREATE TABLE fp.fp_user_daily (
    user_id           BIGINT NOT NULL CHECK (user_id > 0),
    day               DATE NOT NULL,
    xp_earned         BIGINT NOT NULL DEFAULT 0 CHECK (xp_earned >= 0),
    daily_pk_count    INTEGER NOT NULL DEFAULT 0 CHECK (daily_pk_count >= 0),
    replay_pk_count   INTEGER NOT NULL DEFAULT 0 CHECK (replay_pk_count >= 0),
    onboarding_count  INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_count >= 0),
    study_ms          BIGINT NOT NULL DEFAULT 0 CHECK (study_ms >= 0),
    PRIMARY KEY (user_id, day)
);
