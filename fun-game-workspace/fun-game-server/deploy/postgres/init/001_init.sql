-- Older forest accounts can carry a previous trainer selection in avatar_id.
CREATE SCHEMA IF NOT EXISTS fp;
CREATE TABLE IF NOT EXISTS fp.fp_user_profile (
    user_id bigint PRIMARY KEY,
    nickname varchar(32),
    avatar_id varchar(64)
);
