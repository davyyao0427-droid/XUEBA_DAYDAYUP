-- Daily practice has a separate onboarding flow from six-player and forest.
CREATE TABLE fp.fp_practice_profile (
    user_id               BIGINT PRIMARY KEY CHECK (user_id > 0),
    role                  TEXT NOT NULL DEFAULT 'student' CHECK (role IN ('student', 'parent')),
    grade                 BIGINT CHECK (grade > 0),
    book_id               TEXT,
    trainer_id            TEXT,
    skin_id               TEXT,
    nickname              TEXT CHECK (char_length(nickname) BETWEEN 1 AND 12),
    onboarding_step       INTEGER NOT NULL DEFAULT 0 CHECK (onboarding_step >= 0),
    experiment_group      TEXT NOT NULL DEFAULT 'full' CHECK (experiment_group IN ('full', 'control')),
    membership_tier       TEXT,
    membership_expires_at TIMESTAMPTZ
);
