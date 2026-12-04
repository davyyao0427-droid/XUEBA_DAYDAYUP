SELECT 'practice_session_or_step_already_exists', 1
WHERE to_regclass('fp.fp_practice_session') IS NOT NULL OR to_regclass('fp.fp_practice_step') IS NOT NULL;
