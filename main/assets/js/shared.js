const LIST_PAGE_CONTEXT = (() => {
    const isChallengeList =
        new URLSearchParams(window.location.search).get("list") === "zcl";

    return {
        isChallengeList,
        levelsUrl: isChallengeList
            ? "./lists/challenge/levels.json"
            : "./lists/zll/levels.json",
        playersUrl: isChallengeList
            ? "./challenge-players.json"
            : "./players.json",
        linksUrl: isChallengeList
            ? "./links.json"
            : "./lists/zll/levels-links.json",
        completionField: isChallengeList ? "ChallengeDemons" : "Demons"
    };
})();

function getPlayerCompletions(player) {
    const bodyCompletionField =
        document.body?.dataset?.completionField || "";
    const isChallengeList =
        LIST_PAGE_CONTEXT.isChallengeList ||
        bodyCompletionField === "ChallengeDemons";
    const completionField =
        bodyCompletionField ||
        LIST_PAGE_CONTEXT.completionField;
    const completionFields = [completionField];

    if (isChallengeList) {
        completionFields.push("Verified");
    }

    const completions = completionFields.flatMap(field =>
        Array.isArray(player[field]) ? player[field] : []
    );
    const seenCompletions = new Set();

    return completions.filter(completion => {
        const name = String(completion ?? "").trim();
        const key = name.toLowerCase();

        if (!key || seenCompletions.has(key)) {
            return false;
        }

        seenCompletions.add(key);
        return true;
    }).map(String);
}

function getPlayerPackStatuses(player, packs, levels) {
    if (!Array.isArray(packs) || !Array.isArray(levels)) {
        throw new Error("Dane paczek lub leveli mają nieprawidłowy format.");
    }

    const activeLevelCount = levels.filter(level => !isLegacyLevel(level)).length;
    const activeLevels = levels
        .filter(level => !isLegacyLevel(level))
        .slice(0, 100);
    const levelsById = new Map(
        activeLevels
            .filter(level => level.id != null)
            .map((level, index) => [
                String(level.id).trim().toLowerCase(),
                { level, rank: index + 1 }
            ])
    );
    const completedIdentifiers = new Set(
        getPlayerCompletions(player)
            .map(completion => String(completion).trim().toLowerCase())
    );
    const seenPackNames = new Set();

    return packs.map((pack, packIndex) => {
        const packName = typeof pack?.name === "string" ? pack.name.trim() : "";
        const packKey = packName.toLowerCase();

        if (!packName || seenPackNames.has(packKey)) {
            throw new Error(`Nieprawidłowa lub powielona nazwa paczki (wpis ${packIndex + 1}).`);
        }

        seenPackNames.add(packKey);

        const hasBottomFiveSelection = pack.levelSelection === "bottom-5";

        if (pack.levelSelection != null && !hasBottomFiveSelection) {
            throw new Error(`Nieznany wybór leveli w paczce "${packName}".`);
        }

        if (hasBottomFiveSelection && pack.levels != null) {
            throw new Error(`Paczka "${packName}" nie może łączyć wyboru dynamicznego z listą leveli.`);
        }

        const packMembers = hasBottomFiveSelection
            ? activeLevels.slice(0, 100).slice(-5).map(level => ({
                name: level.name,
                id: level.id
            }))
            : pack.levels;

        if (!Array.isArray(packMembers) || packMembers.length === 0) {
            throw new Error(`Paczka "${packName}" musi zawierać co najmniej jeden level.`);
        }

        const seenLevelIds = new Set();
        const packLevels = packMembers.map((member, memberIndex) => {
            const id = String(member?.id ?? "").trim();
            const name = typeof member?.name === "string" ? member.name.trim() : "";
            const idKey = id.toLowerCase();
            const entry = levelsById.get(idKey);

            if (!id || !name || !entry) {
                throw new Error(`Nieprawidłowy level ${memberIndex + 1} w paczce "${packName}".`);
            }

            if (seenLevelIds.has(idKey)) {
                throw new Error(`Powielony level "${name}" w paczce "${packName}".`);
            }

            if (String(entry.level.name).trim().toLowerCase() !== name.toLowerCase()) {
                throw new Error(`Nazwa levela o ID ${id} nie zgadza się z levels.json.`);
            }

            seenLevelIds.add(idKey);

            return {
                name: String(entry.level.name).trim(),
                id,
                rank: entry.rank,
                points: getPoints(entry.rank, activeLevelCount),
                completed: completedIdentifiers.has(idKey) ||
                    completedIdentifiers.has(name.toLowerCase())
            };
        });
        const points = Math.round(
            packLevels.reduce((total, level) => total + level.points, 0) /
            packLevels.length
        );

        return {
            name: packName,
            levels: packLevels,
            points,
            completed: packLevels.every(level => level.completed)
        };
    });
}

