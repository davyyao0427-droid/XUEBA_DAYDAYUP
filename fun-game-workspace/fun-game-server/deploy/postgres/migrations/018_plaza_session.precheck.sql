SELECT 'plaza_session_already_exists', 1
WHERE to_regclass('fp.fp_plaza_session') IS NOT NULL;
