import assert from "node:assert/strict";
import test from "node:test";
import {
    createSessionToken,
    findPlayerRecord,
    findPlayerSuggestions,
    readSessionToken,
    roleForDiscordId
} from "../worker.mjs";
import worker from "../worker.mjs";

const sessionSecret = "test-session-secret-with-at-least-32-characters";

test("player record matching ignores casing, spacing, and punctuation", () => {
    const record = {
        Player: "  Ludwiczek ",
        Demons: ["New Result"]
    };

    assert.equal(findPlayerRecord([record], "ludwiczek"), record);
    assert.equal(findPlayerRecord([record], "L-U-D-W-I-C-Z-E-K"), record);
    assert.equal(findPlayerRecord([record], "Other Player"), null);

    const similarNames = [
        { Player: "A-B" },
        { Player: "AB" }
    ];

    assert.equal(findPlayerRecord(similarNames, "A-B"), similarNames[0]);
    assert.equal(findPlayerRecord(similarNames, "A B"), null);
});

function createMockD1() {
    const state = { claims: [], comments: [], links: [] };

    function statement(sql) {
        let parameters = [];
        const normalizedSql = sql.replace(/\s+/g, " ").trim().toLowerCase();

        return {
            sql: normalizedSql,
            get values() {
                return parameters;
            },
            bind(...values) {
                parameters = values;
                return this;
            },
            async first() {
                if (normalizedSql.includes("select discord_id from player_links")) {
                    return state.links.find(link =>
                        link.list_key === parameters[0] &&
                        link.player_name.toLowerCase() === parameters[1].toLowerCase()
                    ) ?? null;
                }

                if (normalizedSql.includes("select player_name from player_links")) {
                    return state.links.find(link =>
                        link.list_key === parameters[0] &&
                        link.discord_id === parameters[1]
                    ) ?? null;
                }

                if (normalizedSql.includes("select player_name, linked_by from player_links")) {
                    return state.links.find(link =>
                        link.list_key === parameters[0] &&
                        link.discord_id === parameters[1]
                    ) ?? null;
                }

                if (normalizedSql.includes("select id, player_name, status, notification_status from player_claims where discord_id")) {
                    return state.claims.find(claim =>
                        claim.discord_id === parameters[0] &&
                        claim.list_key === parameters[1] &&
                        claim.status === "pending"
                    ) ?? null;
                }

                if (normalizedSql.includes("select id, discord_id, list_key, player_name, status from player_claims where id")) {
                    return state.claims.find(claim => claim.id === parameters[0]) ?? null;
                }

                if (normalizedSql.includes("select status from player_claims where id")) {
                    const claim = state.claims.find(item => item.id === parameters[0]);
                    return claim ? { status: claim.status } : null;
                }

                if (normalizedSql.includes("select discord_id from level_comments where id")) {
                    return state.comments.find(comment => comment.id === parameters[0]) ?? null;
                }

                throw new Error(`Unexpected D1 first query: ${normalizedSql}`);
            },
            async all() {
                if (normalizedSql.includes("select player_name from player_links")) {
                    return {
                        results: state.links
                            .filter(link =>
                                link.discord_id === parameters[0] &&
                                link.list_key === parameters[1]
                            )
                            .map(({ player_name }) => ({ player_name }))
                    };
                }

                if (normalizedSql.includes("from level_comments")) {
                    return {
                        results: state.comments
                            .filter(comment =>
                                comment.list_key === parameters[0] &&
                                comment.level_id === parameters[1]
                            )
                            .sort((left, right) =>
                                right.created_at - left.created_at ||
                                right.id.localeCompare(left.id)
                            )
                            .slice(0, 100)
                    };
                }

                if (normalizedSql.includes("select discord_id, list_key, player_name from player_links")) {
                    return {
                        results: state.links
                            .filter(link => !parameters.length || link.discord_id === parameters[0])
                            .map(({ discord_id, list_key, player_name }) =>
                                ({ discord_id, list_key, player_name }))
                    };
                }

                if (normalizedSql.includes("from clan_members m join clans c")) {
                    return { results: [] };
                }

                if (normalizedSql.includes("from player_claims where status = 'approved'")) {
                    return {
                        results: state.claims
                            .filter(claim =>
                                claim.status === "approved" &&
                                (!parameters.length || claim.discord_id === parameters[0])
                            )
                            .sort((left, right) =>
                                (right.reviewed_at ?? 0) - (left.reviewed_at ?? 0) ||
                                (right.created_at ?? 0) - (left.created_at ?? 0)
                            )
                    };
                }

                if (normalizedSql === "select list_key, player_name from player_links where discord_id = ?") {
                    return {
                        results: state.links
                            .filter(link => link.discord_id === parameters[0])
                            .map(({ list_key, player_name }) => ({ list_key, player_name }))
                    };
                }

                if (normalizedSql.includes("select list_key, player_name, linked_at from player_links where discord_id")) {
                    return {
                        results: state.links.filter(link => link.discord_id === parameters[0])
                    };
                }

                if (normalizedSql.includes("from player_claims where discord_id")) {
                    return {
                        results: state.claims
                            .filter(claim => claim.discord_id === parameters[0])
                            .sort((left, right) => right.created_at - left.created_at)
                    };
                }

                if (normalizedSql === "select list_key, player_name from player_links") {
                    return { results: state.links };
                }

                if (normalizedSql.includes("from player_claims where status = 'pending'")) {
                    return {
                        results: state.claims.filter(claim => claim.status === "pending")
                    };
                }

                throw new Error(`Unexpected D1 all query: ${normalizedSql}`);
            },
            async run() {
                if (normalizedSql.startsWith("insert into level_comments")) {
                    const [
                        id,
                        listKey,
                        levelId,
                        discordId,
                        discordUsername,
                        content,
                        createdAt
                    ] = parameters;
                    state.comments.push({
                        id,
                        list_key: listKey,
                        level_id: levelId,
                        discord_id: discordId,
                        discord_username: discordUsername,
                        content,
                        created_at: createdAt
                    });
                    return { success: true };
                }

                if (normalizedSql.startsWith("delete from level_comments")) {
                    const index = state.comments.findIndex(
                        comment => comment.id === parameters[0]
                    );

                    if (index >= 0) {
                        state.comments.splice(index, 1);
                    }

                    return { success: true };
                }

                if (normalizedSql.startsWith("insert or ignore into player_claims")) {
                    const [id, discordId, discordUsername, listKey, playerName, createdAt] =
                        parameters;
                    const hasPending = state.claims.some(claim =>
                        claim.discord_id === discordId &&
                        claim.list_key === listKey &&
                        claim.status === "pending"
                    );

                    if (!hasPending) {
                        state.claims.push({
                            id,
                            discord_id: discordId,
                            discord_username: discordUsername,
                            list_key: listKey,
                            player_name: playerName,
                            status: "pending",
                            notification_status: "pending",
                            created_at: createdAt,
                            reviewed_at: null,
                            reviewed_by: null
                        });
                    }

                    return { success: true };
                }

                if (normalizedSql.includes("set notification_status =")) {
                    const claim = state.claims.find(item => item.id === parameters[0]);

                    if (claim) {
                        claim.notification_status = normalizedSql.includes("'sent'")
                            ? "sent"
                            : "failed";
                    }

                    return { success: true };
                }

                throw new Error(`Unexpected D1 run query: ${normalizedSql}`);
            }
        };
    }

    return {
        state,
        prepare: statement,
        async batch(statements) {
            const results = [];

            for (const item of statements) {
                if (item.sql.startsWith("delete from player_links")) {
                    const [listKey, discordId, playerName, linkedBy] = item.values;
                    const index = state.links.findIndex(link =>
                        link.list_key === listKey &&
                        link.discord_id === discordId &&
                        link.player_name === playerName &&
                        link.linked_by === linkedBy
                    );

                    if (index >= 0) {
                        state.links.splice(index, 1);
                    }

                    results.push({ success: true });
                } else if (item.sql.startsWith("insert or ignore into player_links")) {
                    if (item.sql.includes(" values (")) {
                        const [listKey, playerName, discordId, linkedAt, linkedBy] =
                            item.values;
                        const conflict = state.links.some(link =>
                            link.list_key === listKey &&
                            (
                                link.player_name.toLowerCase() === playerName.toLowerCase() ||
                                link.discord_id === discordId
                            )
                        );

                        if (!conflict) {
                            state.links.push({
                                list_key: listKey,
                                player_name: playerName,
                                discord_id: discordId,
                                linked_at: linkedAt,
                                linked_by: linkedBy
                            });
                        }
                    } else {
                        const [linkedAt, linkedBy, claimId] = item.values;
                        const claim = state.claims.find(candidate =>
                            candidate.id === claimId && candidate.status === "pending"
                        );
                        const conflict = claim && state.links.some(link =>
                            link.list_key === claim.list_key &&
                            (
                                link.player_name.toLowerCase() === claim.player_name.toLowerCase() ||
                                link.discord_id === claim.discord_id
                            )
                        );

                        if (claim && !conflict) {
                            state.links.push({
                                list_key: claim.list_key,
                                player_name: claim.player_name,
                                discord_id: claim.discord_id,
                                linked_at: linkedAt,
                                linked_by: linkedBy
                            });
                        }
                    }

                    results.push({ success: true });
                } else if (item.sql.startsWith("update player_claims set status = 'approved'")) {
                    const [reviewedAt, reviewedBy, claimId] = item.values;
                    const claim = state.claims.find(candidate =>
                        candidate.id === claimId && candidate.status === "pending"
                    );
                    const linked = claim && state.links.some(link =>
                        link.list_key === claim.list_key &&
                        link.player_name === claim.player_name &&
                        link.discord_id === claim.discord_id
                    );

                    if (claim && linked) {
                        claim.status = "approved";
                        claim.reviewed_at = reviewedAt;
                        claim.reviewed_by = reviewedBy;
                    }

                    results.push({ success: true });
                } else if (item.sql.startsWith("select ")) {
                    results.push(await item.all());
                } else {
                    results.push(await item.run());
                }
            }

            return results;
        }
    };
}

