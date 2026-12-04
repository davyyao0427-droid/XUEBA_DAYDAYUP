LOCK TABLE fp.fp_feedback IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_feedback) THEN
        RAISE EXCEPTION 'Cannot remove saved feedback';
    END IF;
END $$;
DROP TABLE fp.fp_feedback;
