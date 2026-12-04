CREATE TABLE fp.fp_parent_control (
    user_id   BIGINT PRIMARY KEY CHECK (user_id > 0),
    settings  JSONB NOT NULL CHECK (jsonb_typeof(settings) = 'object')
);

CREATE TABLE fp.fp_parent_control_log (
    id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id          BIGINT NOT NULL REFERENCES fp.fp_parent_control(user_id),
    changed_at       TIMESTAMPTZ NOT NULL,
    before_settings  JSONB NOT NULL CHECK (jsonb_typeof(before_settings) = 'object'),
    after_settings   JSONB NOT NULL CHECK (jsonb_typeof(after_settings) = 'object')
);
CREATE INDEX ON fp.fp_parent_control_log (user_id, id);
