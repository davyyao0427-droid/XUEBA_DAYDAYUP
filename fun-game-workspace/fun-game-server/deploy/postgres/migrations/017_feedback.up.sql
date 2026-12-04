CREATE TABLE fp.fp_feedback (
    id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id      BIGINT NOT NULL CHECK (user_id > 0),
    body         TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 500),
    submitted_at TIMESTAMPTZ NOT NULL
);
