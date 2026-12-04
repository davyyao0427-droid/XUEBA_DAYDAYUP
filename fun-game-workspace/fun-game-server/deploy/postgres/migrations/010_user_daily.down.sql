LOCK TABLE fp.fp_user_daily IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_user_daily) THEN
        RAISE EXCEPTION 'Cannot remove saved daily practice statistics';
    END IF;
END $$;
DROP TABLE fp.fp_user_daily;
