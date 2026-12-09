CREATE TABLE player_claims (
    id TEXT PRIMARY KEY NOT NULL,
    discord_id TEXT NOT NULL,
    discord_username TEXT NOT NULL,
    list_key TEXT NOT NULL CHECK (list_key IN ('zll', 'zcl')),
    player_name TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected')),
    notification_status TEXT NOT NULL CHECK (
        notification_status IN ('pending', 'sent', 'failed')
    ),
    created_at INTEGER NOT NULL,
    reviewed_at INTEGER,
    reviewed_by TEXT
);

CREATE UNIQUE INDEX one_pending_claim_per_user_list
    ON player_claims (discord_id, list_key)
    WHERE status = 'pending';

CREATE INDEX pending_player_claims_by_date
    ON player_claims (status, created_at);

CREATE TABLE player_links (
    list_key TEXT NOT NULL CHECK (list_key IN ('zll', 'zcl')),
    player_name TEXT NOT NULL COLLATE NOCASE,
    discord_id TEXT NOT NULL,
    linked_at INTEGER NOT NULL,
    linked_by TEXT NOT NULL,
    PRIMARY KEY (list_key, player_name),
    UNIQUE (list_key, discord_id)
);

CREATE INDEX player_links_by_discord_id
    ON player_links (discord_id);
