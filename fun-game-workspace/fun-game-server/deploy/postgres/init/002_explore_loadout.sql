-- Forest selections are owned by the App account. Six-player onboarding is optional.
CREATE TABLE IF NOT EXISTS fp.fp_explore_loadout (
    user_id BIGINT PRIMARY KEY CHECK (user_id > 0),
    trainer_id TEXT CHECK (trainer_id IN ('blue', 'orange', 'green', 'purple')),
    knight_owned BOOLEAN NOT NULL DEFAULT false,
    equipped_skin TEXT CHECK (equipped_skin IN ('classic', 'knight')),
    companion_no SMALLINT NOT NULL DEFAULT 174 CHECK (companion_no BETWEEN 129 AND 252),
    CHECK (equipped_skin IS DISTINCT FROM 'knight' OR knight_owned)
);
