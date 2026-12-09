import assert from "node:assert/strict";
import test from "node:test";
import {
    createSessionToken,
    findPlayerSuggestions,
    readSessionToken,
    roleForDiscordId
} from "../worker.mjs";
import worker from "../worker.mjs";

const sessionSecret = "test-session-secret-with-at-least-32-characters";

function createMockD1() {
    const state = { claims: [], links: [] };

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

                throw new Error(`Unexpected D1 first query: ${normalizedSql}`);
            },
            async all() {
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
                if (item.sql.startsWith("insert or ignore into player_links")) {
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
    assert.match(await response.text(), /could not be verified/);
});

test("Discord callback creates a session and the API resolves its configured role", async () => {
    const env = {
        DISCORD_CLIENT_ID: "discord-client-id",
        DISCORD_CLIENT_SECRET: "discord-client-secret",
        DISCORD_REDIRECT_URI: "https://zll.example.com/auth/discord/callback",
        SESSION_SECRET: sessionSecret,
        DISCORD_OWNER_ID: "owner-discord-id"
    };
    const originalFetch = globalThis.fetch;
    globalThis.fetch = async url => {
        if (String(url) === "https://discord.com/api/v10/oauth2/token") {
            return Response.json({ access_token: "discord-access-token" });
        }

        if (String(url) === "https://discord.com/api/v10/users/@me") {
            return Response.json({
                id: "owner-discord-id",
                username: "site-owner"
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
                role: "owner"
            }
        });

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

test("owner approval links the existing player record to the Discord account", async () => {
    const db = createMockD1();
    const playerToken = await createSessionToken(
        { id: "player-discord-id", username: "Zwariowanyy" },
        sessionSecret
    );
    const ownerId = "123456789012345678";
    const ownerToken = await createSessionToken(
        { id: ownerId, username: "site-owner" },
        sessionSecret
    );
    const zllPlayers = [{
        Player: "Zwariowanyy",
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
        const claimResponse = await worker.fetch(
            new Request("https://zll.example.com/api/player-claims", {
                method: "POST",
                headers: {
                    Cookie: `__Host-zl_session=${playerToken}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ list: "zll", playerName: "Zwariowanyy" })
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
