CREATE TABLE clans (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name_key TEXT NOT NULL UNIQUE,
    owner_discord_id TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    CHECK (length(name) BETWEEN 3 AND 32)
);

CREATE TABLE clan_members (
    clan_id TEXT NOT NULL REFERENCES clans (id) ON DELETE CASCADE,
    discord_id TEXT NOT NULL UNIQUE,
    discord_username TEXT NOT NULL,
    joined_at INTEGER NOT NULL,
    PRIMARY KEY (clan_id, discord_id)
);

CREATE INDEX clan_members_by_clan
    ON clan_members (clan_id, joined_at);
