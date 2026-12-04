SELECT 'vocab_progress_already_exists', 1
WHERE to_regclass('fp.fp_vocab_progress') IS NOT NULL
   OR EXISTS (SELECT FROM information_schema.columns WHERE table_schema='fp'
              AND ((table_name='fp_practice_session' AND column_name='level_no')
                OR (table_name='fp_user_daily' AND column_name='vocab_count')));
