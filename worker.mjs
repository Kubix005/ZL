const SESSION_COOKIE = "__Host-zl_session";
const OAUTH_STATE_COOKIE = "__Host-zl_oauth_state";
const SESSION_MAX_AGE = 60 * 60 * 24 * 7;
const OAUTH_STATE_MAX_AGE = 60 * 5;
const MAX_LEVEL_COMMENT_LENGTH = 1000;
const encoder = new TextEncoder();
const PLAYER_LISTS = {
    zll: {
        file: "/players.json",
        completionFields: ["Demons"]
    },
    zcl: {
        file: "/challenge-players.json",
        completionFields: ["ChallengeDemons", "Verified"]
    }
};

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
        globalName: typeof user.global_name === "string"
            ? user.global_name
            : null,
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
        globalName: typeof payload.globalName === "string"
            ? payload.globalName
            : null,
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
        const errorMessage = !state
            ? "Discord did not return an OAuth state. Start a new login attempt."
            : !savedState
                ? "The OAuth state cookie is missing. Start login again from the same browser and site."
                : state !== savedState
                    ? "The OAuth state did not match. Start a new login attempt and do not reuse an old Discord tab."
                    : "Discord did not return an authorization code. Start a new login attempt.";

        return textResponse(
            errorMessage,
            400,
            clearStateHeader()
        );
    }

    const tokenResponse = await fetch("https://discord.com/api/oauth2/token", {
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

    try {
        await ensureDiscordPlayerProfiles(user, env);
    } catch (error) {
        console.error("Could not create Discord player profiles.", error);
        return textResponse(
            error.message || "Could not create Discord player profiles. Please try again.",
            503,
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
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ authenticated: false });
    }

    let profiles = [];

    if (env.DB) {
        const linksResult = await env.DB.prepare(
            "SELECT list_key, player_name FROM player_links WHERE discord_id = ?"
        ).bind(user.id).all();

        profiles = (linksResult.results ?? [])
            .filter(link =>
                ["zll", "zcl"].includes(link.list_key) &&
                typeof link.player_name === "string" &&
                link.player_name.trim()
            )
            .map(link => ({
                list: link.list_key,
                playerName: link.player_name
            }));
    }

    return jsonResponse({
        authenticated: true,
        user: {
            id: user.id,
            username: user.username,
            globalName: user.globalName,
            avatar: user.avatar,
            role: roleForDiscordId(user.id, env),
            profiles
        }
    });
}

async function getAuthenticatedUser(request, env) {
    if (!env.SESSION_SECRET) {
        return null;
    }

    const token = cookieValue(request, SESSION_COOKIE);

    return token
        ? readSessionToken(token, env.SESSION_SECRET)
        : null;
}

function databaseUnavailable() {
    return jsonResponse({
        error: "Account linking requires a configured Cloudflare D1 database."
    }, 503);
}

function validDiscordWebhook(value) {
    try {
        const url = new URL(value);

        return url.protocol === "https:" &&
            ["discord.com", "discordapp.com"].includes(url.hostname) &&
            url.pathname.startsWith("/api/webhooks/");
    } catch {
        return false;
    }
}

function normalizedName(value) {
    return String(value)
        .normalize("NFKC")
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]/gu, "");
}

function requiredPlayerProfileSettings(env) {
    const missing = [
        "GITHUB_TOKEN",
        "GITHUB_REPOSITORY",
        "GITHUB_BRANCH"
    ].filter(name => !env[name]);

    if (missing.length > 0) {
        throw new Error(
            `Missing Cloudflare configuration for automatic player profiles: ${missing.join(", ")}.`
        );
    }

    if (!env.DB) {
        throw new Error("The D1 database is required for automatic player profiles.");
    }

    if (!/^[\w.-]+\/[\w.-]+$/.test(env.GITHUB_REPOSITORY)) {
        throw new Error("GITHUB_REPOSITORY must use the owner/repository format.");
    }
}

function githubApiHeaders(env) {
    return {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${env.GITHUB_TOKEN}`,
        "User-Agent": "ZwariowanaLista-Worker",
        "X-GitHub-Api-Version": "2022-11-28"
    };
}

function encodeBase64(value) {
    const bytes = encoder.encode(value);
    let binary = "";

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary);
}

function decodeBase64(value) {
    const binary = atob(value.replace(/\s/g, ""));
    const bytes = Uint8Array.from(binary, character => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

function newPlayerRecord(listKey, playerName, discordId) {
    if (listKey === "zll") {
        return {
            Player: playerName,
            Demons: [],
            DiscordId: discordId
        };
    }

    return {
        Player: playerName,
        ChallengeDemons: [],
        Verified: [],
        Built: [],
        DiscordId: discordId
    };
}

async function updateGitHubPlayerFile(env, listKey, discordUser, linkedPlayerName) {
    const filePath = `main${PLAYER_LISTS[listKey].file}`;
    const fileUrl = new URL(
        `https://api.github.com/repos/${env.GITHUB_REPOSITORY}/contents/${filePath}`
    );
    fileUrl.searchParams.set("ref", env.GITHUB_BRANCH);

    for (let attempt = 0; attempt < 3; attempt += 1) {
        const fileResponse = await fetch(fileUrl, {
            headers: githubApiHeaders(env)
        });

        if (!fileResponse.ok) {
            throw new Error(
                `Could not read ${filePath} from GitHub (${fileResponse.status}).`
            );
        }

        const fileData = await fileResponse.json();

        if (
            typeof fileData.sha !== "string" ||
            typeof fileData.content !== "string"
        ) {
            throw new Error(`GitHub returned invalid content for ${filePath}.`);
        }

        let records;

        try {
            records = JSON.parse(decodeBase64(fileData.content));
        } catch {
            throw new Error(`${filePath} does not contain valid JSON.`);
        }

        if (
            !Array.isArray(records) ||
            records.some(record =>
                !record ||
                typeof record !== "object" ||
                typeof record.Player !== "string"
            )
        ) {
            throw new Error(`${filePath} does not contain a valid player list.`);
        }

        const discordRecord = records.find(record => record.DiscordId === discordUser.id);

        if (discordRecord) {
            if (
                linkedPlayerName &&
                normalizedName(discordRecord.Player) !== normalizedName(linkedPlayerName)
            ) {
                const linkedRecord = findPlayerRecord(records, linkedPlayerName);

                if (!linkedRecord) {
                    throw new Error(
                        `The linked player "${linkedPlayerName}" conflicts with its Discord profile in ${filePath}.`
                    );
                }

                if (
                    linkedRecord.DiscordId &&
                    linkedRecord.DiscordId !== discordUser.id
                ) {
                    throw new Error(
                        `The linked player "${linkedPlayerName}" has a conflicting Discord account in ${filePath}.`
                    );
                }

                delete discordRecord.DiscordId;
                linkedRecord.DiscordId = discordUser.id;
            } else {
                return linkedPlayerName ?? discordRecord.Player;
            }
        }

        let profileName = linkedPlayerName;

        if (profileName) {
            const linkedRecord = findPlayerRecord(records, profileName);

            if (linkedRecord) {
                if (
                    linkedRecord.DiscordId &&
                    linkedRecord.DiscordId !== discordUser.id
                ) {
                    throw new Error(
                        `The linked player "${profileName}" has a conflicting Discord account in ${filePath}.`
                    );
                }

                linkedRecord.DiscordId = discordUser.id;
            }
        } else {
            const username = discordUser.username.trim();
            const exactNameRecord = records.find(record =>
                record.Player.trim().toLowerCase() === username.toLowerCase()
            );

            if (exactNameRecord) {
                return null;
            }

            const hasNameCollision = records.some(record =>
                normalizedName(record.Player) === normalizedName(username)
            );

            profileName = hasNameCollision
                ? `${username} (${discordUser.id})`
                : username;

            let duplicateSuffix = 2;

            while (records.some(record =>
                normalizedName(record.Player) === normalizedName(profileName)
            )) {
                profileName = `${username} (${discordUser.id}) ${duplicateSuffix}`;
                duplicateSuffix += 1;
            }
        }

        if (!profileName || profileName.length > 100) {
            throw new Error("The Discord username cannot be used as a player name.");
        }

        if (!records.some(record => record.DiscordId === discordUser.id)) {
            records.push(newPlayerRecord(listKey, profileName, discordUser.id));
        }

        const updateResponse = await fetch(fileUrl, {
            method: "PUT",
            headers: {
                ...githubApiHeaders(env),
                "Content-Type": "application/json"
            },
            body: JSON.stringify({
                message: `Create Discord player profile for ${discordUser.username}`,
                content: encodeBase64(`${JSON.stringify(records, null, 2)}\n`),
                sha: fileData.sha,
                branch: env.GITHUB_BRANCH
            })
        });

        if (updateResponse.ok) {
            return profileName;
        }

        if (updateResponse.status !== 409 && updateResponse.status !== 422) {
            throw new Error(
                `Could not update ${filePath} on GitHub (${updateResponse.status}).`
            );
        }
    }

    throw new Error("Player files changed repeatedly. Please try logging in again.");
}

