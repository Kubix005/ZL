import assert from "node:assert/strict";
import test from "node:test";
import { inspectLinks, removeLinkRecords } from "./check-medal-links.mjs";

function response(status) {
    return {
        status,
        ok: status >= 200 && status < 300,
        body: null
    };
}

test("removes only links whose Medal clips return a confirmed expired status", async () => {
    const links = [
        {
            player: "Expired",
            levelId: ["1"],
            videoUrl: "https://medal.tv/games/geometry-dash/clips/expired?invite=old"
        },
        {
            player: "Unlisted",
            levelId: ["2"],
            videoUrl: "https://medal.tv/pl/games/geometry-dash/clips/unlisted"
        },
        {
            player: "YouTube",
            levelId: ["3"],
            videoUrl: "https://youtu.be/active"
        }
    ];
    const inspectedUrls = [];
    const result = await inspectLinks(links, async url => {
        inspectedUrls.push(url);
        return response(url.endsWith("/expired") ? 404 : 200);
    });

    assert.equal(result.checkedClips, 2);
    assert.deepEqual(result.expiredLinkIndexes, [0]);
    assert.deepEqual(inspectedUrls.sort(), [
        "https://medal.tv/games/geometry-dash/clips/expired",
        "https://medal.tv/pl/games/geometry-dash/clips/unlisted"
    ]);
});

test("keeps all links and fails closed on temporary or unexpected HTTP errors", async () => {
    const links = [{
        player: "Player",
        levelId: ["1"],
        videoUrl: "https://medal.tv/games/geometry-dash/clips/clip-id"
    }];

    await assert.rejects(
        inspectLinks(links, async () => response(503)),
        /HTTP 503/
    );
});

test("checks duplicate URLs once and removes every link record for an expired clip", async () => {
    const links = [
        {
            player: "Player one",
            levelId: ["1"],
            videoUrl: "https://medal.tv/games/geometry-dash/clips/shared?invite=one"
        },
        {
            player: "Player two",
            levelId: ["2"],
            videoUrl: "https://medal.tv/games/geometry-dash/clips/shared?invite=two"
        }
    ];
    let requestCount = 0;
    const result = await inspectLinks(links, async () => {
        requestCount += 1;
        return response(410);
    });

    assert.equal(requestCount, 1);
    assert.deepEqual(result.expiredLinkIndexes, [0, 1]);
});

test("removes complete records while preserving the original text of survivors", () => {
    const source = `[
  {"player":"Keep one","levelId":["1"],"videoUrl":"https://youtu.be/one"},
  {"player":"Remove","levelId":["2"],"videoUrl":"https://medal.tv/x/clips/expired"},
  {"player":"Also remove","levelId":["4"],"videoUrl":"https://medal.tv/x/clips/expired-again"},
  {"player":"Keep two","levelId":["3"],"videoUrl":"https://youtu.be/two"}
]`;

    assert.equal(
        removeLinkRecords(source, [1, 2]),
        `[
  {"player":"Keep one","levelId":["1"],"videoUrl":"https://youtu.be/one"},
  {"player":"Keep two","levelId":["3"],"videoUrl":"https://youtu.be/two"}
]`
    );

    assert.equal(
        removeLinkRecords(source, [3]),
        `[
  {"player":"Keep one","levelId":["1"],"videoUrl":"https://youtu.be/one"},
  {"player":"Remove","levelId":["2"],"videoUrl":"https://medal.tv/x/clips/expired"},
  {"player":"Also remove","levelId":["4"],"videoUrl":"https://medal.tv/x/clips/expired-again"}
]`
    );
});
