CREATE TABLE fp.fp_onboarding_receipt (
    user_id  BIGINT NOT NULL REFERENCES fp.fp_practice_profile(user_id),
    step     INTEGER NOT NULL CHECK (step BETWEEN 1 AND 6),
    response JSONB NOT NULL CHECK (jsonb_typeof(response) = 'object'),
    PRIMARY KEY (user_id, step)
);
