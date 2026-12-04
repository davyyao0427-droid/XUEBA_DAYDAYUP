LOCK TABLE fp.fp_onboarding_receipt IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
    IF EXISTS (SELECT FROM fp.fp_onboarding_receipt) THEN
        RAISE EXCEPTION 'Cannot remove saved onboarding receipts';
    END IF;
END $$;
DROP TABLE fp.fp_onboarding_receipt;