if (LIST_PAGE_CONTEXT.isChallengeList) {
    const listSpecificPages = new Set([
        "leaderboard.html",
        "clans.html",
        "level.html",
        "levels.html",
        "recently.html",
        "unbeaten.html",
        "winners.html",
        "compare.html",
        "new-levels.html",
        "authors.html",
        "packs.html"
    ]);

    document.querySelectorAll(".page-links a, .action-links a").forEach(link => {
        const url = new URL(link.href, window.location.href);
        const pageName = url.pathname.split("/").pop();

        if (listSpecificPages.has(pageName)) {
            url.searchParams.set("list", "zcl");
            link.href = url.toString();
        } else if (pageName === "prediction.html" || pageName === "progress.html") {
            link.remove();
        }
    });
}

function getPoints(rank, levelCount) {
    const maxPoints = 500;
    const minPoints = 1;
    const exponent = 8;
    const boostAfterRank = 10;
    const tailBoost = 0.25;
    const maxRank = levelCount + 20;
    const progress = Math.max(
        0,
        Math.min(1, (maxRank - rank) / (maxRank - 1))
    );
    let points = minPoints +
        (maxPoints - minPoints) * Math.pow(progress, exponent);

    if (rank > boostAfterRank) {
        const boostStartProgress = (maxRank - boostAfterRank) / (maxRank - 1);
        const boostStartPoints = minPoints +
            (maxPoints - minPoints) * Math.pow(boostStartProgress, exponent);
        const tailProgress = Math.max(
            0,
            Math.min(1, (maxRank - rank) / (maxRank - boostAfterRank))
        );
        const linearTailPoints = minPoints +
            (boostStartPoints - minPoints) * tailProgress;

        points += (linearTailPoints - points) * tailBoost;
    }

    return Math.round(points);
}

function isLegacyLevel(level) {
    return level?.legacy === true ||
        String(level?.legacy ?? "").trim().toLowerCase() === "true";
}

function parseProgressValue(value) {
    if (Array.isArray(value)) {
        if (value.length === 0) {
            return null;
        }

        const progressValues = value.map(parseProgressValue);

        if (progressValues.some(progressValue => !progressValue)) {
            return null;
        }

        return combineProgressValues(progressValues);
    }

    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 100) {
        return {
            start: 0,
            end: value,
            reverseGradient: false,
            label: `${value}%`
        };
    }

    if (typeof value !== "string") {
        return null;
    }

    const normalizedValue = value.trim();
    const percentageMatch = normalizedValue.match(/^(\d+(?:\.\d+)?)$/);

    if (percentageMatch) {
        const percentage = Number(percentageMatch[1]);

        if (percentage <= 100) {
            return {
                start: 0,
                end: percentage,
                reverseGradient: false,
                label: `${percentage}%`
            };
        }
    }

    const rangeMatch = normalizedValue.match(/^(\d+(?:\.\d+)?)\s*-\s*100$/);

    if (!rangeMatch) {
        return null;
    }

    const start = Number(rangeMatch[1]);

    if (!Number.isFinite(start) || start < 0 || start >= 100) {
        return null;
    }

    return {
        start,
        end: 100,
        reverseGradient: true,
        label: `${start}-100%`
    };
}

function combineProgressValues(progressValues) {
    const sortedSegments = progressValues
        .flatMap(progressValue => progressValue.segments || [{
            start: progressValue.start,
            end: progressValue.end,
            reverseGradient: progressValue.reverseGradient
        }])
        .sort((a, b) => a.start - b.start || a.end - b.end);
    const segments = [];

    sortedSegments.forEach(segment => {
        const lastSegment = segments[segments.length - 1];

        if (!lastSegment || segment.start > lastSegment.end) {
            segments.push({ ...segment });
        } else {
            lastSegment.end = Math.max(lastSegment.end, segment.end);
            lastSegment.reverseGradient =
                lastSegment.reverseGradient || segment.reverseGradient;
        }
    });

    return {
        start: segments[0].start,
        end: segments[segments.length - 1].end,
        segments,
        label: [...new Set(progressValues.map(progressValue => progressValue.label))]
            .join(" + ")
    };
}