async function ensureDiscordPlayerProfiles(discordUser, env) {
    requiredPlayerProfileSettings(env);

    const linkedResult = await env.DB.prepare(
        "SELECT list_key, player_name FROM player_links WHERE discord_id = ?"
    ).bind(discordUser.id).all();
    const linkedNames = new Map(
        (linkedResult.results ?? []).map(link => [link.list_key, link.player_name])
    );
    const profiles = [];

    for (const listKey of Object.keys(PLAYER_LISTS)) {
        const playerName = await updateGitHubPlayerFile(
            env,
            listKey,
            discordUser,
            linkedNames.get(listKey)
        );

        if (playerName) {
            profiles.push({ listKey, playerName });
        }
    }

    if (profiles.length > 0) {
        const linkedAt = Date.now();
        await env.DB.batch(profiles.map(({ listKey, playerName }) =>
            env.DB.prepare(
                `INSERT OR IGNORE INTO player_links
                    (list_key, player_name, discord_id, linked_at, linked_by)
                 VALUES (?, ?, ?, ?, ?)`
            ).bind(listKey, playerName, discordUser.id, linkedAt, discordUser.id)
        ));

        const verifiedLinks = await env.DB.prepare(
            "SELECT list_key, player_name FROM player_links WHERE discord_id = ?"
        ).bind(discordUser.id).all();
        const linkedNamesByList = new Map(
            (verifiedLinks.results ?? []).map(link => [link.list_key, link.player_name])
        );

        if (profiles.some(profile =>
            linkedNamesByList.get(profile.listKey) !== profile.playerName
        )) {
            throw new Error("Could not link the generated player profiles to Discord.");
        }
    }
}

export function findPlayerRecord(records, playerName) {
    const trimmedPlayerName = String(playerName).trim();
    const normalizedPlayerName = normalizedName(playerName);

    if (!normalizedPlayerName) {
        return null;
    }

    const exactRecord = records.find(record =>
        typeof record?.Player === "string" &&
        record.Player.trim().toLowerCase() === trimmedPlayerName.toLowerCase()
    );

    if (exactRecord) {
        return exactRecord;
    }

    const normalizedMatches = records.filter(record =>
        typeof record?.Player === "string" &&
        normalizedName(record.Player) === normalizedPlayerName
    );

    return normalizedMatches.length === 1 ? normalizedMatches[0] : null;
}

function editDistance(left, right) {
    const leftCharacters = [...left];
    const rightCharacters = [...right];
    let previousRow = Array.from(
        { length: rightCharacters.length + 1 },
        (_, index) => index
    );

    for (let leftIndex = 0; leftIndex < leftCharacters.length; leftIndex += 1) {
        const currentRow = [leftIndex + 1];

        for (let rightIndex = 0; rightIndex < rightCharacters.length; rightIndex += 1) {
            const substitutionCost =
                leftCharacters[leftIndex] === rightCharacters[rightIndex] ? 0 : 1;

            currentRow.push(Math.min(
                currentRow[rightIndex] + 1,
                previousRow[rightIndex + 1] + 1,
                previousRow[rightIndex] + substitutionCost
            ));
        }

        previousRow = currentRow;
    }

    return previousRow[rightCharacters.length];
}

export function findPlayerSuggestions(records, identifiers, linkedNames) {
    const normalizedIdentifiers = [...new Set(
        identifiers.map(normalizedName).filter(Boolean)
    )];
    const names = [...new Set(
        records
            .map(record => typeof record?.Player === "string" ? record.Player.trim() : "")
            .filter(Boolean)
    )];

    return names
        .filter(name => !linkedNames.has(normalizedName(name)))
        .map(name => {
            const normalizedPlayer = normalizedName(name);
            const similarity = normalizedIdentifiers.reduce((highest, identifier) => {
                if (identifier === normalizedPlayer) {
                    return 1;
                }

                const longestLength = Math.max(identifier.length, normalizedPlayer.length);

                if (longestLength < 4) {
                    return highest;
                }

                return Math.max(
                    highest,
                    1 - editDistance(identifier, normalizedPlayer) / longestLength
                );
            }, 0);

            return {
                playerName: name,
                matchType: similarity === 1 ? "exact" : "similar",
                similarity
            };
        })
        .filter(candidate =>
            candidate.matchType === "exact" || candidate.similarity >= 0.65
        )
        .sort((left, right) =>
            right.similarity - left.similarity ||
            left.playerName.localeCompare(right.playerName)
        )
        .slice(0, 5);
}

async function readPlayerRecords(request, env, listKey) {
    const list = PLAYER_LISTS[listKey];

    if (!list) {
        return null;
    }

    const response = await env.ASSETS.fetch(new Request(
        new URL(list.file, request.url)
    ));

    if (!response.ok) {
        throw new Error(`Could not load player data for ${listKey}.`);
    }

    const records = await response.json();

    if (
        !Array.isArray(records) ||
        records.some(record =>
            !record ||
            typeof record !== "object" ||
            typeof record.Player !== "string"
        )
    ) {
        throw new Error(`Player data for ${listKey} has an invalid format.`);
    }

    return records;
}

