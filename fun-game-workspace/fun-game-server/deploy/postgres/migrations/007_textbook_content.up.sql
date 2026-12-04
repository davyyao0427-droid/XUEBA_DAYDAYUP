CREATE TABLE fp.fp_content_release (
    version       INTEGER PRIMARY KEY CHECK (version > 0),
    digest        TEXT NOT NULL UNIQUE CHECK (digest ~ '^[0-9a-f]{64}$'),
    published_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE TABLE fp.fp_textbook (
    version     INTEGER NOT NULL REFERENCES fp.fp_content_release (version),
    book_id     TEXT NOT NULL,
    name        TEXT NOT NULL,
    grade       BIGINT NOT NULL CHECK (grade > 0),
    semester    TEXT NOT NULL,
    cover_path  TEXT NOT NULL,
    word_count  INTEGER NOT NULL CHECK (word_count > 0),
    is_open     BOOLEAN NOT NULL,
    PRIMARY KEY (version, book_id)
);

CREATE TABLE fp.fp_unit (
    version  INTEGER NOT NULL,
    unit_id  TEXT NOT NULL,
    book_id  TEXT NOT NULL,
    unit_no  INTEGER NOT NULL CHECK (unit_no > 0),
    name     TEXT NOT NULL,
    PRIMARY KEY (version, unit_id),
    FOREIGN KEY (version, book_id) REFERENCES fp.fp_textbook (version, book_id),
    UNIQUE (version, book_id, unit_no)
);

CREATE TABLE fp.fp_word (
    version     INTEGER NOT NULL,
    word_id     TEXT NOT NULL,
    unit_id     TEXT NOT NULL,
    english     TEXT NOT NULL,
    chinese     TEXT NOT NULL,
    phonetic    TEXT NOT NULL,
    image_path  TEXT NOT NULL,
    audio_path  TEXT NOT NULL,
    phrase      TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (version, word_id),
    FOREIGN KEY (version, unit_id) REFERENCES fp.fp_unit (version, unit_id)
);
CREATE INDEX fp_word_by_unit ON fp.fp_word (version, unit_id);

CREATE TABLE fp.fp_sentence (
    version      INTEGER NOT NULL,
    sentence_id  TEXT NOT NULL,
    unit_id      TEXT NOT NULL,
    english      TEXT NOT NULL,
    chinese      TEXT NOT NULL,
    audio_path   TEXT NOT NULL,
    chunks       TEXT[] NOT NULL CHECK (cardinality(chunks) > 0),
    PRIMARY KEY (version, sentence_id),
    FOREIGN KEY (version, unit_id) REFERENCES fp.fp_unit (version, unit_id)
);
CREATE INDEX fp_sentence_by_unit ON fp.fp_sentence (version, unit_id);

CREATE TABLE fp.fp_plan_day (
    version            INTEGER NOT NULL,
    unit_id            TEXT NOT NULL,
    day_no             INTEGER NOT NULL CHECK (day_no BETWEEN 1 AND 5),
    core_word_ids      TEXT[] NOT NULL CHECK (cardinality(core_word_ids) > 0),
    core_sentence_ids  TEXT[] NOT NULL CHECK (cardinality(core_sentence_ids) > 0),
    template           TEXT[] NOT NULL CHECK (cardinality(template) = 20),
    PRIMARY KEY (version, unit_id, day_no),
    FOREIGN KEY (version, unit_id) REFERENCES fp.fp_unit (version, unit_id)
);

CREATE TABLE fp.fp_vocab_level (
    version   INTEGER NOT NULL,
    unit_id   TEXT NOT NULL,
    level_no  INTEGER NOT NULL CHECK (level_no BETWEEN 1 AND 5),
    mix       JSONB NOT NULL CHECK (jsonb_typeof(mix) = 'object'),
    PRIMARY KEY (version, unit_id, level_no),
    FOREIGN KEY (version, unit_id) REFERENCES fp.fp_unit (version, unit_id)
);
