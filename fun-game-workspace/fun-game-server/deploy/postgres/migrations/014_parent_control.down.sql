LOCK TABLE fp.fp_parent_control, fp.fp_parent_control_log IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_parent_control)
       OR EXISTS (SELECT FROM fp.fp_parent_control_log) THEN
        RAISE EXCEPTION 'Cannot remove saved parent settings or their audit history';
    END IF;
END $$;
DROP TABLE fp.fp_parent_control_log, fp.fp_parent_control;