async function readLevelRecords(request, env, listKey) {
    const levelFiles = {
        zll: "/lists/zll/levels.json",
        zcl: "/lists/challenge/levels.json"
    };
    const file = levelFiles[listKey];

    if (!file) {
        return null;
    }

    const response = await env.ASSETS.fetch(new Request(
        new URL(file, request.url)
    ));

    if (!response.ok) {
        throw new Error(`Could not load level data for ${listKey}.`);
    }

    const records = await response.json();

    if (
        !Array.isArray(records) ||
        records.some(record => !record || typeof record !== "object")
    ) {
        throw new Error(`Level data for ${listKey} has an invalid format.`);
    }

    return records;
}

async function getLevelComments(request, env, url) {
    const listKey = url.searchParams.get("list");
    const levelId = url.searchParams.get("levelId")?.trim() ?? "";

    if (!["zll", "zcl"].includes(listKey) || !levelId || levelId.length > 100) {
        return jsonResponse({ error: "Invalid list or level ID." }, 400);
    }

    if (!env.DB) {
        return jsonResponse({ error: "Comments require a configured D1 database." }, 503);
    }

    const levels = await readLevelRecords(request, env, listKey);

    if (!levels.some(level => String(level.id ?? "").trim() === levelId)) {
        return jsonResponse({ error: "That level does not exist on the selected list." }, 404);
    }

    const commentsResult = await env.DB.prepare(
        `SELECT id, discord_id, discord_username, content, created_at
         FROM level_comments
         WHERE list_key = ? AND level_id = ?
         ORDER BY created_at DESC, id DESC
         LIMIT 100`
    ).bind(listKey, levelId).all();

    return jsonResponse({ comments: commentsResult.results ?? [] });
}

