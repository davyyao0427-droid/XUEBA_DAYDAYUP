LOCK TABLE fp.fp_plaza_session IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_plaza_session) THEN
        RAISE EXCEPTION 'Cannot remove saved plaza sessions';
    END IF;
END $$;
DROP TABLE fp.fp_plaza_session;
