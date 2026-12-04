LOCK TABLE fp.fp_practice_session, fp.fp_vocab_progress, fp.fp_user_daily IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_practice_session WHERE type='vocab')
       OR EXISTS (SELECT FROM fp.fp_vocab_progress)
       OR EXISTS (SELECT FROM fp.fp_user_daily WHERE vocab_count > 0) THEN
        RAISE EXCEPTION 'Cannot remove saved vocabulary practice';
    END IF;
END $$;
ALTER TABLE fp.fp_practice_session
    DROP CONSTRAINT fp_practice_session_type_check,
    DROP CONSTRAINT fp_practice_session_question_count,
    DROP CONSTRAINT fp_practice_session_day_or_level,
    DROP COLUMN level_no,
    ALTER COLUMN day_no SET NOT NULL,
    ADD CONSTRAINT fp_practice_session_type_check CHECK (type IN ('dailyPk', 'replayPk', 'onboarding')),
    ADD CONSTRAINT fp_practice_session_check1 CHECK (
        jsonb_array_length(questions) = CASE type WHEN 'onboarding' THEN 3 ELSE 20 END);
DROP TABLE fp.fp_vocab_progress;
ALTER TABLE fp.fp_user_daily DROP COLUMN vocab_count;
