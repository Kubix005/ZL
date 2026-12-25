import { readFile, writeFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";

const linksPath = "main/links.json";
const requestTimeoutMs = 20_000;
const requestConcurrency = 4;

export function getMedalClip(videoUrl) {
    if (typeof videoUrl !== "string" || !videoUrl.trim()) {
        throw new Error("links.json contains a record without a videoUrl");
    }

    let url;

    try {
        url = new URL(videoUrl);
    } catch {
        throw new Error("links.json contains an invalid videoUrl");
    }

    const isMedalHost =
        url.hostname === "medal.tv" || url.hostname.endsWith(".medal.tv");

    if (!isMedalHost) {
        return null;
    }

    const clipId = url.pathname.match(/\/clips\/([^/]+)\/?$/)?.[1];

    if (!clipId) {
        throw new Error(`Medal URL does not contain a clip ID: ${url.origin}${url.pathname}`);
    }

    return {
        id: clipId,
        url: `https://medal.tv${url.pathname}`
    };
}

async function checkClip(url, fetchImpl) {
    const response = await fetchImpl(url, {
        headers: { accept: "text/html" },
        signal: AbortSignal.timeout(requestTimeoutMs),
        redirect: "follow"
    });

    await response.body?.cancel();

    if (response.status === 404 || response.status === 410) {
        return "expired";
    }

    if (response.ok) {
        return "available";
    }

    throw new Error(`Medal returned HTTP ${response.status} for ${url}`);
}

async function mapWithConcurrency(items, concurrency, callback) {
    const results = new Array(items.length);
    let nextIndex = 0;

    const workers = Array.from(
        { length: Math.min(concurrency, items.length) },
        async () => {
            while (nextIndex < items.length) {
                const index = nextIndex++;
                results[index] = await callback(items[index]);
            }
        }
    );

    await Promise.all(workers);
    return results;
}

export async function inspectLinks(links, fetchImpl = fetch) {
    if (!Array.isArray(links)) {
        throw new Error(`${linksPath} must contain an array`);
    }

    const clips = new Map();
    const clipsByLinkIndex = links.map(link => {
        const clip = getMedalClip(link?.videoUrl);

        if (clip && !clips.has(clip.id)) {
            clips.set(clip.id, clip.url);
        }

        return clip?.id ?? null;
    });

    const clipEntries = [...clips.entries()];
    const statuses = await mapWithConcurrency(
        clipEntries,
        requestConcurrency,
        ([, url]) => checkClip(url, fetchImpl)
    );
    const expiredClipIds = new Set(
        statuses.flatMap((status, index) =>
            status === "expired" ? [clipEntries[index][0]] : []
        )
    );
    const expiredLinkIndexes = clipsByLinkIndex.flatMap((id, index) =>
        id && expiredClipIds.has(id) ? [index] : []
    );

    return {
        checkedClips: clipEntries.length,
        expiredClipIds,
        expiredLinkIndexes
    };
}

function findObjectSpans(jsonText) {
    const spans = [];
    let depth = 0;
    let inString = false;
    let escaped = false;
    let start = -1;

    for (let index = 0; index < jsonText.length; index += 1) {
        const character = jsonText[index];

        if (inString) {
            if (escaped) {
                escaped = false;
            } else if (character === "\\") {
                escaped = true;
            } else if (character === "\"") {
                inString = false;
            }

            continue;
        }

        if (character === "\"") {
            inString = true;
        } else if (character === "{") {
            if (depth === 0) {
                start = index;
            }

            depth += 1;
        } else if (character === "}") {
            depth -= 1;

            if (depth === 0 && start !== -1) {
                spans.push({ start, end: index + 1 });
                start = -1;
            }
        }
    }

    return spans;
}

function commaAfter(text, position) {
    let index = position;

    while (index < text.length && /\s/.test(text[index])) {
        index += 1;
    }

    if (text[index] !== ",") {
        throw new Error("Could not locate a links.json record separator");
    }

    return index;
}

function commaBefore(text, position) {
    let index = position - 1;

    while (index >= 0 && /\s/.test(text[index])) {
        index -= 1;
    }

    if (text[index] !== ",") {
        throw new Error("Could not locate a links.json record separator");
    }

    return index;
}

export function removeLinkRecords(jsonText, indexes) {
    const links = JSON.parse(jsonText);

    if (!Array.isArray(links)) {
        throw new Error(`${linksPath} must contain an array`);
    }

    const spans = findObjectSpans(jsonText);

    if (spans.length !== links.length) {
        throw new Error("Could not map links.json records to their source text");
    }

    const removals = [...new Set(indexes)].sort((left, right) => left - right);

    if (removals.some(index => !Number.isInteger(index) || index < 0 || index >= links.length)) {
        throw new Error("Invalid links.json record index");
    }

    const groups = [];

    for (const index of removals) {
        const current = groups.at(-1);

        if (current && index === current.end + 1) {
            current.end = index;
        } else {
            groups.push({ start: index, end: index });
        }
    }

    const ranges = groups.map(group => {
        const firstSpan = spans[group.start];
        const lastSpan = spans[group.end];

        if (group.end < spans.length - 1) {
            let start = firstSpan.start;

            if (group.start > 0) {
                start = commaBefore(jsonText, firstSpan.start) + 1;
            } else {
                while (start > 0 && /\s/.test(jsonText[start - 1])) {
                    start -= 1;
                }
            }

            return {
                start,
                end: commaAfter(jsonText, lastSpan.end) + 1
            };
        }

        if (group.start > 0) {
            return {
                start: commaBefore(jsonText, firstSpan.start),
                end: lastSpan.end
            };
        }

        return {
            start: firstSpan.start,
            end: lastSpan.end
        };
    });

    let updatedText = jsonText;

    for (const range of ranges.sort((left, right) => right.start - left.start)) {
        updatedText =
            updatedText.slice(0, range.start) +
            updatedText.slice(range.end);
    }

    JSON.parse(updatedText);
    return updatedText;
}

async function run() {
    const source = await readFile(linksPath, "utf8");
    const links = JSON.parse(source);
    const { checkedClips, expiredClipIds, expiredLinkIndexes } =
        await inspectLinks(links);

    if (expiredLinkIndexes.length === 0) {
        console.log(`Checked ${checkedClips} Medal clips; none are confirmed expired.`);
        return;
    }

    const updated = removeLinkRecords(source, expiredLinkIndexes);
    await writeFile(linksPath, updated);
    console.log(
        `Checked ${checkedClips} Medal clips; removed ${expiredClipIds.size} expired clips across ${expiredLinkIndexes.length} link records.`
    );
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
    await run();
}
