const clanLeaderboardList = document.querySelector("#clan-leaderboard-list");
const clanLeaderboardStatus = document.querySelector("#clan-leaderboard-status");
const listKey = LIST_PAGE_CONTEXT.isChallengeList ? "zcl" : "zll";
const playerListLabel = LIST_PAGE_CONTEXT.isChallengeList ? "ZCL" : "ZLL";
const selectedClanId = new URLSearchParams(window.location.search).get("clan");
const clanProfile = document.querySelector("#clan-profile");
const clanPageTitle = document.querySelector("#clans-page-title");
const clanPageLinks = document.querySelector("#clan-page-links");
const clanManagementPanel = document.querySelector("#clan-panel");
const clanRankings = document.querySelector("#clan-rankings");
document.querySelector(
    listKey === "zcl" ? "#clan-leaderboard-zcl" : "#clan-leaderboard-zll"
)?.setAttribute("aria-current", "page");

if (selectedClanId) {
    clanPageTitle.hidden = true;
    clanPageLinks.hidden = true;
    clanManagementPanel.hidden = true;
    clanRankings.hidden = true;
    clanProfile.hidden = false;
    document.querySelector("#clan-profile-zcl")?.setAttribute(
        "aria-current",
        listKey === "zcl" ? "page" : "false"
    );
    document.querySelector("#clan-profile-zll")?.setAttribute(
        "aria-current",
        listKey === "zll" ? "page" : "false"
    );
}

function clanLeaderboardElement(tagName, text, className = "") {
    const element = document.createElement(tagName);
    element.textContent = text;

    if (className) {
        element.className = className;
    }

    return element;
}

async function fetchClanLeaderboardData(url) {
    const response = await fetch(url, { cache: "no-store" });
    let data;

    try {
        data = await response.json();
    } catch {
        throw new Error(`Serwer zwrócił nieprawidłową odpowiedź (${response.status}).`);
    }

    if (!response.ok) {
        throw new Error(data.error || `Żądanie nie powiodło się (${response.status}).`);
    }

    return data;
}

