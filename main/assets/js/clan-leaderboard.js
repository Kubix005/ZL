const clanLeaderboardList = document.querySelector("#clan-leaderboard-list");
const clanLeaderboardStatus = document.querySelector("#clan-leaderboard-status");
const listKey = LIST_PAGE_CONTEXT.isChallengeList ? "zcl" : "zll";
const playerListLabel = LIST_PAGE_CONTEXT.isChallengeList ? "ZCL" : "ZLL";
document.querySelector(
    listKey === "zcl" ? "#clan-leaderboard-zcl" : "#clan-leaderboard-zll"
)?.setAttribute("aria-current", "page");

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
    const legacyNames = new Set(
        levels
            .filter(isLegacyLevel)
            .map(level => String(level.name ?? "").trim().toLowerCase())
    );

    activeLevels.slice(0, 100).forEach((level, index) => {
        const rank = index + 1;
        [level.name, level.id].forEach(identifier => {
            const key = String(identifier ?? "").trim().toLowerCase();
            if (key && !ranksByIdentifier.has(key)) {
                ranksByIdentifier.set(key, rank);
            }
        });
    });

    const playersByName = new Map(
        players.map(player => [String(player.Player ?? "").trim().toLowerCase(), player])
    );

    return clans.map(clan => {
        let totalPoints = 0;
        let completedCount = 0;
        let linkedMembersWithRecords = 0;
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
                    hasRecord: false
                };
            }

            linkedMembersWithRecords += 1;
            let memberPoints = 0;
            let memberCompleted = 0;

            getPlayerCompletions(player).forEach(completion => {
                const key = String(completion ?? "").trim().toLowerCase();
                if (!key || legacyNames.has(key)) {
                    return;
                }

                const rank = ranksByIdentifier.get(key);
                if (!rank) {
                    return;
                }

                memberPoints += getPoints(rank, activeLevelCount);
                memberCompleted += 1;
            });

            if (LIST_PAGE_CONTEXT.isChallengeList) {
                memberPoints += getPlayerPackStatuses(player, packs, levels)
                    .filter(pack => pack.completed)
                    .reduce((sum, pack) => sum + pack.points, 0);
            }

            totalPoints += memberPoints;
            completedCount += memberCompleted;
            return {
                username: member.username,
                playerName: profile.playerName,
                points: memberPoints,
                completed: memberCompleted,
                hasRecord: true
            };
        });

        return {
            ...clan,
            totalPoints,
            completedCount,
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
        title.append(clanLeaderboardElement(
            "strong",
            clan.name,
            "leaderboard-player-name"
        ));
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

async function loadClanLeaderboard() {
    clanLeaderboardStatus.textContent = "Wczytywanie rankingu klanów…";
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

        renderClanLeaderboard(
            buildClanLeaderboardScores(clanData.clans, players, levels, packs)
        );
        clanLeaderboardStatus.textContent =
            `Ranking ${playerListLabel}; punkty członków są sumowane, a ukończenia są liczone osobno dla każdego gracza.`;
    } catch (error) {
        clanLeaderboardList.replaceChildren();
        clanLeaderboardStatus.textContent = error.message;

        if (error.message.includes("Discord login is required")) {
            const loginLink = clanLeaderboardElement("a", "Zaloguj przez Discord");
            loginLink.className = "site-auth-button";
            loginLink.href = "/auth/discord";
            clanLeaderboardStatus.append(" ", loginLink);
        }

        console.error("Could not load clan leaderboard.", error);
    }
}

loadClanLeaderboard();
