LOCK TABLE fp.fp_plan_progress IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM fp.fp_plan_progress) THEN
        RAISE EXCEPTION 'Cannot remove saved plan progress';
    END IF;
END $$;
DROP TABLE fp.fp_plan_progress;
