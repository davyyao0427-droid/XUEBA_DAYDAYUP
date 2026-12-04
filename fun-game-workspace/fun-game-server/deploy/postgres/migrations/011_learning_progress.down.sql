LOCK TABLE fp.fp_user_daily, fp.fp_streak, fp.fp_mistake IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_user_daily WHERE plan_completed)
       OR EXISTS (SELECT FROM fp.fp_streak)
       OR EXISTS (SELECT FROM fp.fp_mistake) THEN
        RAISE EXCEPTION 'Cannot remove saved learning progress';
    END IF;
END $$;
ALTER TABLE fp.fp_user_daily DROP COLUMN plan_completed;
DROP TABLE fp.fp_streak, fp.fp_mistake;
