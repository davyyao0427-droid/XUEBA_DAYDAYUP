SELECT 'learning_progress_already_exists', 1
WHERE to_regclass('fp.fp_streak') IS NOT NULL OR to_regclass('fp.fp_mistake') IS NOT NULL
   OR EXISTS (SELECT FROM information_schema.columns
              WHERE table_schema='fp' AND table_name='fp_user_daily' AND column_name='plan_completed');
