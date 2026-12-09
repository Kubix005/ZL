import assert from "node:assert/strict";
import test from "node:test";
import {
    createSessionToken,
    readSessionToken,
    roleForDiscordId
} from "../worker.mjs";
import worker from "../worker.mjs";

const sessionSecret = "test-session-secret-with-at-least-32-characters";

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
        { id: "discord-id", username: "test-user", avatar: null }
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
                avatar: null,
                role: "owner"
            }
        });
    } finally {
        globalThis.fetch = originalFetch;
    }
});
