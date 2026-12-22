CREATE TABLE level_comments (
    id TEXT PRIMARY KEY NOT NULL,
    list_key TEXT NOT NULL CHECK (list_key IN ('zll', 'zcl')),
    level_id TEXT NOT NULL,
    discord_id TEXT NOT NULL,
    discord_username TEXT NOT NULL,
    content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 1000),
    created_at INTEGER NOT NULL
);

CREATE INDEX level_comments_by_level
    ON level_comments (list_key, level_id, created_at DESC);

CREATE INDEX level_comments_by_discord
    ON level_comments (discord_id, created_at DESC);