async function initializeDiscordAuth() {
    const header = document.querySelector("#hejder");

    if (!header) {
        return;
    }

    const controls = document.createElement("div");
    controls.className = "site-auth";
    controls.setAttribute("aria-live", "polite");
    header.append(controls);

    try {
        const response = await fetch("/api/me", { cache: "no-store" });

        if (!response.ok) {
            throw new Error(`Request failed with status ${response.status}.`);
        }

        const data = await response.json();

        if (!data.authenticated) {
            const loginLink = document.createElement("a");
            loginLink.className = "site-auth-button";
            loginLink.href = "/auth/discord";
            loginLink.textContent = "Zaloguj przez Discord";
            controls.append(loginLink);
            return;
        }

        const roleNames = {
            user: "Użytkownik",
            "list-admin": "Administrator listy",
            owner: "Właściciel"
        };
        const accountLink = document.createElement("a");
        accountLink.className = "site-auth-button";
        accountLink.href = "/account.html";
        accountLink.textContent = "Twoje konto";

        const profileLink = document.createElement("a");
        profileLink.className = "site-auth-button";
        profileLink.href = `/user.html?${new URLSearchParams({ id: data.user.id })}`;
        profileLink.textContent = "Profil";

        const identity = document.createElement("span");
        identity.className = "site-auth-identity";
        identity.textContent =
            `${data.user.username} · ${roleNames[data.user.role] ?? "Użytkownik"}`;

        const logoutButton = document.createElement("button");
        logoutButton.className = "site-auth-button";
        logoutButton.type = "button";
        logoutButton.textContent = "Wyloguj";
        logoutButton.addEventListener("click", async () => {
            logoutButton.disabled = true;

            try {
                const logoutResponse = await fetch("/auth/logout", {
                    method: "POST"
                });

                if (!logoutResponse.ok) {
                    throw new Error(`Request failed with status ${logoutResponse.status}.`);
                }

                window.location.reload();
            } catch (error) {
                logoutButton.disabled = false;
                logoutButton.textContent = "Błąd wylogowania";
                console.error("Could not log out from Discord.", error);
            }
        });

        controls.append(accountLink, profileLink, identity, logoutButton);
    } catch (error) {
        controls.textContent = "Logowanie niedostępne";
        console.error("Could not load the Discord login status.", error);
    }
}

function initializeSiteNavigation() {
    const header = document.querySelector("#hejder");

    if (!header) {
        return;
    }

    const isChallengeList =
        LIST_PAGE_CONTEXT.isChallengeList ||
        document.body.dataset.listName === "ZCL";
    const links = [
        { label: "Strona główna", path: "/index.html" },
        { label: "Zwariowany Level List (ZLL)", path: "/lists/zll/index.html" },
        { label: "Zwariowany Challenge List (ZCL)", path: "/lists/challenge/index.html" },
        { label: "Ranking graczy", path: "/leaderboard.html", listSpecific: true },
        { label: "Klany", path: "/clans.html", listSpecific: true },
        { label: "Lista leveli", path: "/levels.html", listSpecific: true },
        { label: "Ostatnio wbite", path: "/recently.html", listSpecific: true },
        { label: "Levele bez zwycięzców", path: "/unbeaten.html", listSpecific: true },
        { label: "Zwycięzcy leveli", path: "/winners.html", listSpecific: true },
        { label: "Porównaj graczy", path: "/compare.html", listSpecific: true },
        { label: "Nowe levele", path: "/new-levels.html", listSpecific: true },
        { label: "Autorzy", path: "/authors.html", listSpecific: true },
        { label: "Paczki ZCL", path: "/packs.html?list=zcl", challengeOnly: true },
        { label: "Przewidywanie levela", path: "/prediction.html", zllOnly: true },
        { label: "Progres graczy", path: "/progress.html", zllOnly: true },
        { label: "Użytkownicy", path: "/users.html" },
        { label: "Changelog", path: "/changelog.html" },
        { label: "Twoje konto", path: "/account.html" },
        { label: "Zaproponuj level", path: "/propose-level.html" }
    ];
    const navigation = document.createElement("details");
    navigation.className = "site-navigation";
    const toggle = document.createElement("summary");
    toggle.className = "site-auth-button site-navigation-toggle";
    toggle.textContent = "MENU";
    const menu = document.createElement("nav");
    menu.className = "site-navigation-menu";
    menu.setAttribute("aria-label", "Nawigacja po stronie");
    const currentUrl = new URL(window.location.href);

    for (const item of links) {
        if (
            (item.challengeOnly && !isChallengeList) ||
            (item.zllOnly && isChallengeList)
        ) {
            continue;
        }

        const url = new URL(item.path, window.location.origin);

        if (item.listSpecific && isChallengeList) {
            url.searchParams.set("list", "zcl");
        }

        const link = document.createElement("a");
        link.className = "site-navigation-link";
        link.href = url.toString();
        link.textContent = item.label;

        if (
            url.pathname === currentUrl.pathname &&
            url.searchParams.get("list") === currentUrl.searchParams.get("list")
        ) {
            link.setAttribute("aria-current", "page");
        }

        menu.append(link);
    }

    navigation.append(toggle, menu);
    header.append(navigation);
    navigation.addEventListener("toggle", () => {
        header.classList.toggle("site-navigation-open", navigation.open);
    });

    document.addEventListener("click", event => {
        if (!navigation.contains(event.target)) {
            navigation.open = false;
        }
    });

    navigation.addEventListener("keydown", event => {
        if (event.key === "Escape") {
            navigation.open = false;
            toggle.focus();
        }
    });
}

initializeSiteNavigation();
initializeDiscordAuth();