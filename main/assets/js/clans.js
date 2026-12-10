const clanPanel = new URLSearchParams(window.location.search).get("clan")
    ? null
    : document.querySelector("#clan-panel");

if (clanPanel) {
    const clanStatus = clanPanel.querySelector("#clan-status");
    const clanCreateForm = clanPanel.querySelector("#clan-create-form");
    const clanList = clanPanel.querySelector("#clan-list");
    const clanCompareLeft = clanPanel.querySelector("#clan-compare-left");
    const clanCompareRight = clanPanel.querySelector("#clan-compare-right");
    const clanCompareList = clanPanel.querySelector("#clan-compare-list");
    const clanCompareResults = clanPanel.querySelector("#clan-compare-results");
    const clanComparisonData = new Map();
    let comparisonClans = [];
    let comparisonRenderId = 0;
    clanCompareList.value = LIST_PAGE_CONTEXT.isChallengeList ? "zcl" : "zll";

    function createClanElement(tagName, text, className = "") {
        const element = document.createElement(tagName);
        element.textContent = text;

        if (className) {
            element.className = className;
        }

        return element;
    }

    async function requestClanApi(url, options = {}) {
        const response = await fetch(url, {
            cache: "no-store",
            ...options,
            headers: {
                "Content-Type": "application/json",
                ...options.headers
            }
        });
        let data;

        try {
            data = await response.json();
        } catch {
            const error = new Error(
                `Serwer zwrócił nieprawidłową odpowiedź (${response.status}).`
            );
            error.status = response.status;
            throw error;
        }

        if (!response.ok) {
            const error = new Error(
                data.error || `Żądanie nie powiodło się (${response.status}).`
            );
            error.status = response.status;
            throw error;
        }

        return data;
    }

    async function runClanAction(url, options = {}) {
        clanStatus.textContent = "";

        try {
            await requestClanApi(url, options);
            await loadClans();
        } catch (error) {
            clanStatus.textContent = error.message;
        }
    }

    function createClanAction(label, action, className = "site-auth-button account-action") {
        const button = createClanElement("button", label);
        button.type = "button";
        button.className = className;
        button.addEventListener("click", action);
        return button;
    }

    function renderClanCompareOptions(clans) {
        comparisonClans = clans;
        const previousLeftId = clanCompareLeft.value;
        const previousRightId = clanCompareRight.value;

        [clanCompareLeft, clanCompareRight].forEach(select => {
            select.replaceChildren();

            clans.forEach(clan => {
                const option = document.createElement("option");
                option.value = clan.id;
                option.textContent = clan.name;
                select.append(option);
            });

            select.disabled = clans.length === 0;
        });

        clanCompareLeft.value = clans.some(clan => clan.id === previousLeftId)
            ? previousLeftId
            : clans[0]?.id ?? "";
        clanCompareRight.value = clans.some(clan => clan.id === previousRightId)
            ? previousRightId
            : clans[1]?.id ?? clans[0]?.id ?? "";

        renderClanComparison(clans);
    }

    async function loadClanComparisonData(listKey) {
        if (!clanComparisonData.has(listKey)) {
            const paths = listKey === "zcl"
                ? ["./lists/challenge/levels.json", "./challenge-players.json"]
                : ["./lists/zll/levels.json", "./players.json"];
            const dataPromise = Promise.all(paths.map(path => requestClanApi(path)))
                .then(([levels, players]) => {
                    if (!Array.isArray(levels) || !Array.isArray(players)) {
                        throw new Error("Dane leveli lub graczy mają nieprawidłowy format.");
                    }

                    return { levels, players };
                })
                .catch(error => {
                    clanComparisonData.delete(listKey);
                    throw error;
                });
            clanComparisonData.set(listKey, dataPromise);
        }

        return clanComparisonData.get(listKey);
    }

    function getClanCompletionSet(clan, listKey, players) {
        const profiles = clan.members.flatMap(member =>
            (member.profiles ?? []).filter(profile => profile.list === listKey)
        );
        const playersByName = new Map(
            players.map(player => [String(player.Player).trim().toLowerCase(), player])
        );
        const completions = new Set();
        let linkedMembersWithRecords = 0;

        profiles.forEach(profile => {
            const player = playersByName.get(profile.playerName.trim().toLowerCase());
            if (!player) {
                return;
            }

            linkedMembersWithRecords += 1;
            const fields = listKey === "zcl"
                ? ["ChallengeDemons", "Verified"]
                : ["Demons"];
            fields.flatMap(field => Array.isArray(player[field]) ? player[field] : [])
                .forEach(completion => {
                    const key = String(completion ?? "").trim().toLowerCase();
                    if (key) {
                        completions.add(key);
                    }
                });
        });

        return {
            completions,
            linkedMembersWithRecords,
            memberCount: clan.memberCount
        };
    }

    function isClanLevelCompleted(level, completions) {
        return completions.has(String(level.id ?? "").trim().toLowerCase()) ||
            completions.has(String(level.name ?? "").trim().toLowerCase());
    }

    function renderMissingLevels(targetClan, sourceClan, targetCompletions, sourceCompletions, levels, listKey) {
        const section = document.createElement("section");
        section.className = "clan-compare-difference";

        const missingLevels = levels
            .map((level, index) => ({ level, rank: index + 1 }))
            .filter(({ level }) =>
                isClanLevelCompleted(level, sourceCompletions) &&
                !isClanLevelCompleted(level, targetCompletions)
            );
        const heading = createClanElement(
            "h4",
            `${targetClan.name} — levele ukończone przez ${sourceClan.name}, których brakuje temu klanowi (${missingLevels.length})`
        );
        section.append(heading);

        if (missingLevels.length === 0) {
            section.append(createClanElement(
                "p",
                `Brak leveli ukończonych tylko przez ${sourceClan.name}.`,
                "account-empty"
            ));
            return section;
        }

        const levelList = document.createElement("ol");
        levelList.className = "clan-compare-levels";
        missingLevels.forEach(({ level, rank }) => {
            const points = getPoints(rank, levels.length);
            const listItem = document.createElement("li");
            const link = document.createElement("a");
            const levelUrl = new URL("./level.html", window.location.href);
            levelUrl.searchParams.set("id", String(level.id ?? ""));
            if (listKey === "zcl") {
                levelUrl.searchParams.set("list", "zcl");
            }
            link.href = levelUrl.toString();
            link.className = "clan-compare-level";
            link.append(createClanElement("span", `#${rank}`, "clan-compare-rank"));

            const details = document.createElement("span");
            details.className = "clan-compare-level-details";
            details.append(createClanElement(
                "strong",
                String(level.name ?? "Nieznany level")
            ));
            details.append(createClanElement(
                "span",
                `${points.toLocaleString("pl-PL")} ZLP`,
                "clan-compare-points"
            ));
            link.append(details);
            listItem.append(link);
            levelList.append(listItem);
        });
        section.append(levelList);
        return section;
    }

    async function renderClanComparison(clans) {
        const renderId = ++comparisonRenderId;
        const leftClan = clans.find(clan => clan.id === clanCompareLeft.value);
        const rightClan = clans.find(clan => clan.id === clanCompareRight.value);
        clanCompareResults.replaceChildren();

        if (clans.length < 2) {
            clanCompareResults.append(createClanElement(
                "p",
                "Do porównania potrzebne są co najmniej dwa klany.",
                "account-empty"
            ));
            return;
        }

        if (!leftClan || !rightClan || leftClan.id === rightClan.id) {
            clanCompareResults.append(createClanElement(
                "p",
                "Wybierz dwa różne klany.",
                "account-empty"
            ));
            return;
        }

        clanCompareResults.append(createClanElement(
            "p",
            "Wczytywanie ukończonych leveli…",
            "account-empty"
        ));

        try {
            const listKey = clanCompareList.value;
            const { levels: allLevels, players } = await loadClanComparisonData(listKey);
            if (renderId !== comparisonRenderId) {
                return;
            }

            const levels = allLevels.filter(level => !isLegacyLevel(level));
            const leftProgress = getClanCompletionSet(leftClan, listKey, players);
            const rightProgress = getClanCompletionSet(rightClan, listKey, players);
            const leftCoverage = `${leftProgress.linkedMembersWithRecords}/${leftProgress.memberCount}`;
            const rightCoverage = `${rightProgress.linkedMembersWithRecords}/${rightProgress.memberCount}`;
            const coverage = createClanElement(
                "p",
                `Profile z wynikami: ${leftClan.name} ${leftCoverage}, ${rightClan.name} ${rightCoverage}. Członkowie bez podpiętego profilu nie są uwzględniani.`,
                "clan-compare-coverage"
            );
            clanCompareResults.replaceChildren(coverage);
            clanCompareResults.append(
                renderMissingLevels(
                    leftClan,
                    rightClan,
                    leftProgress.completions,
                    rightProgress.completions,
                    levels,
                    listKey
                ),
                renderMissingLevels(
                    rightClan,
                    leftClan,
                    rightProgress.completions,
                    leftProgress.completions,
                    levels,
                    listKey
                )
            );
        } catch (error) {
            if (renderId === comparisonRenderId) {
                clanCompareResults.replaceChildren(createClanElement(
                    "p",
                    `Nie udało się porównać klanów: ${error.message}`,
                    "account-message"
                ));
            }
            console.error("Could not compare clans.", error);
        }
    }

    function renderJoinRequests(clan, card) {
        if (clan.requests.length === 0) {
            return;
        }

        const requestSection = document.createElement("section");
        requestSection.className = "account-clan-requests";
        requestSection.append(createClanElement("h4", "Prośby o dołączenie"));

        clan.requests.forEach(joinRequest => {
            const requestCard = document.createElement("article");
            requestCard.className = "account-clan-request";
            requestCard.append(createClanElement("p", joinRequest.username));
            requestCard.append(createClanAction(
                "Akceptuj",
                () => runClanAction(
                    `/api/clan-requests/${encodeURIComponent(joinRequest.id)}/approve`,
                    { method: "POST" }
                )
            ));
            requestCard.append(createClanAction(
                "Odrzuć",
                () => runClanAction(
                    `/api/clan-requests/${encodeURIComponent(joinRequest.id)}/reject`,
                    { method: "POST" }
                )
            ));
            requestSection.append(requestCard);
        });

        card.append(requestSection);
    }

    function renderClan(clan, currentClan, myRequest) {
        const card = document.createElement("article");
        card.className = "account-card";
        card.append(createClanElement("h3", clan.name));
        card.append(createClanElement(
            "p",
            `${clan.memberCount} ${clan.memberCount === 1 ? "członek" : "członków"}`
        ));

        const members = document.createElement("ul");
        members.className = "account-clan-members";
        clan.members.forEach(member => {
            members.append(createClanElement(
                "li",
                `${member.username}${member.isOwner ? " · twórca" : ""}`
            ));
        });
        card.append(members);

        if (clan.isOwner) {
            renderJoinRequests(clan, card);
            card.append(createClanAction("Rozwiąż klan", () => {
                if (window.confirm(`Czy na pewno rozwiązać klan „${clan.name}”?`)) {
                    runClanAction(
                        `/api/clans/${encodeURIComponent(clan.id)}/disband`,
                        { method: "POST" }
                    );
                }
            }));
        } else if (clan.isMember) {
            card.append(createClanAction(
                "Opuść klan",
                () => runClanAction(
                    `/api/clans/${encodeURIComponent(clan.id)}/leave`,
                    { method: "POST" }
                )
            ));
        } else if (myRequest?.status === "pending" && myRequest.clanId === clan.id) {
            card.append(createClanElement(
                "p",
                "Twoja prośba oczekuje na decyzję twórcy klanu.",
                "account-message"
            ));
            card.append(createClanAction(
                "Anuluj prośbę",
                () => runClanAction(
                    `/api/clan-requests/${encodeURIComponent(myRequest.id)}/cancel`,
                    { method: "POST" }
                )
            ));
        } else if (!currentClan && myRequest?.status !== "pending") {
            card.append(createClanAction(
                "Poproś o dołączenie",
                () => runClanAction(
                    `/api/clans/${encodeURIComponent(clan.id)}/join`,
                    { method: "POST" }
                )
            ));
        }

        return card;
    }

    async function loadClans() {
        clanStatus.textContent = "Ładowanie klanów…";
        clanList.replaceChildren();

        try {
            const data = await requestClanApi("/api/clans");
            const currentClan = data.clans.find(clan => clan.isMember);
            const myRequest = data.myRequest;
            const requestPending = myRequest?.status === "pending";
            clanCreateForm.hidden = Boolean(currentClan || requestPending);
            renderClanCompareOptions(data.clans);

            if (currentClan) {
                clanStatus.textContent = `Należysz do klanu ${currentClan.name}.`;
            } else if (requestPending) {
                clanStatus.textContent =
                    `Twoja prośba o dołączenie do klanu ${myRequest.clanName} oczekuje na decyzję.`;
            } else if (myRequest?.status === "rejected") {
                clanStatus.textContent =
                    `Twórca klanu ${myRequest.clanName} odrzucił Twoją poprzednią prośbę.`;
            } else {
                clanStatus.textContent = "Utwórz klan lub poproś o dołączenie do istniejącego.";
            }

            if (data.clans.length === 0) {
                clanList.append(createClanElement(
                    "p",
                    "Nie ma jeszcze żadnych klanów.",
                    "account-empty"
                ));
                return;
            }

            data.clans.forEach(clan => {
                clanList.append(renderClan(clan, currentClan, myRequest));
            });
        } catch (error) {
            clanCreateForm.hidden = true;

            if (error.status === 401) {
                clanStatus.textContent =
                    "Zaloguj się przez Discord, aby przeglądać i tworzyć klany.";
                const loginLink = createClanElement("a", "Zaloguj przez Discord");
                loginLink.className = "site-auth-button";
                loginLink.href = "/auth/discord";
                clanStatus.append(" ", loginLink);
                const comparisonMessage = createClanElement(
                    "p",
                    "Zaloguj się przez Discord, aby porównywać klany.",
                    "account-message"
                );
                const comparisonLoginLink = createClanElement("a", "Zaloguj przez Discord");
                comparisonLoginLink.className = "site-auth-button";
                comparisonLoginLink.href = "/auth/discord";
                comparisonMessage.append(" ", comparisonLoginLink);
                clanCompareResults.replaceChildren(comparisonMessage);
            } else {
                clanStatus.textContent = error.message;
                clanCompareResults.replaceChildren(createClanElement(
                    "p",
                    `Nie udało się wczytać klanów: ${error.message}`,
                    "account-message"
                ));
            }

            console.error("Could not load clans.", error);
        }
    }

    [clanCompareLeft, clanCompareRight, clanCompareList].forEach(select => {
        select.addEventListener("change", () => {
            renderClanComparison(comparisonClans);
        });
    });

    clanCreateForm.addEventListener("submit", async event => {
        event.preventDefault();
        const submitButton = clanCreateForm.querySelector("button[type='submit']");
        submitButton.disabled = true;

        await runClanAction("/api/clans", {
            method: "POST",
            body: JSON.stringify({
                name: new FormData(clanCreateForm).get("name")
            })
        });

        submitButton.disabled = false;
        if (!clanCreateForm.hidden) {
            clanCreateForm.reset();
        }
    });

    loadClans();
}
