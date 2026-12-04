ALTER TABLE fp.fp_user_daily
    ADD COLUMN app_ms BIGINT NOT NULL DEFAULT 0 CHECK (app_ms >= 0),
    ADD COLUMN last_heartbeat_at TIMESTAMPTZ;

ALTER TABLE fp.fp_parent_control
    ADD COLUMN extension_day DATE,
    ADD COLUMN extended_minutes INTEGER NOT NULL DEFAULT 0 CHECK (extended_minutes >= 0);
