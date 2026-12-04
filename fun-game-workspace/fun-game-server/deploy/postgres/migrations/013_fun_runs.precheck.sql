SELECT 'fun_runs_already_exist', 1
WHERE to_regclass('fp.fp_run') IS NOT NULL
   OR to_regclass('fp.fp_run_capture') IS NOT NULL
   OR EXISTS (SELECT FROM information_schema.columns WHERE table_schema = 'fp'
              AND table_name = 'fp_user_daily' AND column_name IN ('fun_ms', 'fun_run_count'));