function createMockClanD1() {
    const state = { clans: [], members: [], requests: [], links: [] };

    function statement(sql) {
        let parameters = [];
        const normalizedSql = sql.replace(/\s+/g, " ").trim().toLowerCase();

        return {
            sql: normalizedSql,
            get values() {
                return parameters;
            },
            bind(...values) {
                parameters = values;
                return this;
            },
            async first() {
                if (normalizedSql.includes("from clan_join_requests r join clans c")) {
                    const joinRequest = state.requests.find(candidate =>
                        candidate.id === parameters[0]
                    );
                    const clan = state.clans.find(candidate =>
                        candidate.id === joinRequest?.clan_id
                    );

                    return joinRequest && clan
                        ? { ...joinRequest, owner_discord_id: clan.owner_discord_id }
                        : null;
                }

                if (normalizedSql.includes("select id, clan_id from clan_join_requests")) {
                    return state.requests.find(candidate =>
                        candidate.discord_id === parameters[0] &&
                        candidate.status === "pending"
                    ) ?? null;
                }

                if (normalizedSql.includes("select id from clan_join_requests where id")) {
                    const joinRequest = state.requests.find(candidate =>
                        candidate.id === parameters[0] &&
                        (!normalizedSql.includes("status = 'pending'") ||
                            candidate.status === "pending")
                    );
                    return joinRequest ? { id: joinRequest.id } : null;
                }

                if (normalizedSql.includes("select status from clan_join_requests where id")) {
                    const joinRequest = state.requests.find(candidate =>
                        candidate.id === parameters[0]
                    );
                    return joinRequest ? { status: joinRequest.status } : null;
                }

                if (normalizedSql.includes("from clan_members m join clans c")) {
                    const member = state.members.find(candidate =>
                        candidate.clan_id === parameters[0] &&
                        candidate.discord_id === parameters[1]
                    );
                    const clan = state.clans.find(candidate =>
                        candidate.id === member?.clan_id
                    );

                    return clan ? { owner_discord_id: clan.owner_discord_id } : null;
                }

                if (normalizedSql.includes("select owner_discord_id from clans where id")) {
                    const clan = state.clans.find(candidate =>
                        candidate.id === parameters[0]
                    );
                    return clan ? { owner_discord_id: clan.owner_discord_id } : null;
                }

                if (normalizedSql.includes("select clan_id from clan_members where discord_id")) {
                    const member = state.members.find(candidate =>
                        candidate.discord_id === parameters[0]
                    );
                    return member ? { clan_id: member.clan_id } : null;
                }

                if (normalizedSql.includes("select id from clans where id")) {
                    const clan = state.clans.find(candidate =>
                        candidate.id === parameters[0]
                    );
                    return clan ? { id: clan.id } : null;
                }

                throw new Error(`Unexpected clan D1 first query: ${normalizedSql}`);
            },
            async all() {
                if (normalizedSql.includes("from clan_join_requests")) {
                    if (normalizedSql.includes("where status = 'pending'")) {
                        const [discordId, latestDiscordId] = parameters;
                        const latestOwnRequest = state.requests
                            .filter(candidate => candidate.discord_id === latestDiscordId)
                            .sort((left, right) => right.requested_at - left.requested_at)[0];

                        return {
                            results: state.requests
                                .filter(candidate =>
                                    candidate.status === "pending" ||
                                    candidate.id === latestOwnRequest?.id
                                )
                                .sort((left, right) =>
                                    right.requested_at - left.requested_at
                                )
                        };
                    }

                    const pendingRequests = state.requests.filter(candidate =>
                        candidate.discord_id === parameters[0] &&
                        candidate.status === "pending"
                    );
                    return { results: pendingRequests };
                }

                if (normalizedSql.includes("select id from clans where name_key")) {
                    const clan = state.clans.find(candidate =>
                        candidate.name_key === parameters[0]
                    );
                    return { results: clan ? [{ id: clan.id }] : [] };
                }

                if (normalizedSql.startsWith(
                    "select id, name, owner_discord_id, created_at from clans"
                )) {
                    return { results: state.clans };
                }

                if (normalizedSql.startsWith(
                    "select clan_id, discord_id, discord_username, joined_at from clan_members"
                )) {
                    return { results: state.members };
                }

                if (normalizedSql === "select discord_id, list_key, player_name from player_links") {
                    return { results: state.links };
                }

                if (normalizedSql.includes("select clan_id from clan_members where discord_id")) {
                    const member = state.members.find(candidate =>
                        candidate.discord_id === parameters[0]
                    );
                    return { results: member ? [member] : [] };
                }

                if (normalizedSql.includes("select id from clans where id")) {
                    const clan = state.clans.find(candidate =>
                        candidate.id === parameters[0]
                    );
                    return { results: clan ? [{ id: clan.id }] : [] };
                }

                throw new Error(`Unexpected clan D1 all query: ${normalizedSql}`);
            },
            async run() {
                if (normalizedSql.startsWith("insert or ignore into clans")) {
                    const [
                        id,
                        name,
                        nameKey,
                        ownerId,
                        createdAt,
                        checkedMemberId,
                        checkedRequestId
                    ] = parameters;
                    const nameExists = state.clans.some(clan =>
                        clan.name_key === nameKey
                    );
                    const alreadyInClan = state.members.some(member =>
                        member.discord_id === checkedMemberId
                    );
                    const hasPendingRequest = state.requests.some(joinRequest =>
                        joinRequest.discord_id === checkedRequestId &&
                        joinRequest.status === "pending"
                    );

                    if (!nameExists && !alreadyInClan && !hasPendingRequest) {
                        state.clans.push({
                            id,
                            name,
                            name_key: nameKey,
                            owner_discord_id: ownerId,
                            created_at: createdAt
                        });
                    }

                    return { success: true };
                }

                if (normalizedSql.startsWith("insert or ignore into clan_members")) {
                    if (normalizedSql.includes("select id, owner_discord_id")) {
                        const [username, joinedAt, clanId, discordId] = parameters;
                        const clan = state.clans.find(candidate =>
                            candidate.id === clanId
                        );
                        const memberExists = state.members.some(member =>
                            member.discord_id === discordId
                        );

                        if (clan && !memberExists) {
                            state.members.push({
                                clan_id: clanId,
                                discord_id: clan.owner_discord_id,
                                discord_username: username,
                                joined_at: joinedAt
                            });
                        }
                    } else if (normalizedSql.includes("select r.clan_id")) {
                        const [joinedAt, requestId, ownerId] = parameters;
                        const joinRequest = state.requests.find(candidate =>
                            candidate.id === requestId && candidate.status === "pending"
                        );
                        const clan = state.clans.find(candidate =>
                            candidate.id === joinRequest?.clan_id &&
                            candidate.owner_discord_id === ownerId
                        );
                        const memberExists = state.members.some(member =>
                            member.discord_id === joinRequest?.discord_id
                        );

                        if (joinRequest && clan && !memberExists) {
                            state.members.push({
                                clan_id: joinRequest.clan_id,
                                discord_id: joinRequest.discord_id,
                                discord_username: joinRequest.discord_username,
                                joined_at: joinedAt
                            });
                        }
                    } else {
                        const [clanId, discordId, username, joinedAt, expectedClanId, checkedId] =
                            parameters;
                        const clanExists = state.clans.some(clan =>
                            clan.id === expectedClanId
                        );
                        const memberExists = state.members.some(member =>
                            member.discord_id === checkedId
                        );

                        if (clanExists && !memberExists) {
                            state.members.push({
                                clan_id: clanId,
                                discord_id: discordId,
                                discord_username: username,
                                joined_at: joinedAt
                            });
                        }
                    }

                    return { success: true };
                }

                if (normalizedSql.startsWith("insert or ignore into clan_join_requests")) {
                    const [
                        id,
                        clanId,
                        discordId,
                        username,
                        requestedAt,
                        expectedClanId,
                        checkedMemberId,
                        checkedRequestId
                    ] = parameters;
                    const clanExists = state.clans.some(clan =>
                        clan.id === expectedClanId
                    );
                    const memberExists = state.members.some(member =>
                        member.discord_id === checkedMemberId
                    );
                    const requestExists = state.requests.some(joinRequest =>
                        joinRequest.discord_id === checkedRequestId &&
                        joinRequest.status === "pending"
                    );

                    if (clanExists && !memberExists && !requestExists) {
                        state.requests.push({
                            id,
                            clan_id: clanId,
                            discord_id: discordId,
                            discord_username: username,
                            status: "pending",
                            requested_at: requestedAt,
                            reviewed_at: null,
                            reviewed_by: null
                        });
                    }

                    return { success: true };
                }

                if (normalizedSql.startsWith("update clan_join_requests")) {
                    const joinRequest = state.requests.find(candidate =>
                        candidate.id === parameters[normalizedSql.includes("reviewed_by") ? 2 : 1]
                    );

                    if (joinRequest && joinRequest.status === "pending") {
                        joinRequest.status = normalizedSql.includes("'approved'")
                            ? "approved"
                            : normalizedSql.includes("'rejected'")
                                ? "rejected"
                                : "cancelled";
                        joinRequest.reviewed_at = parameters[0];
                        joinRequest.reviewed_by = normalizedSql.includes("reviewed_by")
                            ? parameters[1]
                            : null;
                    }

                    return { success: true };
                }

                if (normalizedSql.startsWith("delete from clan_members")) {
                    if (normalizedSql.includes("where clan_id = ? and discord_id = ?")) {
                        const [clanId, discordId] = parameters;
                        state.members = state.members.filter(member =>
                            member.clan_id !== clanId || member.discord_id !== discordId
                        );
                    } else {
                        state.members = state.members.filter(member =>
                            member.clan_id !== parameters[0]
                        );
                    }

                    return { success: true };
                }

                if (normalizedSql.startsWith("delete from clans")) {
                    const deletedClanId = parameters[0];
                    state.requests = state.requests.filter(joinRequest =>
                        joinRequest.clan_id !== deletedClanId
                    );
                    state.clans = state.clans.filter(clan =>
                        clan.id !== deletedClanId
                    );
                    return { success: true };
                }

                throw new Error(`Unexpected clan D1 run query: ${normalizedSql}`);
            }
        };
    }

    return {
        state,
        prepare: statement,
        async batch(statements) {
            const results = [];

            for (const item of statements) {
                if (item.sql.startsWith("select ")) {
                    results.push(await item.all());
                } else {
                    results.push(await item.run());
                }
            }

            return results;
        }
    };
}

