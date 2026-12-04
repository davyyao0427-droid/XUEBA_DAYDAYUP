LOCK TABLE fp.fp_run, fp.fp_run_capture, fp.fp_user_daily IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_run)
       OR EXISTS (SELECT FROM fp.fp_user_daily WHERE fun_ms > 0 OR fun_run_count > 0) THEN
        RAISE EXCEPTION 'Cannot remove saved fun runs or daily totals';
    END IF;
END $$;
DROP TABLE fp.fp_run_capture, fp.fp_run;
ALTER TABLE fp.fp_user_daily DROP COLUMN fun_ms, DROP COLUMN fun_run_count;