function buildClanLeaderboardScores(clans, players, levels, packs) {
    const activeLevels = levels.filter(level => !isLegacyLevel(level));
    const activeLevelCount = activeLevels.length;
    const ranksByIdentifier = new Map();

    activeLevels.forEach((level, index) => {
        const rank = index + 1;
        const levelEntry = {
            level,
            rank,
            points: getPoints(rank, activeLevelCount)
        };
        [level.name, level.id].forEach(identifier => {
            const key = String(identifier ?? "").trim().toLowerCase();
            if (key && !ranksByIdentifier.has(key)) {
                ranksByIdentifier.set(key, levelEntry);
            }
        });
    });

    const playersByName = new Map(
        players.map(player => [String(player.Player ?? "").trim().toLowerCase(), player])
    );

    return clans.map(clan => {
        let levelPoints = 0;
        let packPoints = 0;
        let extremesCount = 0;
        let hardestLevelRank = null;
        let linkedMembersWithRecords = 0;
        const completedLevels = new Map();
        const createdLevels = new Map();
        const members = clan.members.map(member => {
            const profile = (member.profiles ?? []).find(
                candidate => candidate.list === listKey
            );
            const player = profile
                ? playersByName.get(String(profile.playerName).trim().toLowerCase())
                : null;

            if (!player) {
                return {
                    username: member.username,
                    playerName: profile?.playerName ?? null,
                    points: 0,
                    completed: 0,
                    completedLevels: [],
                    createdLevels: [],
                    hasRecord: false
                };
            }

            linkedMembersWithRecords += 1;
            let memberLevelPoints = 0;
            let memberPackPoints = 0;
            let memberExtremes = 0;
            let memberHardestRank = null;
            const memberCompletedLevels = [];
            const memberCreatedLevels = new Map();
            const memberCompletedRanks = new Set();

            getPlayerCompletions(player).forEach(completion => {
                const key = String(completion ?? "").trim().toLowerCase();
                if (!key) {
                    return;
                }

                const levelEntry = ranksByIdentifier.get(key);
                if (!levelEntry) {
                    return;
                }

                if (memberCompletedRanks.has(levelEntry.rank)) {
                    return;
                }
                memberCompletedRanks.add(levelEntry.rank);

                if (levelEntry.rank <= 100) {
                    memberLevelPoints += levelEntry.points;
                }
                memberCompletedLevels.push(levelEntry);
                memberHardestRank = memberHardestRank === null
                    ? levelEntry.rank
                    : Math.min(memberHardestRank, levelEntry.rank);

                if (levelEntry.rank <= 10) {
                    memberExtremes += 1;
                }

                const clanLevel = completedLevels.get(levelEntry.rank) ?? {
                    ...levelEntry,
                    completedBy: []
                };
                clanLevel.completedBy.push(member.username);
                completedLevels.set(levelEntry.rank, clanLevel);
            });

            if (LIST_PAGE_CONTEXT.isChallengeList) {
                memberPackPoints = getPlayerPackStatuses(player, packs, levels)
                    .filter(pack => pack.completed)
                    .reduce((sum, pack) => sum + pack.points, 0);

                const built = Array.isArray(player.Built) ? player.Built : [];
                built.forEach(levelName => {
                    const levelEntry = ranksByIdentifier.get(
                        String(levelName ?? "").trim().toLowerCase()
                    );

                    if (levelEntry && !memberCreatedLevels.has(levelEntry.rank)) {
                        const clanLevel = createdLevels.get(levelEntry.rank) ?? {
                            ...levelEntry,
                            createdBy: []
                        };
                        clanLevel.createdBy.push(member.username);
                        createdLevels.set(levelEntry.rank, clanLevel);
                        memberCreatedLevels.set(levelEntry.rank, levelEntry);
                    }
                });
            }

            levelPoints += memberLevelPoints;
            packPoints += memberPackPoints;
            extremesCount += memberExtremes;
            if (memberHardestRank !== null) {
                hardestLevelRank = hardestLevelRank === null
                    ? memberHardestRank
                    : Math.min(hardestLevelRank, memberHardestRank);
            }

            return {
                username: member.username,
                playerName: profile.playerName,
                points: memberLevelPoints + memberPackPoints,
                completed: memberCompletedLevels.length,
                completedLevels: memberCompletedLevels,
                createdLevels: [...memberCreatedLevels.values()],
                extremesCount: memberExtremes,
                hasRecord: true
            };
        });

        return {
            ...clan,
            levelPoints,
            packPoints,
            totalPoints: levelPoints + packPoints,
            completedCount: completedLevels.size,
            completedLevels: [...completedLevels.values()]
                .sort((left, right) => left.rank - right.rank),
            createdLevels: [...createdLevels.values()]
                .sort((left, right) => left.rank - right.rank),
            extremesCount,
            hardestLevelRank,
            linkedMembersWithRecords,
            members
        };
    }).sort((left, right) =>
        right.totalPoints - left.totalPoints ||
        left.name.localeCompare(right.name, "pl")
    );
}

