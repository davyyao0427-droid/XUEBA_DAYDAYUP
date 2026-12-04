SELECT 'practice_profile_already_exists', 1
WHERE to_regclass('fp.fp_practice_profile') IS NOT NULL;
