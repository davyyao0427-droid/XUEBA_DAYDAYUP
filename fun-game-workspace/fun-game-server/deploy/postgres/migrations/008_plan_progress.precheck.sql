SELECT 'fp_plan_progress_already_exists', 1
WHERE to_regclass('fp.fp_plan_progress') IS NOT NULL;
