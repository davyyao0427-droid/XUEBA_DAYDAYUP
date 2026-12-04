ALTER TABLE fp.fp_user_daily ADD COLUMN plan_completed BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE fp.fp_streak (
    user_id             BIGINT PRIMARY KEY CHECK (user_id > 0),
    consecutive_days    INTEGER NOT NULL CHECK (consecutive_days > 0),
    total_days          INTEGER NOT NULL CHECK (total_days >= consecutive_days),
    last_checkin        DATE NOT NULL,
    claimed_milestones  INTEGER[] NOT NULL DEFAULT '{}'
);

CREATE TABLE fp.fp_mistake (
    user_id        BIGINT NOT NULL CHECK (user_id > 0),
    item_type      TEXT NOT NULL CHECK (item_type IN ('word','sentence')),
    item_id        TEXT NOT NULL CHECK (item_id <> ''),
    wrong_count    BIGINT NOT NULL CHECK (wrong_count >= 0),
    last_wrong_at  TIMESTAMPTZ,
    last_correct   BOOLEAN NOT NULL,
    PRIMARY KEY (user_id, item_type, item_id),
    CHECK ((wrong_count = 0) = (last_wrong_at IS NULL))
);

-- Preserve the outcomes of valid settlements that predate the mistake table.
-- The last graded attempt wins, including a correction on a repeated question.
WITH history AS (
    SELECT s.user_id, p.item_type, p.item_id, p.is_correct,
           count(*) FILTER (WHERE NOT p.is_correct) OVER item AS wrong_count,
           max(s.settled_at) FILTER (WHERE NOT p.is_correct) OVER item AS last_wrong_at,
           row_number() OVER (item ORDER BY s.settled_at DESC, s.started_at DESC,
                                            s.session_id DESC, p.step_no DESC) AS recency
    FROM fp.fp_practice_session s JOIN fp.fp_practice_step p USING (session_id)
    WHERE s.status = 'settled' AND s.settlement_result @> '{"valid":true}'
      AND p.is_correct IS NOT NULL
    WINDOW item AS (PARTITION BY s.user_id, p.item_type, p.item_id)
)
INSERT INTO fp.fp_mistake (user_id, item_type, item_id, wrong_count, last_wrong_at, last_correct)
SELECT user_id, item_type, item_id, wrong_count, last_wrong_at, is_correct
FROM history WHERE recency = 1;
