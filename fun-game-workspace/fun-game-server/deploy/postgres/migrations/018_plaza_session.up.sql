CREATE TABLE fp.fp_plaza_session (
    session_id       TEXT PRIMARY KEY CHECK (session_id ~ '^[0-9a-f]{32}$'),
    user_id          BIGINT NOT NULL CHECK (user_id > 0),
    node_id          TEXT,
    room_id          TEXT,
    created_at       TIMESTAMPTZ NOT NULL,
    counted_ms       BIGINT NOT NULL DEFAULT 0 CHECK (counted_ms >= 0),
    last_elapsed_ms  BIGINT NOT NULL DEFAULT 0 CHECK (last_elapsed_ms >= 0),
    last_reported_at TIMESTAMPTZ,
    ended_at         TIMESTAMPTZ,
    status           TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','unused','ended'))
);

CREATE INDEX fp_plaza_session_open_user ON fp.fp_plaza_session (user_id) WHERE ended_at IS NULL;
