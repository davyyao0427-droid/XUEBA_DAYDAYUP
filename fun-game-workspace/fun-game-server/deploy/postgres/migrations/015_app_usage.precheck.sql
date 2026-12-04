SELECT 'app_usage_columns_already_exist', count(*) FROM information_schema.columns
WHERE table_schema = 'fp'
  AND ((table_name = 'fp_user_daily' AND column_name IN ('app_ms', 'last_heartbeat_at'))
    OR (table_name = 'fp_parent_control' AND column_name IN ('extension_day', 'extended_minutes')))
HAVING count(*) > 0;
