LOCK TABLE fp.fp_practice_profile IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM fp.fp_practice_profile) THEN
        RAISE EXCEPTION 'Cannot remove a populated daily practice profile table';
    END IF;
END $$;
DROP TABLE fp.fp_practice_profile;
