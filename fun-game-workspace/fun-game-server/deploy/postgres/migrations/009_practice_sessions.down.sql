LOCK TABLE fp.fp_practice_session, fp.fp_practice_step, fp.fp_word, fp.fp_unit IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_practice_session)
        OR EXISTS (SELECT FROM fp.fp_word WHERE phrase_chinese <> '')
        OR EXISTS (SELECT FROM fp.fp_unit WHERE onboarding_words <> '{}') THEN
        RAISE EXCEPTION 'Cannot remove saved practice sessions or published question material';
    END IF;
END $$;
DROP TABLE fp.fp_practice_step, fp.fp_practice_session;
ALTER TABLE fp.fp_word DROP COLUMN phrase_chinese;
ALTER TABLE fp.fp_unit DROP COLUMN onboarding_words;
