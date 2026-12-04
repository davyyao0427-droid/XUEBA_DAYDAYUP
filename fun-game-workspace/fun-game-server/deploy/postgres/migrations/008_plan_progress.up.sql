CREATE TABLE fp.fp_plan_progress (
    user_id            BIGINT NOT NULL CHECK (user_id > 0),
    book_id            TEXT NOT NULL,
    version            INTEGER NOT NULL,
    unit_no            INTEGER NOT NULL,
    day_no             INTEGER NOT NULL CHECK (day_no BETWEEN 1 AND 5),
    last_completed_on  DATE NOT NULL,
    PRIMARY KEY (user_id, book_id),
    UNIQUE (user_id, last_completed_on),
    FOREIGN KEY (version, book_id, unit_no)
        REFERENCES fp.fp_unit (version, book_id, unit_no)
);
