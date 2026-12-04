SELECT 'feedback_already_exists', 1
WHERE to_regclass('fp.fp_feedback') IS NOT NULL;
