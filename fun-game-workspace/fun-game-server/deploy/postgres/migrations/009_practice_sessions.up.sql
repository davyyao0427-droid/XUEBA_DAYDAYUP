ALTER TABLE fp.fp_word ADD COLUMN phrase_chinese TEXT NOT NULL DEFAULT '';
ALTER TABLE fp.fp_unit ADD COLUMN onboarding_words JSONB NOT NULL DEFAULT '{}'
    CHECK (jsonb_typeof(onboarding_words) = 'object');

CREATE TABLE fp.fp_practice_session (
    session_id         TEXT PRIMARY KEY CHECK (session_id ~ '^[0-9a-f]{32}$'),
    user_id            BIGINT NOT NULL CHECK (user_id > 0),
    type               TEXT NOT NULL CHECK (type IN ('dailyPk', 'replayPk', 'onboarding')),
    version            INTEGER NOT NULL,
    book_id            TEXT NOT NULL,
    unit_no            INTEGER NOT NULL,
    unit_id            TEXT NOT NULL,
    day_no             INTEGER NOT NULL,
    questions          JSONB NOT NULL CHECK (jsonb_typeof(questions) = 'array'),
    opponent           JSONB,
    completed_steps    INTEGER NOT NULL DEFAULT 0 CHECK (completed_steps BETWEEN 0 AND jsonb_array_length(questions)),
    status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'expired', 'settled')),
    started_at         TIMESTAMPTZ NOT NULL,
    started_on         DATE GENERATED ALWAYS AS ((started_at AT TIME ZONE 'Asia/Shanghai')::date) STORED,
    settled_at         TIMESTAMPTZ,
    settlement_result  JSONB,
    CHECK (jsonb_array_length(questions) = CASE type WHEN 'onboarding' THEN 3 ELSE 20 END),
    CHECK ((status = 'settled') = (settled_at IS NOT NULL)),
    FOREIGN KEY (version, book_id, unit_no) REFERENCES fp.fp_unit (version, book_id, unit_no),
    FOREIGN KEY (version, unit_id, day_no) REFERENCES fp.fp_plan_day (version, unit_id, day_no)
);
CREATE UNIQUE INDEX fp_practice_session_active ON fp.fp_practice_session (user_id, type) WHERE status = 'active';
CREATE INDEX fp_practice_session_history ON fp.fp_practice_session (user_id, book_id, unit_id, settled_at DESC)
    WHERE status = 'settled';

CREATE TABLE fp.fp_practice_step (
    session_id      TEXT NOT NULL REFERENCES fp.fp_practice_session (session_id),
    step_no         INTEGER NOT NULL CHECK (step_no > 0),
    question_id     TEXT NOT NULL CHECK (question_id <> ''),
    question_type   TEXT NOT NULL CHECK (question_type IN ('PK-T1','PK-T2','PK-T3','PK-T4','PK-T5','PK-T6','PK-T7')),
    item_type       TEXT NOT NULL CHECK (item_type IN ('word','sentence')),
    item_id         TEXT NOT NULL CHECK (item_id <> ''),
    is_correct      BOOLEAN,
    elapsed_ms      BIGINT NOT NULL CHECK (elapsed_ms >= 0),
    is_repeat       BOOLEAN NOT NULL DEFAULT false,
    PRIMARY KEY (session_id, step_no)
);
CREATE INDEX fp_practice_step_graded_item ON fp.fp_practice_step (session_id, item_type, item_id, step_no DESC)
    WHERE is_correct IS NOT NULL;
