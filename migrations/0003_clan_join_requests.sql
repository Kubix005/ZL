CREATE TABLE clan_join_requests (
    id TEXT PRIMARY KEY NOT NULL,
    clan_id TEXT NOT NULL REFERENCES clans (id) ON DELETE CASCADE,
    discord_id TEXT NOT NULL,
    discord_username TEXT NOT NULL,
    status TEXT NOT NULL CHECK (
        status IN ('pending', 'approved', 'rejected', 'cancelled')
    ),
    requested_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    reviewed_by TEXT
);

CREATE UNIQUE INDEX one_pending_clan_request_per_user
    ON clan_join_requests (discord_id)
    WHERE status = 'pending';

CREATE INDEX pending_clan_requests_by_clan
    ON clan_join_requests (clan_id, requested_at)
    WHERE status = 'pending';
