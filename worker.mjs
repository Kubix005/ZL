const SESSION_COOKIE = "__Host-zl_session";
const OAUTH_STATE_COOKIE = "__Host-zl_oauth_state";
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;
const OAUTH_STATE_MAX_AGE = 60 * 5;
const encoder = new TextEncoder();

function jsonResponse(data, status = 200, headers = {}) {
    const responseHeaders = new Headers({
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store"
    });

    for (const [name, value] of Object.entries(headers)) {
        if (name.toLowerCase() === "set-cookie" && Array.isArray(value)) {
            value.forEach(cookie => responseHeaders.append("Set-Cookie", cookie));
        } else {
            responseHeaders.set(name, value);
        }
    }

    return new Response(JSON.stringify(data), {
        status,
        headers: responseHeaders
    });
}

function textResponse(message, status = 400, headers = {}) {
    const responseHeaders = new Headers({
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store"
    });

    for (const [name, value] of Object.entries(headers)) {
        if (name.toLowerCase() === "set-cookie" && Array.isArray(value)) {
            value.forEach(cookie => responseHeaders.append("Set-Cookie", cookie));
        } else {
            responseHeaders.set(name, value);
        }
    }

    return new Response(message, {
        status,
        headers: responseHeaders
    });
}

function cookieValue(request, name) {
    const cookieHeader = request.headers.get("Cookie") ?? "";
    const cookie = cookieHeader
        .split(";")
        .map(part => part.trim())
        .find(part => part.startsWith(`${name}=`));

    return cookie ? cookie.slice(name.length + 1) : null;
}

function encodeBase64Url(bytes) {
    let binary = "";

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary)
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replace(/=+$/, "");
}

function decodeBase64Url(value) {
    try {
        const base64 = value
            .replaceAll("-", "+")
            .replaceAll("_", "/")
            .padEnd(Math.ceil(value.length / 4) * 4, "=");
        const binary = atob(base64);

        return Uint8Array.from(binary, character => character.charCodeAt(0));
    } catch {
        return null;
    }
}