test("owner role takes precedence over list administrator", () => {
    const env = {
        DISCORD_OWNER_ID: "owner-id",
        DISCORD_ADMIN_IDS: "admin-id, owner-id"
    };

    assert.equal(roleForDiscordId("owner-id", env), "owner");
    assert.equal(roleForDiscordId("admin-id", env), "list-admin");
    assert.equal(roleForDiscordId("other-id", env), "user");
});

test("session token can be read before expiry and rejects tampering", async () => {
    const issuedAt = 1_800_000_000_000;
    const token = await createSessionToken(
        { id: "discord-id", username: "test-user" },
        sessionSecret,
        issuedAt
    );

    assert.deepEqual(
        await readSessionToken(token, sessionSecret, issuedAt),
        {
            id: "discord-id",
            username: "test-user",
            globalName: null,
            avatar: null
        }
    );
    assert.equal(
        await readSessionToken(`${token}tampered`, sessionSecret, issuedAt),
        null
    );
    assert.equal(
        await readSessionToken(token, sessionSecret, issuedAt + 8 * 24 * 60 * 60 * 1000),
        null
    );
});

test("player suggestions put exact names first and exclude already linked players", () => {
    const suggestions = findPlayerSuggestions(
        [
            { Player: "Zwariowanyy" },
            { Player: "Zwariowany" },
            { Player: "Different Player" }
        ],
        ["Zwariowany"],
        new Set(["zwariowanyy"])
    );

    assert.deepEqual(
        suggestions.map(candidate => [candidate.playerName, candidate.matchType]),
        [["Zwariowany", "exact"]]
    );
});

