ALTER TABLE fp.fp_practice_session
    DROP CONSTRAINT fp_practice_session_type_check,
    DROP CONSTRAINT fp_practice_session_check1,
    ALTER COLUMN day_no DROP NOT NULL,
    ADD COLUMN level_no INTEGER,
    ADD CONSTRAINT fp_practice_session_type_check CHECK (type IN ('dailyPk', 'replayPk', 'onboarding', 'vocab')),
    ADD CONSTRAINT fp_practice_session_question_count CHECK (jsonb_array_length(questions) =
        CASE type WHEN 'onboarding' THEN 3 WHEN 'vocab' THEN 30 ELSE 20 END),
    ADD CONSTRAINT fp_practice_session_day_or_level CHECK (
        (type = 'vocab' AND level_no IS NOT NULL AND day_no IS NULL) OR
        (type <> 'vocab' AND level_no IS NULL AND day_no IS NOT NULL)),
    ADD FOREIGN KEY (version, unit_id, level_no) REFERENCES fp.fp_vocab_level (version, unit_id, level_no);

-- Content imports scope unit IDs to their book; editions of the same book
-- keep the learner's progress when the unit ID is retained.
CREATE TABLE fp.fp_vocab_progress (
    user_id           BIGINT NOT NULL CHECK (user_id > 0),
    book_id           TEXT NOT NULL,
    unit_id           TEXT NOT NULL,
    completed_levels  INTEGER NOT NULL CHECK (completed_levels BETWEEN 1 AND 5),
    PRIMARY KEY (user_id, book_id, unit_id)
);

ALTER TABLE fp.fp_user_daily ADD COLUMN vocab_count INTEGER NOT NULL DEFAULT 0 CHECK (vocab_count >= 0);