async function createLevelComment(request, env) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return jsonResponse({ error: "Comments require a configured D1 database." }, 503);
    }

    let input;

    try {
        input = await request.json();
    } catch {
        return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }

    const listKey = input?.list;
    const levelId = typeof input?.levelId === "string"
        ? input.levelId.trim()
        : "";
    const content = typeof input?.content === "string"
        ? input.content.trim()
        : "";

    if (
        !["zll", "zcl"].includes(listKey) ||
        !levelId ||
        levelId.length > 100 ||
        !content ||
        content.length > MAX_LEVEL_COMMENT_LENGTH
    ) {
        return jsonResponse({
            error: `Provide a valid list and level ID, and a comment of 1-${MAX_LEVEL_COMMENT_LENGTH} characters.`
        }, 400);
    }

    const levels = await readLevelRecords(request, env, listKey);
    const level = levels.find(
        record => String(record.id ?? "").trim() === levelId
    );

    if (!level) {
        return jsonResponse({ error: "That level does not exist on the selected list." }, 404);
    }

    const linksResult = await env.DB.prepare(
        `SELECT player_name FROM player_links
         WHERE discord_id = ? AND list_key = ?`
    ).bind(user.id, listKey).all();
    const playerRecords = await readPlayerRecords(request, env, listKey);
    const levelIdentifiers = new Set(
        [level.id, level.name]
            .filter(value => value != null)
            .map(normalizedName)
            .filter(Boolean)
    );
    const hasCompletedLevel = (linksResult.results ?? []).some(link => {
        const player = findPlayerRecord(playerRecords, link.player_name);

        return player && PLAYER_LISTS[listKey].completionFields.some(field =>
            Array.isArray(player[field]) &&
            player[field].some(completion =>
                levelIdentifiers.has(normalizedName(completion))
            )
        );
    });

    if (!hasCompletedLevel) {
        return jsonResponse({
            error: "Only a linked player who completed this level can comment."
        }, 403);
    }

    const comment = {
        id: crypto.randomUUID(),
        discord_id: user.id,
        discord_username: user.username,
        content,
        created_at: Date.now()
    };

    await env.DB.prepare(
        `INSERT INTO level_comments
            (id, list_key, level_id, discord_id, discord_username, content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).bind(
        comment.id,
        listKey,
        levelId,
        comment.discord_id,
        comment.discord_username,
        comment.content,
        comment.created_at
    ).run();

    return jsonResponse({ comment }, 201);
}

async function deleteLevelComment(request, env, commentId) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return jsonResponse({ error: "Comments require a configured D1 database." }, 503);
    }

    const comment = await env.DB.prepare(
        "SELECT discord_id FROM level_comments WHERE id = ?"
    ).bind(commentId).first();

    if (!comment) {
        return jsonResponse({ error: "Comment not found." }, 404);
    }

    const role = roleForDiscordId(user.id, env);

    if (comment.discord_id !== user.id && !["owner", "list-admin"].includes(role)) {
        return jsonResponse({ error: "You cannot delete this comment." }, 403);
    }

    await env.DB.prepare(
        "DELETE FROM level_comments WHERE id = ?"
    ).bind(commentId).run();

    return new Response(null, { status: 204 });
}

function getCompletions(record, listKey) {
    const fields = PLAYER_LISTS[listKey].completionFields;
    const seen = new Set();

    return fields
        .flatMap(field => Array.isArray(record[field]) ? record[field] : [])
        .filter(completion => {
            if (typeof completion !== "string") {
                return false;
            }

            const key = completion.trim().toLowerCase();

            if (!key || seen.has(key)) {
                return false;
            }

            seen.add(key);
            return true;
        });
}

async function getAccountInfo(request, env) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    const [linkedResult, claimsResult, allLinksResult] = await env.DB.batch([
        env.DB.prepare(
            "SELECT list_key, player_name, linked_at FROM player_links WHERE discord_id = ?"
        ).bind(user.id),
        env.DB.prepare(
            `SELECT id, list_key, player_name, status, notification_status, created_at
             FROM player_claims WHERE discord_id = ? ORDER BY created_at DESC`
        ).bind(user.id),
        env.DB.prepare(
            "SELECT list_key, player_name FROM player_links"
        )
    ]);
    const linkedRows = linkedResult.results ?? [];
    const claims = claimsResult.results ?? [];
    const allLinks = allLinksResult.results ?? [];
    const suggestions = {};
    const linkedRecords = [];
    const identifiers = [user.username, user.globalName].filter(Boolean);

    for (const listKey of Object.keys(PLAYER_LISTS)) {
        const records = await readPlayerRecords(request, env, listKey);
        const linkedForList = linkedRows.filter(row => row.list_key === listKey);
        const linkedNames = new Set(
            allLinks
                .filter(row => row.list_key === listKey)
                .map(row => normalizedName(row.player_name))
        );

        suggestions[listKey] = linkedForList.length > 0
            ? []
            : findPlayerSuggestions(records, identifiers, linkedNames);

        for (const link of linkedForList) {
                const record = findPlayerRecord(records, link.player_name);
            linkedRecords.push({
                list: listKey,
                playerName: link.player_name,
                linkedAt: link.linked_at,
                recordAvailable: Boolean(record),
                completions: record ? getCompletions(record, listKey) : []
            });
        }
    }

    return jsonResponse({
        authenticated: true,
        user: {
            id: user.id,
            username: user.username,
            globalName: user.globalName,
            role: roleForDiscordId(user.id, env)
        },
        links: linkedRecords,
        claims,
        suggestions
    });
}

async function getVerifiedDiscordUsers(env, discordId = null) {
    const linkFilter = discordId ? "WHERE discord_id = ?" : "";
    const claimFilter = discordId ? "AND discord_id = ?" : "";
    const clanFilter = discordId ? "WHERE m.discord_id = ?" : "";
    let linksStatement = env.DB.prepare(
        `SELECT discord_id, list_key, player_name FROM player_links
         ${linkFilter} ORDER BY list_key, player_name COLLATE NOCASE`
    );
    let claimsStatement = env.DB.prepare(
        `SELECT discord_id, discord_username FROM player_claims
         WHERE status = 'approved' ${claimFilter}
         ORDER BY reviewed_at DESC, created_at DESC`
    );
    let clansStatement = env.DB.prepare(
        `SELECT m.discord_id, c.id, c.name
         FROM clan_members m JOIN clans c ON c.id = m.clan_id
         ${clanFilter}`
    );

    if (discordId) {
        linksStatement = linksStatement.bind(discordId);
        claimsStatement = claimsStatement.bind(discordId);
        clansStatement = clansStatement.bind(discordId);
    }

    const [linksResult, claimsResult, clansResult] = await Promise.all([
        linksStatement.all(),
        claimsStatement.all(),
        clansStatement.all()
    ]);
    const usernamesById = new Map();
    const clansByDiscordId = new Map(
        (clansResult.results ?? []).map(clan => [
            clan.discord_id,
            { id: clan.id, name: clan.name }
        ])
    );

    for (const claim of claimsResult.results ?? []) {
        if (!usernamesById.has(claim.discord_id)) {
            usernamesById.set(claim.discord_id, claim.discord_username);
        }
    }

    const usersById = new Map();

    for (const link of linksResult.results ?? []) {
        let user = usersById.get(link.discord_id);

        if (!user) {
            const claimedUsername = usernamesById.get(link.discord_id);
            const username =
                typeof claimedUsername === "string" && claimedUsername.trim()
                    ? claimedUsername
                    : `Discord ${link.discord_id}`;

            user = {
                id: link.discord_id,
                username,
                profiles: [],
                clan: clansByDiscordId.get(link.discord_id) ?? null
            };
            usersById.set(link.discord_id, user);
        }

        user.profiles.push({
            list: link.list_key,
            playerName: link.player_name
        });
    }

    return [...usersById.values()];
}

async function getPublicDiscordUsers(env) {
    if (!env.DB) {
        return databaseUnavailable();
    }

    return jsonResponse({
        users: await getVerifiedDiscordUsers(env)
    });
}

async function getPublicDiscordUser(request, env, discordId) {
    if (!/^\d{17,20}$/.test(discordId)) {
        return jsonResponse({ error: "Invalid Discord user ID." }, 400);
    }

    const authenticatedUser = await getAuthenticatedUser(request, env);

    if (authenticatedUser?.id === discordId) {
        const linkedUser = env.DB
            ? (await getVerifiedDiscordUsers(env, discordId))[0]
            : null;

        return jsonResponse({
            user: {
                id: discordId,
                username: authenticatedUser.username,
                profiles: linkedUser?.profiles ?? []
            }
        });
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    const user = (await getVerifiedDiscordUsers(env, discordId))[0];

    if (!user) {
        return jsonResponse({ error: "Verified Discord user not found." }, 404);
    }

    return jsonResponse({ user });
}

async function getClans(request, env) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    const [clansResult, membersResult, requestsResult, playerLinksResult] = await env.DB.batch([
        env.DB.prepare(
            "SELECT id, name, owner_discord_id, created_at FROM clans ORDER BY name COLLATE NOCASE"
        ),
        env.DB.prepare(
            `SELECT clan_id, discord_id, discord_username, joined_at
             FROM clan_members ORDER BY joined_at, discord_username COLLATE NOCASE`
        ),
        env.DB.prepare(
            `SELECT id, clan_id, discord_id, discord_username, status, requested_at
             FROM clan_join_requests
             WHERE status = 'pending'
                OR (
                    discord_id = ?
                    AND id = (
                        SELECT id FROM clan_join_requests
                        WHERE discord_id = ?
                        ORDER BY requested_at DESC LIMIT 1
                    )
                )
             ORDER BY requested_at DESC`
        ).bind(user.id, user.id),
        env.DB.prepare(
            "SELECT discord_id, list_key, player_name FROM player_links"
        )
    ]);
    const ownerByClan = new Map(
        (clansResult.results ?? []).map(clan => [
            clan.id,
            clan.owner_discord_id
        ])
    );
    const clanNames = new Map(
        (clansResult.results ?? []).map(clan => [clan.id, clan.name])
    );
    const membersByClan = new Map();
    const requestsByClan = new Map();
    const profilesByDiscordId = new Map();

    for (const link of playerLinksResult.results ?? []) {
        const profiles = profilesByDiscordId.get(link.discord_id) ?? [];
        profiles.push({ list: link.list_key, playerName: link.player_name });
        profilesByDiscordId.set(link.discord_id, profiles);
    }

    for (const member of membersResult.results ?? []) {
        const members = membersByClan.get(member.clan_id) ?? [];
        members.push({
            username: member.discord_username,
            joinedAt: member.joined_at,
            isOwner: member.discord_id === ownerByClan.get(member.clan_id),
            isCurrentUser: member.discord_id === user.id,
            profiles: profilesByDiscordId.get(member.discord_id) ?? []
        });
        membersByClan.set(member.clan_id, members);
    }

    for (const joinRequest of requestsResult.results ?? []) {
        if (
            joinRequest.status === "pending" &&
            ownerByClan.get(joinRequest.clan_id) === user.id
        ) {
            const requests = requestsByClan.get(joinRequest.clan_id) ?? [];
            requests.push({
                id: joinRequest.id,
                username: joinRequest.discord_username,
                requestedAt: joinRequest.requested_at
            });
            requestsByClan.set(joinRequest.clan_id, requests);
        }
    }

    const myRequest = (requestsResult.results ?? []).find(
        joinRequest => joinRequest.discord_id === user.id
    );
    const clans = (clansResult.results ?? []).map(clan => ({
        id: clan.id,
        name: clan.name,
        createdAt: clan.created_at,
        memberCount: membersByClan.get(clan.id)?.length ?? 0,
        isMember: (membersByClan.get(clan.id) ?? []).some(member =>
            member.isCurrentUser
        ),
        isOwner: clan.owner_discord_id === user.id,
        members: (membersByClan.get(clan.id) ?? []).map(
            ({ username, joinedAt, isOwner, profiles }) => ({
                username,
                joinedAt,
                isOwner,
                profiles
            })
        ),
        requests: requestsByClan.get(clan.id) ?? []
    }));

    return jsonResponse({
        clans,
        myRequest: myRequest
            ? {
                id: myRequest.id,
                clanId: myRequest.clan_id,
                clanName: clanNames.get(myRequest.clan_id) ?? null,
                status: myRequest.status
            }
            : null
    });
}

async function createClan(request, env) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    let input;

    try {
        input = await request.json();
    } catch {
        return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }

    const name = typeof input?.name === "string" ? input.name.trim() : "";

    if (
        name.length < 3 ||
        name.length > 32 ||
        !/^[\p{L}\p{N}][\p{L}\p{N} ._-]*$/u.test(name)
    ) {
        return jsonResponse({
            error: "Clan name must be 3–32 characters and contain only letters, numbers, spaces, dots, _ or -."
        }, 400);
    }

    const nameKey = name.normalize("NFKC").toLowerCase();
    const [membership, existingName, pendingRequest] = await env.DB.batch([
        env.DB.prepare(
            "SELECT clan_id FROM clan_members WHERE discord_id = ?"
        ).bind(user.id),
        env.DB.prepare(
            "SELECT id FROM clans WHERE name_key = ?"
        ).bind(nameKey),
        env.DB.prepare(
            "SELECT id FROM clan_join_requests WHERE discord_id = ? AND status = 'pending'"
        ).bind(user.id)
    ]);

    if ((membership.results ?? []).length > 0) {
        return jsonResponse({ error: "Leave your current clan before creating another." }, 409);
    }

    if ((existingName.results ?? []).length > 0) {
        return jsonResponse({ error: "A clan with that name already exists." }, 409);
    }

    if ((pendingRequest.results ?? []).length > 0) {
        return jsonResponse({
            error: "Cancel your pending clan request before creating a clan."
        }, 409);
    }

    const clanId = crypto.randomUUID();
    const now = Date.now();

    await env.DB.batch([
        env.DB.prepare(
            `INSERT OR IGNORE INTO clans
                (id, name, name_key, owner_discord_id, created_at)
             SELECT ?, ?, ?, ?, ?
             WHERE NOT EXISTS (
                 SELECT 1 FROM clan_members WHERE discord_id = ?
             )
               AND NOT EXISTS (
                   SELECT 1 FROM clan_join_requests
                   WHERE discord_id = ? AND status = 'pending'
             )`
        ).bind(clanId, name, nameKey, user.id, now, user.id, user.id),
        env.DB.prepare(
            `INSERT OR IGNORE INTO clan_members
                (clan_id, discord_id, discord_username, joined_at)
             SELECT id, owner_discord_id, ?, ?
             FROM clans
             WHERE id = ?
               AND NOT EXISTS (
                   SELECT 1 FROM clan_members WHERE discord_id = ?
               )`
        ).bind(user.username, now, clanId, user.id)
    ]);

    const [createdClan, currentMembership, currentRequest] = await env.DB.batch([
        env.DB.prepare("SELECT id FROM clans WHERE id = ?").bind(clanId),
        env.DB.prepare(
            "SELECT clan_id FROM clan_members WHERE discord_id = ?"
        ).bind(user.id),
        env.DB.prepare(
            "SELECT id FROM clan_join_requests WHERE discord_id = ? AND status = 'pending'"
        ).bind(user.id)
    ]);

    if ((createdClan.results ?? []).length === 0) {
        return jsonResponse({
            error: (currentMembership.results ?? []).length > 0
                ? "Leave your current clan before creating another."
                : (currentRequest.results ?? []).length > 0
                    ? "Cancel your pending clan request before creating a clan."
                    : "A clan with that name already exists."
        }, 409);
    }

    if (currentMembership.results?.[0]?.clan_id !== clanId) {
        return jsonResponse({ error: "Could not add you to the new clan." }, 409);
    }

    return jsonResponse({ clanId, name }, 201);
}

function validClanId(clanId) {
    return /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i
        .test(clanId);
}

async function requestToJoinClan(request, env, clanId) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    if (!validClanId(clanId)) {
        return jsonResponse({ error: "Invalid clan ID." }, 400);
    }

    const clan = await env.DB.prepare(
        "SELECT id FROM clans WHERE id = ?"
    ).bind(clanId).first();

    if (!clan) {
        return jsonResponse({ error: "Clan not found." }, 404);
    }

    const currentMembership = await env.DB.prepare(
        "SELECT clan_id FROM clan_members WHERE discord_id = ?"
    ).bind(user.id).first();

    if (currentMembership) {
        return jsonResponse({ error: "You already belong to a clan." }, 409);
    }

    const existingRequest = await env.DB.prepare(
        `SELECT id, clan_id FROM clan_join_requests
         WHERE discord_id = ? AND status = 'pending'`
    ).bind(user.id).first();

    if (existingRequest) {
        return jsonResponse({
            error: existingRequest.clan_id === clanId
                ? "You already have a pending request for this clan."
                : "You already have a pending request for another clan."
        }, 409);
    }

    const requestId = crypto.randomUUID();
    await env.DB.prepare(
        `INSERT OR IGNORE INTO clan_join_requests
            (id, clan_id, discord_id, discord_username, status, requested_at)
         SELECT ?, ?, ?, ?, 'pending', ?
         WHERE EXISTS (SELECT 1 FROM clans WHERE id = ?)
           AND NOT EXISTS (
               SELECT 1 FROM clan_members WHERE discord_id = ?
           )
           AND NOT EXISTS (
               SELECT 1 FROM clan_join_requests
               WHERE discord_id = ? AND status = 'pending'
           )`
    ).bind(
        requestId,
        clanId,
        user.id,
        user.username,
        Date.now(),
        clanId,
        user.id,
        user.id
    ).run();

    const createdRequest = await env.DB.prepare(
        "SELECT id FROM clan_join_requests WHERE id = ? AND status = 'pending'"
    ).bind(requestId).first();

    if (!createdRequest) {
        return jsonResponse({
            error: "Could not submit a request. You may already belong to a clan or have another pending request."
        }, 409);
    }

    return jsonResponse({
        requestId,
        clanId,
        status: "pending"
    }, 202);
}

async function reviewClanJoinRequest(request, env, requestId, action) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    if (!validClanId(requestId)) {
        return jsonResponse({ error: "Invalid clan request ID." }, 400);
    }

    const joinRequest = await env.DB.prepare(
        `SELECT r.id, r.clan_id, r.discord_id, r.discord_username, r.status,
                c.owner_discord_id
         FROM clan_join_requests r
         JOIN clans c ON c.id = r.clan_id
         WHERE r.id = ?`
    ).bind(requestId).first();

    if (!joinRequest) {
        return jsonResponse({ error: "Clan request not found." }, 404);
    }

    if (joinRequest.status !== "pending") {
        return jsonResponse({ error: "Clan request has already been reviewed." }, 409);
    }

    if (action === "cancel") {
        if (joinRequest.discord_id !== user.id) {
            return jsonResponse({ error: "Only the requester can cancel this request." }, 403);
        }

        await env.DB.prepare(
            `UPDATE clan_join_requests
             SET status = 'cancelled', reviewed_at = ?
             WHERE id = ? AND discord_id = ? AND status = 'pending'`
        ).bind(Date.now(), requestId, user.id).run();

        const cancelledRequest = await env.DB.prepare(
            "SELECT status FROM clan_join_requests WHERE id = ?"
        ).bind(requestId).first();

        if (cancelledRequest?.status !== "cancelled") {
            return jsonResponse({ error: "Clan request has already been reviewed." }, 409);
        }

        return jsonResponse({ requestId, status: "cancelled" });
    }

    if (joinRequest.owner_discord_id !== user.id) {
        return jsonResponse({ error: "Only the clan creator can review requests." }, 403);
    }

    if (action === "reject") {
        await env.DB.prepare(
            `UPDATE clan_join_requests
             SET status = 'rejected', reviewed_at = ?, reviewed_by = ?
             WHERE id = ? AND status = 'pending'`
        ).bind(Date.now(), user.id, requestId).run();

        const rejectedRequest = await env.DB.prepare(
            "SELECT status FROM clan_join_requests WHERE id = ?"
        ).bind(requestId).first();

        if (rejectedRequest?.status !== "rejected") {
            return jsonResponse({ error: "Clan request has already been reviewed." }, 409);
        }

        return jsonResponse({ requestId, status: "rejected" });
    }

    const currentMembership = await env.DB.prepare(
        "SELECT clan_id FROM clan_members WHERE discord_id = ?"
    ).bind(joinRequest.discord_id).first();

    if (currentMembership) {
        return jsonResponse({
            error: "This user already belongs to a clan."
        }, 409);
    }

    const reviewedAt = Date.now();
    await env.DB.batch([
        env.DB.prepare(
            `INSERT OR IGNORE INTO clan_members
                (clan_id, discord_id, discord_username, joined_at)
             SELECT r.clan_id, r.discord_id, r.discord_username, ?
             FROM clan_join_requests r
             JOIN clans c ON c.id = r.clan_id
             WHERE r.id = ? AND r.status = 'pending'
               AND c.owner_discord_id = ?
               AND NOT EXISTS (
                   SELECT 1 FROM clan_members
                   WHERE discord_id = r.discord_id
               )`
        ).bind(reviewedAt, requestId, user.id),
        env.DB.prepare(
            `UPDATE clan_join_requests
             SET status = 'approved', reviewed_at = ?, reviewed_by = ?
             WHERE id = ? AND status = 'pending'
               AND EXISTS (
                   SELECT 1 FROM clan_members
                   WHERE clan_id = clan_join_requests.clan_id
                     AND discord_id = clan_join_requests.discord_id
               )`
        ).bind(reviewedAt, user.id, requestId)
    ]);

    const reviewedRequest = await env.DB.prepare(
        "SELECT status FROM clan_join_requests WHERE id = ?"
    ).bind(requestId).first();

    if (reviewedRequest?.status !== "approved") {
        return jsonResponse({
            error: "Could not accept the request. The user may already belong to another clan."
        }, 409);
    }

    return jsonResponse({ requestId, status: "approved" });
}

async function leaveClan(request, env, clanId) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    if (!validClanId(clanId)) {
        return jsonResponse({ error: "Invalid clan ID." }, 400);
    }

    const membership = await env.DB.prepare(
        `SELECT c.owner_discord_id
         FROM clan_members m JOIN clans c ON c.id = m.clan_id
         WHERE m.clan_id = ? AND m.discord_id = ?`
    ).bind(clanId, user.id).first();

    if (!membership) {
        return jsonResponse({ error: "You are not a member of that clan." }, 404);
    }

    if (membership.owner_discord_id === user.id) {
        return jsonResponse({
            error: "Clan owners must disband their clan instead of leaving it."
        }, 409);
    }

    await env.DB.prepare(
        "DELETE FROM clan_members WHERE clan_id = ? AND discord_id = ?"
    ).bind(clanId, user.id).run();

    return jsonResponse({ clanId, left: true });
}

async function disbandClan(request, env, clanId) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    if (!validClanId(clanId)) {
        return jsonResponse({ error: "Invalid clan ID." }, 400);
    }

    const clan = await env.DB.prepare(
        "SELECT owner_discord_id FROM clans WHERE id = ?"
    ).bind(clanId).first();

    if (!clan) {
        return jsonResponse({ error: "Clan not found." }, 404);
    }

    if (clan.owner_discord_id !== user.id) {
        return jsonResponse({ error: "Only the clan owner can disband it." }, 403);
    }

    await env.DB.batch([
        env.DB.prepare("DELETE FROM clan_members WHERE clan_id = ?").bind(clanId),
        env.DB.prepare("DELETE FROM clans WHERE id = ?").bind(clanId)
    ]);

    return jsonResponse({ clanId, disbanded: true });
}

async function submitLevel(request, env) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Zaloguj się przez Discorda." }, 401);
    }

    if (
        !validDiscordWebhook(env.DISCORD_CLAIM_WEBHOOK) ||
        !/^\d{17,20}$/.test(env.DISCORD_OWNER_ID?.trim() ?? "")
    ) {
        return jsonResponse({
            error: "Brak poprawnej konfiguracji webhooka Discorda lub ID właściciela."
        }, 503);
    }

    let input;

    try {
        input = await request.json();
    } catch {
        return jsonResponse({ error: "Treść zgłoszenia musi być poprawnym JSON-em." }, 400);
    }

    const listKey = input?.list;
    const levelId = typeof input?.levelId === "string"
        ? input.levelId.trim()
        : "";
    const levelName = typeof input?.levelName === "string"
        ? input.levelName.trim()
        : "";
    const notes = input?.notes == null
        ? ""
        : typeof input.notes === "string"
            ? input.notes.trim()
            : null;
    const rawVideoUrl = typeof input?.videoUrl === "string"
        ? input.videoUrl.trim()
        : "";
    let videoUrl;

    try {
        videoUrl = new URL(rawVideoUrl);
    } catch {
        return jsonResponse({ error: "Podaj poprawny adres HTTPS do filmu weryfikacyjnego." }, 400);
    }

    if (
        !["zll", "zcl"].includes(listKey) ||
        !/^\d{1,20}$/.test(levelId) ||
        !levelName ||
        levelName.length > 100 ||
        !rawVideoUrl ||
        rawVideoUrl.length > 1024 ||
        videoUrl.toString().length > 1024 ||
        videoUrl.protocol !== "https:" ||
        !videoUrl.hostname ||
        videoUrl.username ||
        videoUrl.password ||
        notes === null ||
        notes.length > 500
    ) {
        return jsonResponse({
            error: "Podaj listę, numeryczne ID levela, nazwę, adres HTTPS i uwagi (maks. 500 znaków)."
        }, 400);
    }

    const ownerId = env.DISCORD_OWNER_ID.trim();
    const listName = listKey.toUpperCase();
    const fields = [
        { name: "Lista", value: listName, inline: true },
        { name: "Level ID", value: levelId, inline: true },
        { name: "Nazwa levela", value: levelName },
        { name: "Wideo weryfikacji", value: videoUrl.toString() },
        { name: "Zgłaszający", value: `${user.username} (${user.id})` }
    ];

    if (notes) {
        fields.push({ name: "Uwagi", value: notes });
    }

    const message = {
        content: `<@${ownerId}> Nowa propozycja levela do ${listName}.`,
        embeds: [{
            title: `Propozycja levela — ${listName}`,
            color: 0x4b9be8,
            fields,
            timestamp: new Date().toISOString()
        }],
        allowed_mentions: { parse: [], users: [ownerId] }
    };
    let webhookResponse;

    try {
        webhookResponse = await fetch(env.DISCORD_CLAIM_WEBHOOK, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(message)
        });
    } catch (error) {
        console.error("Could not send a level submission to Discord.", error);
        return jsonResponse({
            error: "Nie udało się wysłać propozycji do Discorda. Spróbuj ponownie."
        }, 502);
    }

    if (!webhookResponse.ok) {
        return jsonResponse({
            error: "Nie udało się wysłać propozycji do Discorda. Spróbuj ponownie."
        }, 502);
    }

    return jsonResponse({ submitted: true }, 202);
}

async function getPlayerClaim(request, env) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    if (
        !validDiscordWebhook(env.DISCORD_CLAIM_WEBHOOK) ||
        !/^\d{17,20}$/.test(env.DISCORD_OWNER_ID?.trim() ?? "")
    ) {
        return jsonResponse({
            error: "A valid owner Discord ID and Discord webhook URL must be configured."
        }, 503);
    }

    let input;

    try {
        input = await request.json();
    } catch {
        return jsonResponse({ error: "Request body must be valid JSON." }, 400);
    }

    const listKey = input?.list;
    const playerName = typeof input?.playerName === "string"
        ? input.playerName.trim()
        : "";

    if (
        !Object.hasOwn(PLAYER_LISTS, listKey) ||
        !playerName ||
        playerName.length > 100
    ) {
        return jsonResponse({ error: "Invalid list or player name." }, 400);
    }

    const records = await readPlayerRecords(request, env, listKey);
    const record = findPlayerRecord(records, playerName);

    if (!record) {
        return jsonResponse({ error: "That player is not on the selected list." }, 404);
    }

    const linked = await env.DB.prepare(
        "SELECT discord_id FROM player_links WHERE list_key = ? AND player_name = ?"
    ).bind(listKey, playerName).first();

    if (linked) {
        return jsonResponse({ error: "That player is already linked to an account." }, 409);
    }

    const existingClaim = await env.DB.prepare(
        `SELECT id, player_name, status, notification_status
         FROM player_claims WHERE discord_id = ? AND list_key = ? AND status = 'pending'`
    ).bind(user.id, listKey).first();

    if (existingClaim && existingClaim.player_name !== playerName) {
        return jsonResponse({
            error: "You already have a pending claim for this list."
        }, 409);
    }

    const claimId = existingClaim?.id ?? crypto.randomUUID();

    if (!existingClaim) {
        await env.DB.prepare(
            `INSERT OR IGNORE INTO player_claims
                (id, discord_id, discord_username, list_key, player_name, status,
                 notification_status, created_at)
             VALUES (?, ?, ?, ?, ?, 'pending', 'pending', ?)`
        ).bind(
            claimId,
            user.id,
            user.username,
            listKey,
            playerName,
            Date.now()
        ).run();
    }

    const pendingClaim = await env.DB.prepare(
        `SELECT id, player_name, status, notification_status
         FROM player_claims WHERE discord_id = ? AND list_key = ? AND status = 'pending'`
    ).bind(user.id, listKey).first();

    if (!pendingClaim || pendingClaim.player_name !== playerName) {
        return jsonResponse({
            error: "Another player claim is already pending for this list."
        }, 409);
    }

    if (pendingClaim.notification_status !== "sent") {
        const webhookUrl = env.DISCORD_CLAIM_WEBHOOK;
        const ownerId = env.DISCORD_OWNER_ID.trim();
        const mentionUsers = /^\d+$/.test(ownerId) ? [ownerId] : [];
        const message = {
            content: `<@${ownerId}> Nowe zgłoszenie połączenia profilu: ${user.username} (${user.id}) zgłasza "${playerName}" na liście ${listKey.toUpperCase()}. Sprawdź je tutaj: ${new URL("/account.html", request.url)}`,
            allowed_mentions: { parse: [], users: mentionUsers }
        };
        let webhookResponse;

        try {
            webhookResponse = await fetch(webhookUrl, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(message)
            });
        } catch (error) {
            await env.DB.prepare(
                "UPDATE player_claims SET notification_status = 'failed' WHERE id = ?"
            ).bind(pendingClaim.id).run();
            console.error("Could not notify the owner about a player claim.", error);
            return jsonResponse({
                error: "Claim saved, but Discord notification failed. Please retry."
            }, 502);
        }

        if (!webhookResponse.ok) {
            await env.DB.prepare(
                "UPDATE player_claims SET notification_status = 'failed' WHERE id = ?"
            ).bind(pendingClaim.id).run();
            return jsonResponse({
                error: "Claim saved, but Discord notification failed. Please retry."
            }, 502);
        }

        await env.DB.prepare(
            "UPDATE player_claims SET notification_status = 'sent' WHERE id = ?"
        ).bind(pendingClaim.id).run();
    }

    return jsonResponse({
        claimId: pendingClaim.id,
        status: "pending",
        playerName,
        list: listKey
    }, 202);
}

async function getPendingPlayerClaims(request, env) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (roleForDiscordId(user.id, env) !== "owner") {
        return jsonResponse({ error: "Owner access is required." }, 403);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    const result = await env.DB.prepare(
        `SELECT id, discord_id, discord_username, list_key, player_name,
                notification_status, created_at
         FROM player_claims WHERE status = 'pending' ORDER BY created_at ASC`
    ).all();

    return jsonResponse({ claims: result.results ?? [] });
}

async function reviewPlayerClaim(request, env, claimId, decision) {
    const user = await getAuthenticatedUser(request, env);

    if (!user) {
        return jsonResponse({ error: "Discord login is required." }, 401);
    }

    if (roleForDiscordId(user.id, env) !== "owner") {
        return jsonResponse({ error: "Owner access is required." }, 403);
    }

    if (!env.DB) {
        return databaseUnavailable();
    }

    if (!/^[\da-f-]{36}$/i.test(claimId)) {
        return jsonResponse({ error: "Invalid claim ID." }, 400);
    }

    const claim = await env.DB.prepare(
        "SELECT id, discord_id, list_key, player_name, status FROM player_claims WHERE id = ?"
    ).bind(claimId).first();

    if (!claim) {
        return jsonResponse({ error: "Player claim not found." }, 404);
    }

    if (claim.status !== "pending") {
        return jsonResponse({ error: "Player claim has already been reviewed." }, 409);
    }

    if (decision === "approve") {
        const records = await readPlayerRecords(request, env, claim.list_key);

        if (!findPlayerRecord(records, claim.player_name)) {
            return jsonResponse({
                error: "The claimed player is no longer present in the list data."
            }, 409);
        }

        const linkedPlayer = await env.DB.prepare(
            "SELECT discord_id FROM player_links WHERE list_key = ? AND player_name = ?"
        ).bind(claim.list_key, claim.player_name).first();

        if (linkedPlayer && linkedPlayer.discord_id !== claim.discord_id) {
            return jsonResponse({
                error: "This player profile is already linked to another Discord account."
            }, 409);
        }

        const linkedAccount = await env.DB.prepare(
            `SELECT player_name, linked_by FROM player_links
             WHERE list_key = ? AND discord_id = ?`
        ).bind(claim.list_key, claim.discord_id).first();

        let automaticProfileName = null;

        if (
            linkedAccount &&
            normalizedName(linkedAccount.player_name) !== normalizedName(claim.player_name)
        ) {
            const discordProfile = records.find(
                record => record.DiscordId === claim.discord_id
            );

            if (
                linkedAccount.linked_by !== claim.discord_id ||
                !discordProfile ||
                normalizedName(discordProfile.Player) !==
                    normalizedName(linkedAccount.player_name)
            ) {
                return jsonResponse({
                    error: "This Discord account is already linked to another player profile on this list."
                }, 409);
            }

            automaticProfileName = linkedAccount.player_name;
        }

        const now = Date.now();
        const approvalStatements = [];

        if (automaticProfileName) {
            approvalStatements.push(
                env.DB.prepare(
                    `DELETE FROM player_links
                     WHERE list_key = ? AND discord_id = ? AND player_name = ?
                       AND linked_by = ?`
                ).bind(
                    claim.list_key,
                    claim.discord_id,
                    automaticProfileName,
                    claim.discord_id
                )
            );
        }

        approvalStatements.push(
            env.DB.prepare(
                `INSERT OR IGNORE INTO player_links
                    (list_key, player_name, discord_id, linked_at, linked_by)
                 SELECT list_key, player_name, discord_id, ?, ?
                 FROM player_claims WHERE id = ? AND status = 'pending'`
            ).bind(now, user.id, claimId),
            env.DB.prepare(
                `UPDATE player_claims SET status = 'approved', reviewed_at = ?,
                    reviewed_by = ?
                 WHERE id = ? AND status = 'pending'
                   AND EXISTS (
                       SELECT 1 FROM player_links
                       WHERE list_key = player_claims.list_key
                         AND player_name = player_claims.player_name
                         AND discord_id = player_claims.discord_id
                   )`
            ).bind(now, user.id, claimId)
        );
        await env.DB.batch(approvalStatements);
    } else {
        await env.DB.prepare(
            `UPDATE player_claims SET status = 'rejected', reviewed_at = ?,
                reviewed_by = ? WHERE id = ? AND status = 'pending'`
        ).bind(Date.now(), user.id, claimId).run();
    }

    const reviewedClaim = await env.DB.prepare(
        "SELECT status FROM player_claims WHERE id = ?"
    ).bind(claimId).first();

    if (reviewedClaim.status === "pending") {
        return jsonResponse({
            error: "Could not link that player. The player name or Discord account may already be linked."
        }, 409);
    }

    return jsonResponse({ claimId, status: reviewedClaim.status });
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

        if (url.pathname === "/api/account") {
            return request.method === "GET"
                ? getAccountInfo(request, env)
                : textResponse("Method not allowed.", 405, { Allow: "GET" });
        }

        if (url.pathname === "/api/users") {
            return request.method === "GET"
                ? getPublicDiscordUsers(env)
                : textResponse("Method not allowed.", 405, { Allow: "GET" });
        }

        const publicDiscordUserMatch = url.pathname.match(/^\/api\/users\/([^/]+)$/);

        if (publicDiscordUserMatch) {
            return request.method === "GET"
                ? getPublicDiscordUser(request, env, publicDiscordUserMatch[1])
                : textResponse("Method not allowed.", 405, { Allow: "GET" });
        }

        if (url.pathname === "/api/level-submissions") {
            return request.method === "POST"
                ? submitLevel(request, env)
                : textResponse("Method not allowed.", 405, { Allow: "POST" });
        }

        if (url.pathname === "/api/comments") {
            if (request.method === "GET") {
                return getLevelComments(request, env, url);
            }

            if (request.method === "POST") {
                return createLevelComment(request, env);
            }

            return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
        }

        const commentMatch = url.pathname.match(/^\/api\/comments\/([^/]+)$/);

        if (commentMatch) {
            return request.method === "DELETE"
                ? deleteLevelComment(request, env, commentMatch[1])
                : textResponse("Method not allowed.", 405, { Allow: "DELETE" });
        }

        if (url.pathname === "/api/clans") {
            if (request.method === "GET") {
                return getClans(request, env);
            }

            if (request.method === "POST") {
                return createClan(request, env);
            }

            return textResponse("Method not allowed.", 405, { Allow: "GET, POST" });
        }

        const clanActionMatch = url.pathname.match(
            /^\/api\/clans\/([^/]+)\/(join|leave|disband)$/
        );

        if (clanActionMatch) {
            if (request.method !== "POST") {
                return textResponse("Method not allowed.", 405, { Allow: "POST" });
            }

            const [, clanId, action] = clanActionMatch;

            if (action === "join") {
                return requestToJoinClan(request, env, clanId);
            }

            if (action === "leave") {
                return leaveClan(request, env, clanId);
            }

            return disbandClan(request, env, clanId);
        }

        const clanRequestActionMatch = url.pathname.match(
            /^\/api\/clan-requests\/([^/]+)\/(approve|reject|cancel)$/
        );

        if (clanRequestActionMatch) {
            return request.method === "POST"
                ? reviewClanJoinRequest(
                    request,
                    env,
                    clanRequestActionMatch[1],
                    clanRequestActionMatch[2]
                )
                : textResponse("Method not allowed.", 405, { Allow: "POST" });
        }

        if (url.pathname === "/api/player-claims") {
            return request.method === "POST"
                ? getPlayerClaim(request, env)
                : textResponse("Method not allowed.", 405, { Allow: "POST" });
        }

        if (url.pathname === "/api/owner/claims") {
            return request.method === "GET"
                ? getPendingPlayerClaims(request, env)
                : textResponse("Method not allowed.", 405, { Allow: "GET" });
        }

        const reviewMatch = url.pathname.match(
            /^\/api\/owner\/claims\/([^/]+)\/(approve|reject)$/
        );

        if (reviewMatch) {
            return request.method === "POST"
                ? reviewPlayerClaim(request, env, reviewMatch[1], reviewMatch[2])
                : textResponse("Method not allowed.", 405, { Allow: "POST" });
        }

        if (url.pathname.startsWith("/auth/") || url.pathname.startsWith("/api/")) {
            return textResponse("Not found.", 404);
        }

        return env.ASSETS.fetch(request);
    }
};