test("similar player names are shown as suggestions", () => {
    const suggestions = findPlayerSuggestions(
        [{ Player: "Zwariowany" }],
        ["Zwariowanyy"],
        new Set()
    );

    assert.deepEqual(
        suggestions.map(candidate => [candidate.playerName, candidate.matchType]),
        [["Zwariowany", "similar"]]
    );
});

test("level comments are public and scoped to their list and level", async () => {
    const db = createMockD1();
    db.state.comments.push(
        {
            id: "zcl-comment",
            list_key: "zcl",
            level_id: "ether-id",
            discord_id: "commenter-id",
            discord_username: "commenter",
            content: "Comment about Ether",
            created_at: 20
        },
        {
            id: "zll-comment",
            list_key: "zll",
            level_id: "ether-id",
            discord_id: "other-id",
            discord_username: "other",
            content: "Comment on another list",
            created_at: 30
        }
    );
    const env = {
        DB: db,
        ASSETS: {
            fetch: async request => {
                const isChallengeList = new URL(request.url).pathname.includes("/challenge/");
                return Response.json([
                    { id: isChallengeList ? "ether-id" : "zll-id" }
                ]);
            }
        }
    };

    const response = await worker.fetch(
        new Request("https://zll.example.com/api/comments?list=zcl&levelId=ether-id"),
        env
    );
    assert.equal(response.status, 200);
    assert.deepEqual((await response.json()).comments.map(comment => comment.id), [
        "zcl-comment"
    ]);

    const missingLevelResponse = await worker.fetch(
        new Request("https://zll.example.com/api/comments?list=zcl&levelId=missing"),
        env
    );
    assert.equal(missingLevelResponse.status, 404);
});

test("only signed-in users can post comments and authors or moderators can delete them", async () => {
    const db = createMockD1();
    const authorId = "comment-author-id";
    db.state.links.push(
        {
            list_key: "zcl",
            player_name: "Creator Player",
            discord_id: authorId,
            linked_by: "owner-id"
        },
        {
            list_key: "zcl",
            player_name: "Other Player",
            discord_id: "other-user-id",
            linked_by: "owner-id"
        }
    );
    const authorToken = await createSessionToken(
        { id: authorId, username: "commenter" },
        sessionSecret
    );
    const otherToken = await createSessionToken(
        { id: "other-user-id", username: "other-user" },
        sessionSecret
    );
    const env = {
        SESSION_SECRET: sessionSecret,
        DB: db,
        ASSETS: {
            fetch: async request => {
                const path = new URL(request.url).pathname;

                if (path.endsWith("/lists/challenge/levels.json")) {
                    return Response.json([{ id: "ether-id", name: "Ether" }]);
                }

                return Response.json([
                    {
                        Player: "Creator Player",
                        ChallengeDemons: ["ether-id"],
                        Verified: []
                    },
                    {
                        Player: "Other Player",
                        ChallengeDemons: [],
                        Verified: []
                    }
                ]);
            }
        }
    };
    const commentRequest = () => new Request("https://zll.example.com/api/comments", {
        method: "POST",
        headers: {
            "Content-Type": "application/json",
            Cookie: `__Host-zl_session=${authorToken}`
        },
        body: JSON.stringify({
            list: "zcl",
            levelId: "ether-id",
            content: "A useful comment"
        })
    });

    const anonymousResponse = await worker.fetch(
        new Request("https://zll.example.com/api/comments", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                list: "zcl",
                levelId: "ether-id",
                content: "Anonymous comment"
            })
        }),
        env
    );
    assert.equal(anonymousResponse.status, 401);

    const oversizedResponse = await worker.fetch(
        new Request("https://zll.example.com/api/comments", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Cookie: `__Host-zl_session=${authorToken}`
            },
            body: JSON.stringify({
                list: "zcl",
                levelId: "ether-id",
                content: "x".repeat(1001)
            })
        }),
        env
    );
    assert.equal(oversizedResponse.status, 400);

    const incompleteUserResponse = await worker.fetch(
        new Request("https://zll.example.com/api/comments", {
            method: "POST",
            headers: {
                "Content-Type": "application/json",
                Cookie: `__Host-zl_session=${otherToken}`
            },
            body: JSON.stringify({
                list: "zcl",
                levelId: "ether-id",
                content: "I did not complete this level"
            })
        }),
        env
    );
    assert.equal(incompleteUserResponse.status, 403);

    const response = await worker.fetch(commentRequest(), env);
    const { comment } = await response.json();
    assert.equal(response.status, 201);
    assert.equal(comment.discord_id, authorId);
    assert.equal(comment.discord_username, "commenter");
    assert.equal(comment.content, "A useful comment");
    assert.equal(db.state.comments.length, 1);

    const forbiddenDelete = await worker.fetch(
        new Request(`https://zll.example.com/api/comments/${comment.id}`, {
            method: "DELETE",
            headers: { Cookie: `__Host-zl_session=${otherToken}` }
        }),
        env
    );
    assert.equal(forbiddenDelete.status, 403);

    const deleteResponse = await worker.fetch(
        new Request(`https://zll.example.com/api/comments/${comment.id}`, {
            method: "DELETE",
            headers: { Cookie: `__Host-zl_session=${authorToken}` }
        }),
        env
    );
    assert.equal(deleteResponse.status, 204);
    assert.equal(db.state.comments.length, 0);
});

test("Discord login starts with a scoped OAuth redirect and CSRF state cookie", async () => {
    const env = {
        DISCORD_CLIENT_ID: "discord-client-id",
        DISCORD_CLIENT_SECRET: "discord-client-secret",
        DISCORD_REDIRECT_URI: "https://zll.example.com/auth/discord/callback",
        SESSION_SECRET: sessionSecret
    };
    const response = await worker.fetch(
        new Request("https://zll.example.com/auth/discord"),
        env
    );
    const authorizeUrl = new URL(response.headers.get("Location"));

    assert.equal(response.status, 302);
    assert.equal(authorizeUrl.origin, "https://discord.com");
    assert.equal(authorizeUrl.pathname, "/oauth2/authorize");
    assert.equal(authorizeUrl.searchParams.get("scope"), "identify");
    assert.equal(
        authorizeUrl.searchParams.get("redirect_uri"),
        env.DISCORD_REDIRECT_URI
    );
    assert.equal(authorizeUrl.searchParams.get("state")?.length, 43);
    assert.match(
        response.headers.get("Set-Cookie"),
        /__Host-zl_oauth_state=.*HttpOnly; Secure; SameSite=Lax/
    );
});

test("Discord callback rejects a missing or mismatched OAuth state", async () => {
    const env = {
        DISCORD_CLIENT_ID: "discord-client-id",
        DISCORD_CLIENT_SECRET: "discord-client-secret",
        DISCORD_REDIRECT_URI: "https://zll.example.com/auth/discord/callback",
        SESSION_SECRET: sessionSecret
    };
    const response = await worker.fetch(
        new Request(
            "https://zll.example.com/auth/discord/callback?code=unused&state=unexpected",
            { headers: { Cookie: "__Host-zl_oauth_state=expected" } }
        ),
        env
    );

    assert.equal(response.status, 400);
    assert.match(await response.text(), /state did not match/);

    const missingCookieResponse = await worker.fetch(
        new Request(
            "https://zll.example.com/auth/discord/callback?code=unused&state=state-123"
        ),
        env
    );

    assert.equal(missingCookieResponse.status, 400);
    assert.match(await missingCookieResponse.text(), /state cookie is missing/);
});