function renderClanLeaderboard(clans) {
    clanLeaderboardList.replaceChildren();

    if (clans.length === 0) {
        clanLeaderboardList.append(clanLeaderboardElement(
            "p",
            "Nie ma jeszcze żadnych klanów.",
            "account-empty"
        ));
        return;
    }

    clans.forEach((clan, index) => {
        const entry = document.createElement("article");
        entry.className = "leaderboard-entry";
        const detailsId = `clan-members-${index}`;
        const row = document.createElement("div");
        row.className = "leaderboard-row";
        const toggle = clanLeaderboardElement(
            "button",
            `#${index + 1}`,
            "leaderboard-position leaderboard-row-toggle"
        );
        toggle.type = "button";
        toggle.setAttribute("aria-expanded", "false");
        toggle.setAttribute("aria-controls", detailsId);
        toggle.setAttribute("aria-label", `Pokaż członków klanu ${clan.name}`);

        const title = document.createElement("span");
        title.className = "leaderboard-player";
        const clanLink = clanLeaderboardElement(
            "a",
            clan.name,
            "leaderboard-player-name clan-leaderboard-link"
        );
        const clanUrl = new URL("./clans.html", window.location.href);
        clanUrl.searchParams.set("clan", clan.id);
        if (listKey === "zcl") {
            clanUrl.searchParams.set("list", "zcl");
        }
        clanLink.href = clanUrl.toString();
        title.append(clanLink);
        title.append(clanLeaderboardElement(
            "span",
            `${clan.memberCount} członków · ${clan.completedCount} ukończonych leveli · profile ${clan.linkedMembersWithRecords}/${clan.memberCount}`,
            "leaderboard-player-stats"
        ));

        const points = clanLeaderboardElement(
            "span",
            `${clan.totalPoints.toLocaleString("pl-PL")} ZLP`,
            "leaderboard-points"
        );
        row.append(toggle, title, points);

        const details = document.createElement("div");
        details.id = detailsId;
        details.className = "leaderboard-demons clan-leaderboard-members";
        details.hidden = true;
        details.append(clanLeaderboardElement(
            "h2",
            `Członkowie klanu ${clan.name}`,
            "leaderboard-demons-title"
        ));

        const memberList = document.createElement("ul");
        memberList.className = "clan-leaderboard-member-list";
        clan.members.forEach(member => {
            const memberRow = document.createElement("li");
            memberRow.append(clanLeaderboardElement("strong", member.username));
            if (member.hasRecord) {
                memberRow.append(clanLeaderboardElement(
                    "span",
                    `${member.completed} leveli · ${member.points.toLocaleString("pl-PL")} ZLP`
                ));
            } else {
                memberRow.append(clanLeaderboardElement(
                    "span",
                    member.playerName
                        ? `Brak rekordu gracza ${member.playerName} w ${playerListLabel}.`
                        : `Niepodpięty profil gracza na ${playerListLabel}.`,
                    "clan-leaderboard-unlinked"
                ));
            }
            memberList.append(memberRow);
        });
        details.append(memberList);
        toggle.addEventListener("click", () => {
            const expanded = toggle.getAttribute("aria-expanded") === "true";
            toggle.setAttribute("aria-expanded", String(!expanded));
            details.hidden = expanded;
        });
        entry.append(row, details);
        clanLeaderboardList.append(entry);
    });
}

function getClanRank(clans, clan, metric, comparator) {
    const rankedClans = clans
        .filter(candidate => metric(candidate) !== null)
        .sort(comparator);
    const rank = rankedClans.findIndex(candidate => candidate.id === clan.id);
    return rank === -1 ? "—" : `#${rank + 1}`;
}

