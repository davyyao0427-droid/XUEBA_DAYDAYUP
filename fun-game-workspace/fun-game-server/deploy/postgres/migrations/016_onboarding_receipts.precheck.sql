SELECT 'onboarding_receipts_already_exist', 1
WHERE to_regclass('fp.fp_onboarding_receipt') IS NOT NULL;