test("Discord callback creates a session and the API resolves its configured role", async () => {
    const db = createMockD1();
    const githubFiles = new Map([
        ["main/players.json", [{ Player: "site-owner", Demons: ["Existing Result"] }]],
        ["main/challenge-players.json", []]
    ]);
    const githubWriteCount = { value: 0 };
    const env = {
        DISCORD_CLIENT_ID: "discord-client-id",
        DISCORD_CLIENT_SECRET: "discord-client-secret",
        DISCORD_REDIRECT_URI: "https://zll.example.com/auth/discord/callback",
        SESSION_SECRET: sessionSecret,
        DISCORD_OWNER_ID: "owner-discord-id",
        GITHUB_TOKEN: "github-test-token",
        GITHUB_REPOSITORY: "Kubix005/ZL",
        GITHUB_BRANCH: "main",
        DB: db,
        ASSETS: {
            fetch: async request => {
                const filePath = new URL(request.url).pathname.endsWith("/players.json")
                    ? "main/players.json"
                    : "main/challenge-players.json";
                return Response.json(githubFiles.get(filePath));
            }
        }
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
        const requestUrl = new URL(String(url));

        if (requestUrl.href === "https://discord.com/api/oauth2/token") {
            return Response.json({ access_token: "discord-access-token" });
        }

        if (requestUrl.href === "https://discord.com/api/v10/users/@me") {
            return Response.json({
                id: "owner-discord-id",
                username: "site-owner"
            });
        }

        if (requestUrl.hostname === "api.github.com") {
            const filePath = requestUrl.pathname.split("/contents/")[1];

            if (options.method === "PUT") {
                const body = JSON.parse(options.body);
                githubFiles.set(
                    filePath,
                    JSON.parse(Buffer.from(body.content, "base64").toString("utf8"))
                );
                githubWriteCount.value += 1;
                return Response.json({ content: { path: filePath } });
            }

            const records = githubFiles.get(filePath);

            if (!records) {
                return Response.json({ message: "Not Found" }, { status: 404 });
            }

            return Response.json({
                sha: `sha-${filePath}`,
                content: Buffer.from(JSON.stringify(records), "utf8").toString("base64")
            });
        }

        throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
        const callbackResponse = await worker.fetch(
            new Request(
                "https://zll.example.com/auth/discord/callback?code=valid&state=state-123",
                { headers: { Cookie: "__Host-zl_oauth_state=state-123" } }
            ),
            env
        );
        const setCookie = callbackResponse.headers.get("Set-Cookie");
        const sessionToken = setCookie.match(/__Host-zl_session=([^;,]*)/)?.[1];

        assert.equal(callbackResponse.status, 302);
        assert.match(setCookie, /__Host-zl_oauth_state=; Path=\/; HttpOnly; Secure/);
        assert.ok(sessionToken);
        assert.deepEqual(githubFiles.get("main/players.json"), [
            { Player: "site-owner", Demons: ["Existing Result"] }
        ]);
        assert.deepEqual(githubFiles.get("main/challenge-players.json"), [
            {
                Player: "site-owner",
                ChallengeDemons: [],
                Verified: [],
                Built: [],
                DiscordId: "owner-discord-id"
            }
        ]);
        assert.deepEqual(
            db.state.links.map(({ list_key, player_name, discord_id }) =>
                [list_key, player_name, discord_id]
            ),
            [["zcl", "site-owner", "owner-discord-id"]]
        );

        const secondCallbackResponse = await worker.fetch(
            new Request(
                "https://zll.example.com/auth/discord/callback?code=valid&state=state-123",
                { headers: { Cookie: "__Host-zl_oauth_state=state-123" } }
            ),
            env
        );

        assert.equal(secondCallbackResponse.status, 302);
        assert.equal(githubWriteCount.value, 1);
        assert.equal(db.state.links.length, 1);

        const apiResponse = await worker.fetch(
            new Request("https://zll.example.com/api/me", {
                headers: { Cookie: `__Host-zl_session=${sessionToken}` }
            }),
            env
        );

        assert.deepEqual(await apiResponse.json(), {
            authenticated: true,
            user: {
                id: "owner-discord-id",
                username: "site-owner",
                globalName: null,
                avatar: null,
                role: "owner",
                profiles: [{ list: "zcl", playerName: "site-owner" }]
            }
        });

        githubFiles.get("main/challenge-players.json")[0]
            .ChallengeDemons.push("New Result");
        const accountResponse = await worker.fetch(
            new Request("https://zll.example.com/api/account", {
                headers: { Cookie: `__Host-zl_session=${sessionToken}` }
            }),
            env
        );
        const accountData = await accountResponse.json();

        assert.deepEqual(
            accountData.links.map(({ list, playerName, completions }) =>
                [list, playerName, completions]
            ),
            [["zcl", "site-owner", ["New Result"]]]
        );
        assert.deepEqual(
            accountData.suggestions.zll.map(({ playerName, matchType }) =>
                [playerName, matchType]
            ),
            [["site-owner", "exact"]]
        );

    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("only the configured owner can review player claims", async () => {
    const token = await createSessionToken(
        { id: "ordinary-user-id", username: "regular-user" },
        sessionSecret
    );
    const response = await worker.fetch(
        new Request("https://zll.example.com/api/owner/claims", {
            headers: { Cookie: `__Host-zl_session=${token}` }
        }),
        { SESSION_SECRET: sessionSecret }
    );

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), {
        error: "Owner access is required."
    });
});

test("Discord login moves an automatic profile link to an approved player", async () => {
    const discordId = "player-discord-id";
    const db = createMockD1();
    db.state.links.push({
        list_key: "zcl",
        player_name: "xMantis",
        discord_id: discordId
    });
    const githubFiles = new Map([
        ["main/players.json", []],
        ["main/challenge-players.json", [
            {
                Player: "xMantis",
                ChallengeDemons: ["Hotline"],
                Verified: ["Adam Mickiewicz"],
                Built: ["Adam Mickiewicz"]
            },
            {
                Player: "xMantiss",
                ChallengeDemons: [],
                Verified: [],
                Built: [],
                DiscordId: discordId
            }
        ]]
    ]);
    const env = {
        DISCORD_CLIENT_ID: "discord-client-id",
        DISCORD_CLIENT_SECRET: "discord-client-secret",
        DISCORD_REDIRECT_URI: "https://zll.example.com/auth/discord/callback",
        SESSION_SECRET: sessionSecret,
        GITHUB_TOKEN: "github-test-token",
        GITHUB_REPOSITORY: "Kubix005/ZL",
        GITHUB_BRANCH: "main",
        DB: db
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url, options = {}) => {
        const requestUrl = new URL(String(url));

        if (requestUrl.href === "https://discord.com/api/oauth2/token") {
            return Response.json({ access_token: "discord-access-token" });
        }

        if (requestUrl.href === "https://discord.com/api/v10/users/@me") {
            return Response.json({ id: discordId, username: "xMantiss" });
        }

        if (requestUrl.hostname === "api.github.com") {
            const filePath = requestUrl.pathname.split("/contents/")[1];

            if (options.method === "PUT") {
                const body = JSON.parse(options.body);
                githubFiles.set(
                    filePath,
                    JSON.parse(Buffer.from(body.content, "base64").toString("utf8"))
                );
                return Response.json({ content: { path: filePath } });
            }

            return Response.json({
                sha: `sha-${filePath}`,
                content: Buffer.from(JSON.stringify(githubFiles.get(filePath)), "utf8")
                    .toString("base64")
            });
        }

        throw new Error(`Unexpected fetch URL: ${url}`);
    };

    try {
        const response = await worker.fetch(
            new Request(
                "https://zll.example.com/auth/discord/callback?code=valid&state=state-123",
                { headers: { Cookie: "__Host-zl_oauth_state=state-123" } }
            ),
            env
        );

        assert.equal(response.status, 302);
        assert.deepEqual(githubFiles.get("main/challenge-players.json"), [
            {
                Player: "xMantis",
                ChallengeDemons: ["Hotline"],
                Verified: ["Adam Mickiewicz"],
                Built: ["Adam Mickiewicz"],
                DiscordId: discordId
            },
            {
                Player: "xMantiss",
                ChallengeDemons: [],
                Verified: [],
                Built: []
            }
        ]);
        assert.deepEqual(
            db.state.links.map(({ list_key, player_name, discord_id }) =>
                [list_key, player_name, discord_id]
            ),
            [
                ["zcl", "xMantis", discordId],
                ["zll", "xMantiss", discordId]
            ]
        );
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("public Discord user directory groups verified player links and serves profiles", async () => {
    const verifiedId = "123456789012345678";
    const otherId = "234567890123456789";
    const links = [
        { discord_id: verifiedId, list_key: "zll", player_name: "ZLL Player" },
        { discord_id: verifiedId, list_key: "zcl", player_name: "ZCL Player" },
        { discord_id: otherId, list_key: "zll", player_name: "Other Player" }
    ];
    const claims = [
        {
            discord_id: verifiedId,
            discord_username: "current-name",
            status: "approved",
            reviewed_at: 200,
            created_at: 20
        },
        {
            discord_id: verifiedId,
            discord_username: "old-name",
            status: "approved",
            reviewed_at: 100,
            created_at: 10
        },
        // Intentionally no approved claim: automatic player links need a fallback.
    ];
    const memberships = [
        { discord_id: verifiedId, id: "clan-1", name: "Clan One" }
    ];
    const db = {
        prepare(sql) {
            const normalizedSql = sql.replace(/\s+/g, " ").trim().toLowerCase();
            let parameters = [];

            return {
                bind(...values) {
                    parameters = values;
                    return this;
                },
                async all() {
                    if (normalizedSql.includes("from clan_members m join clans c")) {
                        return {
                            results: memberships.filter(member =>
                                !parameters.length || member.discord_id === parameters[0]
                            )
                        };
                    }

                    if (normalizedSql.includes("from player_links")) {
                        const results = (parameters.length
                            ? links.filter(link => link.discord_id === parameters[0])
                            : links).sort((left, right) =>
                            left.list_key.localeCompare(right.list_key) ||
                            left.player_name.localeCompare(right.player_name)
                        );
                        return { results };
                    }

                    if (normalizedSql.includes("from player_claims")) {
                        const results = claims
                            .filter(claim =>
                                claim.status === "approved" &&
                                (!parameters.length || claim.discord_id === parameters[0])
                            )
                            .sort((left, right) =>
                                right.reviewed_at - left.reviewed_at ||
                                right.created_at - left.created_at
                            );
                        return { results };
                    }

                    throw new Error(`Unexpected public user query: ${normalizedSql}`);
                }
            };
        }
    };

    const directoryResponse = await worker.fetch(
        new Request("https://zll.example.com/api/users"),
        { DB: db }
    );
    const directory = await directoryResponse.json();

    assert.equal(directoryResponse.status, 200);
    assert.equal(directory.users.length, 2);
    assert.deepEqual(
        directory.users.find(user => user.id === verifiedId),
        {
            id: verifiedId,
            username: "current-name",
            clan: { id: "clan-1", name: "Clan One" },
            profiles: [
                { list: "zcl", playerName: "ZCL Player" },
                { list: "zll", playerName: "ZLL Player" }
            ]
        }
    );
    assert.equal(directory.users.find(user => user.id === otherId).clan, null);
    assert.equal(
        directory.users.find(user => user.id === otherId).username,
        `Discord ${otherId}`
    );

    const profileResponse = await worker.fetch(
        new Request(`https://zll.example.com/api/users/${verifiedId}`),
        { DB: db }
    );
    assert.deepEqual(await profileResponse.json(), {
        user: {
            id: verifiedId,
            username: "current-name",
            clan: { id: "clan-1", name: "Clan One" },
            profiles: [
                { list: "zcl", playerName: "ZCL Player" },
                { list: "zll", playerName: "ZLL Player" }
            ]
        }
    });

    const invalidIdResponse = await worker.fetch(
        new Request("https://zll.example.com/api/users/not-a-discord-id"),
        { DB: db }
    );
    assert.equal(invalidIdResponse.status, 400);
});

test("an authenticated user can open their own Discord profile before linking a player", async () => {
    const userId = "345678901234567890";
    const token = await createSessionToken(
        { id: userId, username: "not-linked-yet" },
        sessionSecret
    );
    const response = await worker.fetch(
        new Request(`https://zll.example.com/api/users/${userId}`, {
            headers: { Cookie: `__Host-zl_session=${token}` }
        }),
        { SESSION_SECRET: sessionSecret }
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
        user: {
            id: userId,
            username: "not-linked-yet",
            profiles: []
        }
    });
});

test("authenticated level submissions send validated details to the Discord webhook", async () => {
    const token = await createSessionToken(
        { id: "player-discord-id", username: "level-player" },
        sessionSecret
    );
    const webhook = "https://discord.com/api/webhooks/123456789012345678/test-token";
    const env = {
        SESSION_SECRET: sessionSecret,
        DISCORD_OWNER_ID: "123456789012345678",
        DISCORD_CLAIM_WEBHOOK: webhook
    };
    const originalFetch = globalThis.fetch;
    let sentMessage;
    globalThis.fetch = async (url, options) => {
        assert.equal(String(url), webhook);
        assert.equal(options.method, "POST");
        sentMessage = JSON.parse(options.body);
        return new Response(null, { status: 204 });
    };

    try {
        const response = await worker.fetch(
            new Request("https://zll.example.com/api/level-submissions", {
                method: "POST",
                headers: {
                    Cookie: `__Host-zl_session=${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    list: "zcl",
                    levelId: "123456",
                    levelName: "Example level",
                    videoUrl: "https://youtu.be/example",
                    notes: "Verified completion"
                })
            }),
            env
        );

        assert.equal(response.status, 202);
        assert.deepEqual(await response.json(), { submitted: true });
        assert.deepEqual(sentMessage.allowed_mentions, {
            parse: [],
            users: ["123456789012345678"]
        });
        assert.equal(sentMessage.embeds[0].fields[0].value, "ZCL");
        assert.equal(sentMessage.embeds[0].fields[1].value, "123456");
        assert.equal(sentMessage.embeds[0].fields[2].value, "Example level");
        assert.equal(sentMessage.embeds[0].fields[3].value, "https://youtu.be/example");
        assert.equal(
            sentMessage.embeds[0].fields[4].value,
            "level-player (player-discord-id)"
        );
        assert.equal(sentMessage.embeds[0].fields[5].value, "Verified completion");
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("level submissions require login and reject non-HTTPS video URLs", async () => {
    const token = await createSessionToken(
        { id: "player-discord-id", username: "level-player" },
        sessionSecret
    );
    const env = {
        SESSION_SECRET: sessionSecret,
        DISCORD_OWNER_ID: "123456789012345678",
        DISCORD_CLAIM_WEBHOOK:
            "https://discord.com/api/webhooks/123456789012345678/test-token"
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => {
        throw new Error("Webhook should not be called for invalid submissions.");
    };

    try {
        const unauthenticatedResponse = await worker.fetch(
            new Request("https://zll.example.com/api/level-submissions", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({})
            }),
            env
        );
        assert.equal(unauthenticatedResponse.status, 401);

        const invalidResponse = await worker.fetch(
            new Request("https://zll.example.com/api/level-submissions", {
                method: "POST",
                headers: {
                    Cookie: `__Host-zl_session=${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    list: "zll",
                    levelId: "123456",
                    levelName: "Example level",
                    videoUrl: "http://example.com/video"
                })
            }),
            env
        );
        assert.equal(invalidResponse.status, 400);
        assert.match((await invalidResponse.json()).error, /HTTPS/);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("level submissions report webhook delivery failures", async () => {
    const token = await createSessionToken(
        { id: "player-discord-id", username: "level-player" },
        sessionSecret
    );
    const env = {
        SESSION_SECRET: sessionSecret,
        DISCORD_OWNER_ID: "123456789012345678",
        DISCORD_CLAIM_WEBHOOK:
            "https://discord.com/api/webhooks/123456789012345678/test-token"
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async () => new Response(null, { status: 503 });

    try {
        const response = await worker.fetch(
            new Request("https://zll.example.com/api/level-submissions", {
                method: "POST",
                headers: {
                    Cookie: `__Host-zl_session=${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    list: "zll",
                    levelId: "123456",
                    levelName: "Example level",
                    videoUrl: "https://youtu.be/example"
                })
            }),
            env
        );

        assert.equal(response.status, 502);
        assert.match((await response.json()).error, /Discord/);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("owner approval replaces an automatic Discord profile with the requested player", async () => {
    const db = createMockD1();
    db.state.links.push({
        list_key: "zll",
        player_name: "Kicek1146_2",
        discord_id: "player-discord-id",
        linked_by: "player-discord-id"
    });
    const playerToken = await createSessionToken(
        { id: "player-discord-id", username: "Kicek1146_2" },
        sessionSecret
    );
    const ownerId = "123456789012345678";
    const ownerToken = await createSessionToken(
        { id: ownerId, username: "site-owner" },
        sessionSecret
    );
    const zllPlayers = [{
        Player: "Kicek1146_2",
        Demons: [],
        DiscordId: "player-discord-id"
    }, {
        Player: "Ludwiczek",
        Demons: ["Stereo Timing", "Ball Knowledge"]
    }];
    const env = {
        SESSION_SECRET: sessionSecret,
        DISCORD_OWNER_ID: ownerId,
        DISCORD_CLAIM_WEBHOOK: "https://discord.com/api/webhooks/123456789012345678/test-token",
        DB: db,
        ASSETS: {
            fetch: async request => Response.json(
                new URL(request.url).pathname.endsWith("/players.json")
                    ? zllPlayers
                    : []
            )
        }
    };
    const originalFetch = globalThis.fetch;
    let notificationCount = 0;
    globalThis.fetch = async url => {
        assert.equal(
            String(url),
            env.DISCORD_CLAIM_WEBHOOK
        );
        notificationCount += 1;
        return new Response(null, { status: 204 });
    };

    try {
        const unknownPlayerResponse = await worker.fetch(
            new Request("https://zll.example.com/api/player-claims", {
                method: "POST",
                headers: {
                    Cookie: `__Host-zl_session=${playerToken}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ list: "zll", playerName: "Not a player" })
            }),
            env
        );
        assert.equal(unknownPlayerResponse.status, 404);

        const claimResponse = await worker.fetch(
            new Request("https://zll.example.com/api/player-claims", {
                method: "POST",
                headers: {
                    Cookie: `__Host-zl_session=${playerToken}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ list: "zll", playerName: "Ludwiczek" })
            }),
            env
        );
        const claim = await claimResponse.json();

        assert.equal(claimResponse.status, 202);
        assert.equal(claim.status, "pending");
        assert.equal(notificationCount, 1);
        assert.equal(db.state.claims[0].notification_status, "sent");

        const pendingResponse = await worker.fetch(
            new Request("https://zll.example.com/api/owner/claims", {
                headers: { Cookie: `__Host-zl_session=${ownerToken}` }
            }),
            env
        );

        assert.equal((await pendingResponse.json()).claims.length, 1);
        assert.equal(db.state.claims[0].discord_username, "Kicek1146_2");
        assert.equal(db.state.claims[0].player_name, "Ludwiczek");

        const approvalResponse = await worker.fetch(
            new Request(
                `https://zll.example.com/api/owner/claims/${claim.claimId}/approve`,
                {
                    method: "POST",
                    headers: { Cookie: `__Host-zl_session=${ownerToken}` }
                }
            ),
            env
        );

        assert.deepEqual(await approvalResponse.json(), {
            claimId: claim.claimId,
            status: "approved"
        });
        assert.equal(db.state.links.length, 1);
        assert.deepEqual(
            db.state.links.map(({ list_key, player_name, discord_id, linked_by }) =>
                [list_key, player_name, discord_id, linked_by]
            ),
            [["zll", "Ludwiczek", "player-discord-id", ownerId]]
        );

        const accountResponse = await worker.fetch(
            new Request("https://zll.example.com/api/account", {
                headers: { Cookie: `__Host-zl_session=${playerToken}` }
            }),
            env
        );
        const account = await accountResponse.json();

        assert.deepEqual(account.links[0].completions, [
            "Stereo Timing",
            "Ball Knowledge"
        ]);
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test("players can create, join, leave, and disband clans", async () => {
    const db = createMockClanD1();
    const ownerToken = await createSessionToken(
        { id: "clan-owner-id", username: "clan-owner" },
        sessionSecret
    );
    const memberToken = await createSessionToken(
        { id: "clan-member-id", username: "clan-member" },
        sessionSecret
    );
    const env = { SESSION_SECRET: sessionSecret, DB: db };
    const createResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            method: "POST",
            headers: {
                Cookie: `__Host-zl_session=${ownerToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ name: "Level Masters" })
        }),
        env
    );
    const created = await createResponse.json();

    assert.equal(createResponse.status, 201);
    assert.equal(created.name, "Level Masters");

    const availableClansResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            headers: { Cookie: `__Host-zl_session=${memberToken}` }
        }),
        env
    );
    const availableClans = await availableClansResponse.json();

    assert.equal(availableClansResponse.status, 200);
    assert.equal(availableClans.clans[0].name, "Level Masters");
    assert.equal(availableClans.clans[0].isMember, false);

    const joinResponse = await worker.fetch(
        new Request(`https://zll.example.com/api/clans/${created.clanId}/join`, {
            method: "POST",
            headers: { Cookie: `__Host-zl_session=${memberToken}` }
        }),
        env
    );
    const joinRequest = await joinResponse.json();

    assert.deepEqual(joinRequest, {
        requestId: db.state.requests[0].id,
        clanId: created.clanId,
        status: "pending"
    });
    assert.equal(joinResponse.status, 202);
    assert.equal(db.state.members.length, 1);

    const unauthorizedApproval = await worker.fetch(
        new Request(
            `https://zll.example.com/api/clan-requests/${joinRequest.requestId}/approve`,
            {
                method: "POST",
                headers: { Cookie: `__Host-zl_session=${memberToken}` }
            }
        ),
        env
    );

    assert.equal(unauthorizedApproval.status, 403);

    const pendingListResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            headers: { Cookie: `__Host-zl_session=${ownerToken}` }
        }),
        env
    );
    const ownerClanList = await pendingListResponse.json();

    assert.deepEqual(ownerClanList.clans[0].requests, [{
        id: joinRequest.requestId,
        username: "clan-member",
        requestedAt: db.state.requests[0].requested_at
    }]);

    const approvalResponse = await worker.fetch(
        new Request(
            `https://zll.example.com/api/clan-requests/${joinRequest.requestId}/approve`,
            {
                method: "POST",
                headers: { Cookie: `__Host-zl_session=${ownerToken}` }
            }
        ),
        env
    );

    assert.deepEqual(await approvalResponse.json(), {
        requestId: joinRequest.requestId,
        status: "approved"
    });

    db.state.links.push(
        {
            discord_id: "clan-owner-id",
            list_key: "zll",
            player_name: "owner-player"
        },
        {
            discord_id: "clan-member-id",
            list_key: "zcl",
            player_name: "member-player"
        }
    );
    const listResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            headers: { Cookie: `__Host-zl_session=${memberToken}` }
        }),
        env
    );
    const listedClans = await listResponse.json();

    assert.deepEqual(listedClans.clans[0], {
        id: created.clanId,
        name: "Level Masters",
        createdAt: db.state.clans[0].created_at,
        memberCount: 2,
        isMember: true,
        isOwner: false,
        requests: [],
        members: [
            {
                username: "clan-owner",
                joinedAt: db.state.members[0].joined_at,
                isOwner: true,
                profiles: [{ list: "zll", playerName: "owner-player" }]
            },
            {
                username: "clan-member",
                joinedAt: db.state.members[1].joined_at,
                isOwner: false,
                profiles: [{ list: "zcl", playerName: "member-player" }]
            }
        ]
    });

    const leaveResponse = await worker.fetch(
        new Request(`https://zll.example.com/api/clans/${created.clanId}/leave`, {
            method: "POST",
            headers: { Cookie: `__Host-zl_session=${memberToken}` }
        }),
        env
    );

    assert.deepEqual(await leaveResponse.json(), {
        clanId: created.clanId,
        left: true
    });

    const disbandResponse = await worker.fetch(
        new Request(`https://zll.example.com/api/clans/${created.clanId}/disband`, {
            method: "POST",
            headers: { Cookie: `__Host-zl_session=${ownerToken}` }
        }),
        env
    );

    assert.deepEqual(await disbandResponse.json(), {
        clanId: created.clanId,
        disbanded: true
    });
    assert.equal(db.state.clans.length, 0);
    assert.equal(db.state.members.length, 0);
    assert.equal(db.state.requests.length, 0);
});

test("clan join requests can be cancelled by requesters and rejected by creators", async () => {
    const db = createMockClanD1();
    const ownerToken = await createSessionToken(
        { id: "request-owner-id", username: "request-owner" },
        sessionSecret
    );
    const requesterToken = await createSessionToken(
        { id: "request-player-id", username: "request-player" },
        sessionSecret
    );
    const env = { SESSION_SECRET: sessionSecret, DB: db };
    const createResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            method: "POST",
            headers: {
                Cookie: `__Host-zl_session=${ownerToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ name: "Request Clan" })
        }),
        env
    );
    const { clanId } = await createResponse.json();

    const requestResponse = await worker.fetch(
        new Request(`https://zll.example.com/api/clans/${clanId}/join`, {
            method: "POST",
            headers: { Cookie: `__Host-zl_session=${requesterToken}` }
        }),
        env
    );
    const firstRequest = await requestResponse.json();

    const cancelResponse = await worker.fetch(
        new Request(
            `https://zll.example.com/api/clan-requests/${firstRequest.requestId}/cancel`,
            {
                method: "POST",
                headers: { Cookie: `__Host-zl_session=${requesterToken}` }
            }
        ),
        env
    );

    assert.deepEqual(await cancelResponse.json(), {
        requestId: firstRequest.requestId,
        status: "cancelled"
    });

    const secondRequestResponse = await worker.fetch(
        new Request(`https://zll.example.com/api/clans/${clanId}/join`, {
            method: "POST",
            headers: { Cookie: `__Host-zl_session=${requesterToken}` }
        }),
        env
    );
    const secondRequest = await secondRequestResponse.json();
    const rejectResponse = await worker.fetch(
        new Request(
            `https://zll.example.com/api/clan-requests/${secondRequest.requestId}/reject`,
            {
                method: "POST",
                headers: { Cookie: `__Host-zl_session=${ownerToken}` }
            }
        ),
        env
    );

    assert.deepEqual(await rejectResponse.json(), {
        requestId: secondRequest.requestId,
        status: "rejected"
    });
    assert.equal(db.state.members.length, 1);
    assert.deepEqual(
        db.state.requests.map(joinRequest => joinRequest.status),
        ["cancelled", "rejected"]
    );
});

test("clan creation validates names and enforces a single clan per player", async () => {
    const db = createMockClanD1();
    const playerToken = await createSessionToken(
        { id: "clan-player-id", username: "clan-player" },
        sessionSecret
    );
    const otherPlayerToken = await createSessionToken(
        { id: "other-clan-player-id", username: "other-clan-player" },
        sessionSecret
    );
    const env = { SESSION_SECRET: sessionSecret, DB: db };
    const invalidResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            method: "POST",
            headers: {
                Cookie: `__Host-zl_session=${playerToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ name: "x" })
        }),
        env
    );

    assert.equal(invalidResponse.status, 400);

    const createResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            method: "POST",
            headers: {
                Cookie: `__Host-zl_session=${playerToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ name: "Polish Clan" })
        }),
        env
    );
    const created = await createResponse.json();
    const secondCreateResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            method: "POST",
            headers: {
                Cookie: `__Host-zl_session=${playerToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ name: "Another Clan" })
        }),
        env
    );
    const duplicateNameResponse = await worker.fetch(
        new Request("https://zll.example.com/api/clans", {
            method: "POST",
            headers: {
                Cookie: `__Host-zl_session=${otherPlayerToken}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify({ name: "polish clan" })
        }),
        env
    );

    assert.equal(createResponse.status, 201);
    assert.equal(secondCreateResponse.status, 409);
    assert.equal(duplicateNameResponse.status, 409);
    assert.equal(db.state.clans.length, 1);
});