async function getSigningKey(secret, usages) {
    return crypto.subtle.importKey(
        "raw",
        encoder.encode(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        usages
    );
}

export async function createSessionToken(user, secret, now = Date.now()) {
    const payload = {
        id: user.id,
        username: user.username,
        avatar: user.avatar ?? null,
        exp: Math.floor(now / 1000) + SESSION_MAX_AGE
    };
    const encodedPayload = encodeBase64Url(encoder.encode(JSON.stringify(payload)));
    const key = await getSigningKey(secret, ["sign"]);
    const signature = await crypto.subtle.sign(
        "HMAC",
        key,
        encoder.encode(encodedPayload)
    );

    return `${encodedPayload}.${encodeBase64Url(new Uint8Array(signature))}`;
}

export async function readSessionToken(token, secret, now = Date.now()) {
    const [encodedPayload, encodedSignature, ...extraParts] = token.split(".");

    if (!encodedPayload || !encodedSignature || extraParts.length > 0) {
        return null;
    }

    const signature = decodeBase64Url(encodedSignature);

    if (!signature) {
        return null;
    }

    const key = await getSigningKey(secret, ["verify"]);
    const isValid = await crypto.subtle.verify(
        "HMAC",
        key,
        signature,
        encoder.encode(encodedPayload)
    );

    if (!isValid) {
        return null;
    }

    const payloadBytes = decodeBase64Url(encodedPayload);

    if (!payloadBytes) {
        return null;
    }

    let payload;

    try {
        payload = JSON.parse(new TextDecoder().decode(payloadBytes));
    } catch {
        return null;
    }

    if (
        typeof payload.id !== "string" ||
        typeof payload.username !== "string" ||
        !Number.isInteger(payload.exp) ||
        payload.exp <= Math.floor(now / 1000)
    ) {
        return null;
    }

    return {
        id: payload.id,
        username: payload.username,
        avatar: typeof payload.avatar === "string" ? payload.avatar : null
    };
}

export function roleForDiscordId(discordId, env) {
    if (env.DISCORD_OWNER_ID && discordId === env.DISCORD_OWNER_ID.trim()) {
        return "owner";
    }

    const adminIds = (env.DISCORD_ADMIN_IDS ?? "")
        .split(",")
        .map(id => id.trim())
        .filter(Boolean);

    return adminIds.includes(discordId) ? "list-admin" : "user";
}

function sessionCookie(value, maxAge) {
    return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function stateCookie(value, maxAge) {
    return `${OAUTH_STATE_COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

function clearAuthCookies() {
    return [
        sessionCookie("", 0),
        stateCookie("", 0)
    ];
}

function requiredOAuthSettings(env) {
    const missing = [
        "DISCORD_CLIENT_ID",
        "DISCORD_CLIENT_SECRET",
        "DISCORD_REDIRECT_URI",
        "SESSION_SECRET"
    ].filter(name => !env[name]);

    if (missing.length > 0) {
        return `Missing Cloudflare configuration: ${missing.join(", ")}.`;
    }

    if (env.SESSION_SECRET.length < 32) {
        return "SESSION_SECRET must contain at least 32 characters.";
    }

    let redirectUri;

    try {
        redirectUri = new URL(env.DISCORD_REDIRECT_URI);
    } catch {
        return "DISCORD_REDIRECT_URI must be a valid HTTPS URL.";
    }

    if (
        redirectUri.protocol !== "https:" ||
        redirectUri.pathname !== "/auth/discord/callback"
    ) {
        return "DISCORD_REDIRECT_URI must use HTTPS and end with /auth/discord/callback.";
    }

    return null;
}

function clearStateHeader() {
    return { "Set-Cookie": [stateCookie("", 0)] };
}

async function startDiscordLogin(request, env) {
    const settingsError = requiredOAuthSettings(env);

    if (settingsError) {
        return textResponse(settingsError, 503);
    }

    const currentOrigin = new URL(request.url).origin;
    const redirectUri = new URL(env.DISCORD_REDIRECT_URI);

    if (redirectUri.origin !== currentOrigin) {
        return textResponse(
            "DISCORD_REDIRECT_URI must use the current site's origin.",
            503
        );
    }

    const stateBytes = crypto.getRandomValues(new Uint8Array(32));
    const state = encodeBase64Url(stateBytes);
    const authorizeUrl = new URL("https://discord.com/oauth2/authorize");
    authorizeUrl.search = new URLSearchParams({
        client_id: env.DISCORD_CLIENT_ID,
        redirect_uri: env.DISCORD_REDIRECT_URI,
        response_type: "code",
        scope: "identify",
        state
    }).toString();

    const headers = new Headers({
        Location: authorizeUrl.toString(),
        "Cache-Control": "no-store"
    });
    headers.append("Set-Cookie", stateCookie(state, OAUTH_STATE_MAX_AGE));

    return new Response(null, { status: 302, headers });
}

async function finishDiscordLogin(request, env) {
    const settingsError = requiredOAuthSettings(env);

    if (settingsError) {
        return textResponse(settingsError, 503, clearStateHeader());
    }

    const requestUrl = new URL(request.url);
    const state = requestUrl.searchParams.get("state");
    const savedState = cookieValue(request, OAUTH_STATE_COOKIE);
    const code = requestUrl.searchParams.get("code");

    if (requestUrl.searchParams.has("error")) {
        return textResponse(
            "Discord login was cancelled or denied.",
            400,
            clearStateHeader()
        );
    }

    if (!state || !savedState || state !== savedState || !code) {
        return textResponse(
            "Discord login could not be verified. Please try again.",
            400,
            clearStateHeader()
        );
    }

    const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            client_id: env.DISCORD_CLIENT_ID,
            client_secret: env.DISCORD_CLIENT_SECRET,
            grant_type: "authorization_code",
            code,
            redirect_uri: env.DISCORD_REDIRECT_URI
        })
    });

    if (!tokenResponse.ok) {
        return textResponse(
            "Discord could not verify the authorization code. Please try again.",
            502,
            clearStateHeader()
        );
    }

    const tokenData = await tokenResponse.json();

    if (typeof tokenData.access_token !== "string") {
        return textResponse(
            "Discord returned an invalid access token response.",
            502,
            clearStateHeader()
        );
    }

    const userResponse = await fetch("https://discord.com/api/v10/users/@me", {
        headers: { Authorization: `Bearer ${tokenData.access_token}` }
    });

    if (!userResponse.ok) {
        return textResponse(
            "Discord could not return the signed-in user.",
            502,
            clearStateHeader()
        );
    }

    const user = await userResponse.json();

    if (
        typeof user.id !== "string" ||
        typeof user.username !== "string"
    ) {
        return textResponse(
            "Discord returned an invalid user profile.",
            502,
            clearStateHeader()
        );
    }

    const token = await createSessionToken(user, env.SESSION_SECRET);

    const headers = new Headers({
        Location: new URL("/", request.url).toString(),
        "Cache-Control": "no-store"
    });
    headers.append("Set-Cookie", sessionCookie(token, SESSION_MAX_AGE));
    headers.append("Set-Cookie", stateCookie("", 0));

    return new Response(null, {
        status: 302,
        headers
    });
}

async function getCurrentUser(request, env) {
    if (!env.SESSION_SECRET) {
        return jsonResponse({ error: "SESSION_SECRET is not configured." }, 503);
    }

    const token = cookieValue(request, SESSION_COOKIE);
    const user = token
        ? await readSessionToken(token, env.SESSION_SECRET)
        : null;

    if (!user) {
        return jsonResponse({ authenticated: false });
    }

    return jsonResponse({
        authenticated: true,
        user: {
            id: user.id,
            username: user.username,
            avatar: user.avatar,
            role: roleForDiscordId(user.id, env)
        }
    });
}

function logout(request) {
    if (request.method !== "POST") {
        return textResponse("Method not allowed.", 405, {
            Allow: "POST"
        });
    }

    return jsonResponse({ loggedOut: true }, 200, {
        "Set-Cookie": clearAuthCookies()
    });
}

export default {
    async fetch(request, env) {
        const url = new URL(request.url);

        if (url.pathname === "/auth/discord") {
            return request.method === "GET"
                ? startDiscordLogin(request, env)
                : textResponse("Method not allowed.", 405, { Allow: "GET" });
        }

        if (url.pathname === "/auth/discord/callback") {
            return request.method === "GET"
                ? finishDiscordLogin(request, env)
                : textResponse("Method not allowed.", 405, { Allow: "GET" });
        }

        if (url.pathname === "/auth/logout") {
            return logout(request);
        }

        if (url.pathname === "/api/me") {
            return request.method === "GET"
                ? getCurrentUser(request, env)
                : textResponse("Method not allowed.", 405, { Allow: "GET" });
        }

        if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/api/")) {
            return textResponse("Not found.", 404);
        }

        return env.ASSETS.fetch(request);
    }
};