function renderClanProfileLevelList(clan, kind) {
    const tabs = [...document.querySelectorAll(".clan-profile-tab")];
    const selectedTab = tabs.find(tab => tab.dataset.profileLevels === kind);
    const levelList = document.querySelector("#clan-profile-level-list");
    const status = document.querySelector("#clan-profile-status");
    const levels = kind === "completed" ? clan.completedLevels : clan.createdLevels;

    tabs.forEach(tab => {
        const selected = tab === selectedTab;
        tab.setAttribute("aria-selected", String(selected));
        tab.tabIndex = selected ? 0 : -1;
    });
    document.querySelector("#clan-profile-levels")
        .setAttribute("aria-labelledby", selectedTab.id);

    levelList.replaceChildren();
    status.textContent = kind === "completed"
        ? `${levels.length} ukończonych leveli na ${playerListLabel}.`
        : `${levels.length} stworzonych leveli na ${playerListLabel}.`;

    if (levels.length === 0) {
        levelList.append(clanLeaderboardElement(
            "li",
            kind === "completed"
                ? "Brak zapisanych ukończeń."
                : "Brak zapisanych stworzonych leveli.",
            "clan-profile-empty"
        ));
        return;
    }

    levels.forEach(entry => {
        const level = entry.level;
        const item = document.createElement("li");
        const link = document.createElement("a");
        const levelUrl = new URL("./level.html", window.location.href);
        levelUrl.searchParams.set("id", String(level.id ?? ""));
        if (listKey === "zcl") {
            levelUrl.searchParams.set("list", "zcl");
        }
        link.href = levelUrl.toString();
        link.className = "clan-profile-level";

        if (level.id != null) {
            const thumbnailUrl =
                `https://raw.githubusercontent.com/All-Rated-Extreme-Demon-List/Thumbnails/main/levels/cards/${encodeURIComponent(String(level.id))}.webp`;
            link.style.backgroundImage =
                `linear-gradient(90deg, rgba(5, 12, 20, 0.88), rgba(5, 12, 20, 0.28)), url("${thumbnailUrl}")`;
        }

        link.append(clanLeaderboardElement(
            "span",
            `#${entry.rank}`,
            "clan-profile-level-rank"
        ));

        const details = document.createElement("span");
        details.className = "clan-profile-level-details";
        details.append(clanLeaderboardElement(
            "strong",
            String(level.name ?? "Nieznany level")
        ));

        const meta = document.createElement("span");
        meta.className = "clan-profile-level-meta";
        const metaParts = [];
        if (kind === "completed") {
            metaParts.push(`+${entry.points} ZLP`);
        } else {
            metaParts.push("Stworzone przez członka klanu");
        }
        const addedAt = level.AddedAt ?? level.addedAt;
        if (typeof addedAt === "string" && addedAt.trim()) {
            metaParts.push(`Dodano ${addedAt.trim()}`);
        }
        meta.append(document.createTextNode(`${metaParts.join(" · ")} · `));
        const contributors = kind === "completed" ? entry.completedBy : entry.createdBy;
        meta.append(clanLeaderboardElement(
            "span",
            `${kind === "completed" ? "Ukończone" : "Stworzone"} przez: ${contributors.join(", ")}`,
            "clan-profile-level-contributors"
        ));
        details.append(meta);
        link.append(details);
        item.append(link);
        levelList.append(item);
    });
}

function renderClanProfile(clan, clans) {
    const memberCountLabel = clan.memberCount === 1 ? "członek" : "członków";
    document.title = `${clan.name} — Klany Zwariowanej Listy`;
    document.querySelector("#clan-profile-name").textContent = clan.name;
    document.querySelector("#clan-profile-level-points").textContent =
        `${clan.levelPoints.toLocaleString("pl-PL")} ZLP`;
    document.querySelector("#clan-profile-subtitle").textContent =
        `${clan.memberCount} ${memberCountLabel} · ${clan.completedCount} ukończonych leveli · ${clan.linkedMembersWithRecords}/${clan.memberCount} profili z wynikami`;
    document.querySelector("#clan-profile-points-rank").textContent =
        getClanRank(
            clans,
            clan,
            candidate => candidate.totalPoints,
            (left, right) =>
                right.totalPoints - left.totalPoints ||
                left.name.localeCompare(right.name, "pl")
        );
    document.querySelector("#clan-profile-extremes-rank").textContent =
        getClanRank(
            clans,
            clan,
            candidate => candidate.extremesCount,
            (left, right) =>
                right.extremesCount - left.extremesCount ||
                left.name.localeCompare(right.name, "pl")
        );
    document.querySelector("#clan-profile-hardest-rank").textContent =
        getClanRank(
            clans,
            clan,
            candidate => candidate.hardestLevelRank,
            (left, right) =>
                left.hardestLevelRank - right.hardestLevelRank ||
                left.name.localeCompare(right.name, "pl")
        );
    document.querySelector("#clan-profile-members-title").textContent =
        `CZŁONKOWIE (${clan.memberCount})`;

    const zllUrl = new URL("./clans.html", window.location.href);
    zllUrl.searchParams.set("clan", clan.id);
    const zclUrl = new URL(zllUrl);
    zclUrl.searchParams.set("list", "zcl");
    document.querySelector("#clan-profile-back").href =
        `./clans.html${listKey === "zcl" ? "?list=zcl" : ""}`;
    document.querySelector("#clan-profile-zll").href = zllUrl.toString();
    document.querySelector("#clan-profile-zcl").href = zclUrl.toString();
    document.querySelector("#clan-profile-member-leaderboard").href =
        `./leaderboard.html${listKey === "zcl" ? "?list=zcl" : ""}`;

    const memberList = document.querySelector("#clan-profile-members");
    memberList.replaceChildren();
    const rankedMembers = [...clan.members].sort((left, right) =>
        right.points - left.points ||
        left.username.localeCompare(right.username, "pl")
    );
    const topMemberPoints = rankedMembers.find(member => member.hasRecord)?.points ?? 0;

    rankedMembers.forEach(member => {
        const item = document.createElement("li");
        item.className = "clan-profile-member";
        item.append(clanLeaderboardElement(
            "span",
            String(member.username).trim().charAt(0).toUpperCase(),
            "clan-profile-member-avatar"
        ));
        const name = document.createElement("span");
        name.className = "clan-profile-member-name";
        name.append(clanLeaderboardElement("strong", member.username));
        if (member.hasRecord && member.points === topMemberPoints && topMemberPoints > 0) {
            name.append(clanLeaderboardElement(
                "span",
                "♛",
                "clan-profile-top-member"
            ));
        }

        const memberPoints = member.hasRecord
            ? `${member.points.toLocaleString("pl-PL")} ZLP`
            : "Brak podpiętego profilu";
        item.append(
            name,
            clanLeaderboardElement("span", memberPoints, "clan-profile-member-points")
        );
        memberList.append(item);
    });

    document.querySelectorAll(".clan-profile-tab").forEach(tab => {
        tab.textContent = tab.dataset.profileLevels === "completed"
            ? `UKOŃCZONE (${clan.completedLevels.length})`
            : `STWORZONE (${clan.createdLevels.length})`;
        tab.addEventListener("click", () => {
            renderClanProfileLevelList(clan, tab.dataset.profileLevels);
        });
    });
    renderClanProfileLevelList(clan, "completed");
}

