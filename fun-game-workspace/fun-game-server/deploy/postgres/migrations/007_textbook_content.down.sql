LOCK TABLE fp.fp_content_release, fp.fp_textbook, fp.fp_unit, fp.fp_word,
           fp.fp_sentence, fp.fp_plan_day, fp.fp_vocab_level IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    -- Every content row references a release, directly or through its unit.
    IF EXISTS (SELECT 1 FROM fp.fp_content_release) THEN
        RAISE EXCEPTION 'Cannot remove published textbook content';
    END IF;
END $$;
DROP TABLE fp.fp_vocab_level, fp.fp_plan_day, fp.fp_sentence, fp.fp_word,
           fp.fp_unit, fp.fp_textbook, fp.fp_content_release;
