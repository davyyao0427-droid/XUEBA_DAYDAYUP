LOCK TABLE fp.fp_user_daily, fp.fp_parent_control IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_user_daily WHERE app_ms > 0 OR last_heartbeat_at IS NOT NULL)
       OR EXISTS (SELECT FROM fp.fp_parent_control WHERE extension_day IS NOT NULL OR extended_minutes > 0) THEN
        RAISE EXCEPTION 'Cannot remove saved app usage or extensions';
    END IF;
END $$;
ALTER TABLE fp.fp_user_daily DROP COLUMN app_ms, DROP COLUMN last_heartbeat_at;
ALTER TABLE fp.fp_parent_control DROP COLUMN extension_day, DROP COLUMN extended_minutes;