async function loadClanLeaderboard() {
    const status = selectedClanId
        ? document.querySelector("#clan-profile-status")
        : clanLeaderboardStatus;
    status.textContent = selectedClanId
        ? "Wczytywanie danych klanu…"
        : "Wczytywanie rankingu klanów…";
    clanLeaderboardList.replaceChildren();

    try {
        const playersUrl = LIST_PAGE_CONTEXT.playersUrl;
        const levelsUrl = LIST_PAGE_CONTEXT.levelsUrl;
        const responses = await Promise.all([
            fetchClanLeaderboardData("/api/clans"),
            fetchClanLeaderboardData(playersUrl),
            fetchClanLeaderboardData(levelsUrl),
            LIST_PAGE_CONTEXT.isChallengeList
                ? fetchClanLeaderboardData("./lists/challenge/packs.json")
                : Promise.resolve([])
        ]);
        const [clanData, players, levels, packs] = responses;

        if (
            !Array.isArray(clanData.clans) ||
            !Array.isArray(players) ||
            !Array.isArray(levels) ||
            !Array.isArray(packs)
        ) {
            throw new Error("Serwer zwrócił nieprawidłowe dane rankingu klanów.");
        }

        const clans = buildClanLeaderboardScores(
            clanData.clans,
            players,
            levels,
            packs
        );

        if (selectedClanId) {
            const clan = clans.find(candidate => candidate.id === selectedClanId);
            if (!clan) {
                throw new Error("Nie znaleziono klanu.");
            }
            renderClanProfile(clan, clans);
        } else {
            renderClanLeaderboard(clans);
            status.textContent =
                `Ranking ${playerListLabel}; punkty członków są sumowane, a ukończenia są liczone osobno dla każdego gracza.`;
        }
    } catch (error) {
        clanLeaderboardList.replaceChildren();
        status.textContent = error.message;

        if (error.message.includes("Discord login is required")) {
            const loginLink = clanLeaderboardElement("a", "Zaloguj przez Discord");
            loginLink.className = "site-auth-button";
            loginLink.href = "/auth/discord";
            status.append(" ", loginLink);
        }

        console.error("Could not load clan leaderboard.", error);
    }
}

loadClanLeaderboard();
