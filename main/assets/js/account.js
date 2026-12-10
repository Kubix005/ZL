const LIST_LABELS = {
    zll: "Zwariowany Level List",
    zcl: "Zwariowany Challenge List"
};

const accountStatus = document.querySelector("#account-status");
const accountLinks = document.querySelector("#account-links .account-list");
const accountProgress = document.querySelector("#account-progress .account-list");
const accountClans = document.querySelector("#account-clans-list");
const clanStatus = document.querySelector("#clan-status");
const clanCreateForm = document.querySelector("#clan-create-form");
const accountClaims = document.querySelector("#account-claims .account-list");
const accountSuggestions = document.querySelector("#account-suggestions .account-list");
const ownerClaimsPanel = document.querySelector("#owner-claims");
const ownerClaims = document.querySelector("#owner-claims .account-list");

function createTextElement(tagName, text, className = "") {
    const element = document.createElement(tagName);
    element.textContent = text;

    if (className) {
        element.className = className;
    }

    return element;
}

async function requestJson(url, options = {}) {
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
        throw new Error(`Serwer zwrócił nieprawidłową odpowiedź (${response.status}).`);
    }

    if (!response.ok) {
        throw new Error(data.error || `Żądanie nie powiodło się (${response.status}).`);
    }

    return data;
}

function renderLinks(links) {
    accountLinks.replaceChildren();

    if (links.length === 0) {
        accountLinks.append(createTextElement(
            "p",
            "Nie masz jeszcze połączonego profilu gracza.",
            "account-empty"
        ));
        return;
    }

    links.forEach(link => {
        const card = document.createElement("article");
        card.className = "account-card";
        card.append(createTextElement(
            "h3",
            `${LIST_LABELS[link.list] ?? link.list}: ${link.playerName}`
        ));

        if (!link.recordAvailable) {
            card.append(createTextElement(
                "p",
                "Nie znaleziono już tego profilu w pliku graczy."
            ));
        } else {
            const details = document.createElement("details");
            details.className = "account-completions";
            details.append(createTextElement(
                "summary",
                `Przypisane ukończenia: ${link.completions.length}`
            ));

            const list = document.createElement("ul");

            link.completions.forEach(completion => {
                list.append(createTextElement("li", completion));
            });

            details.append(list);
            card.append(details);
        }

        accountLinks.append(card);
    });
}

async function renderProgress(links) {
    accountProgress.replaceChildren();
    const zllLinks = links.filter(link => link.list === "zll");

    if (zllLinks.length === 0) {
        accountProgress.append(createTextElement(
            "p",
            "Połącz profil ZLL, aby zobaczyć przypisany do niego progres.",
            "account-empty"
        ));
        return;
    }

    try {
        const [progressResponse, levelsResponse] = await Promise.all([
            fetch("./progress.json", { cache: "no-cache" }),
            fetch("./lists/zll/levels.json", { cache: "no-cache" })
        ]);

        if (!progressResponse.ok || !levelsResponse.ok) {
            throw new Error("Nie udało się pobrać danych progresu.");
        }

        const [progressEntries, allLevels] = await Promise.all([
            progressResponse.json(),
            levelsResponse.json()
        ]);

        if (!Array.isArray(progressEntries) || !Array.isArray(allLevels)) {
            throw new Error("Dane progresu lub leveli mają nieprawidłowy format.");
        }

        const levels = allLevels
            .filter(level => !isLegacyLevel(level))
            .slice(0, 100);
        const levelsById = new Map(
            levels.map((level, index) => [
                String(level.id),
                { level, rank: index + 1 }
            ])
        );
        const linkedPlayers = new Map(
            zllLinks.map(link => [
                link.playerName.trim().toLowerCase(),
                link
            ])
        );
        const completedByPlayer = new Map(
            zllLinks.map(link => [
                link.playerName.trim().toLowerCase(),
                new Set(link.completions.map(name => name.trim().toLowerCase()))
            ])
        );
        const progressByPlayer = new Map();

        progressEntries.forEach(entry => {
            const playerKey = String(entry?.player ?? "").trim().toLowerCase();
            const playerLink = linkedPlayers.get(playerKey);
            const levelEntry = levelsById.get(String(entry?.["level-id"] ?? ""));
            const progressValue = parseProgressValue(entry?.procent);

            if (!playerLink || !levelEntry || !progressValue) {
                return;
            }

            const completedNames = completedByPlayer.get(playerKey);
            if (
                completedNames.has(String(levelEntry.level.id).toLowerCase()) ||
                completedNames.has(String(levelEntry.level.name).trim().toLowerCase())
            ) {
                return;
            }

            const playerProgress = progressByPlayer.get(playerKey) ?? new Map();
            const levelId = String(levelEntry.level.id);
            const previousProgress = playerProgress.get(levelId);
            playerProgress.set(levelId, previousProgress
                ? combineProgressValues([previousProgress, progressValue])
                : progressValue);
            progressByPlayer.set(playerKey, playerProgress);
        });

        zllLinks.forEach(link => {
            const card = document.createElement("article");
            card.className = "account-card";
            card.append(createTextElement("h3", link.playerName));
            const playerProgress = progressByPlayer.get(
                link.playerName.trim().toLowerCase()
            );
            const entries = [...(playerProgress ?? new Map()).entries()]
                .map(([levelId, progressValue]) => ({
                    ...levelsById.get(levelId),
                    progressValue
                }))
                .sort((left, right) => left.rank - right.rank);

            if (entries.length === 0) {
                card.append(createTextElement(
                    "p",
                    "Brak zapisanych postępów dla tego profilu.",
                    "account-empty"
                ));
            }

            entries.forEach(entry => {
                const progressCard = document.createElement("div");
                progressCard.className = "account-progress-entry";
                const title = createTextElement(
                    "a",
                    `#${entry.rank} ${entry.level.name}`
                );
                title.href = `./level.html?${new URLSearchParams({
                    id: String(entry.level.id)
                })}`;
                progressCard.append(title);
                const track = document.createElement("div");
                track.className = "progress-card-track";
                track.setAttribute("role", "img");
                track.setAttribute(
                    "aria-label",
                    `Progres: ${entry.progressValue.label}`
                );

                entry.progressValue.segments.forEach(segment => {
                    const fill = document.createElement("span");
                    fill.className = `progress-card-fill${segment.reverseGradient
                        ? " progress-fill-reversed"
                        : ""}`;
                    fill.style.left = `${segment.start}%`;
                    fill.style.width = `${segment.end - segment.start}%`;
                    track.append(fill);
                });

                const value = createTextElement(
                    "strong",
                    entry.progressValue.label,
                    "account-progress-value"
                );
                progressCard.append(track, value);
                card.append(progressCard);
            });

            accountProgress.append(card);
        });
    } catch (error) {
        accountProgress.replaceChildren(createTextElement(
            "p",
            error.message,
            "account-message"
        ));
        console.error("Could not load player progress.", error);
    }
}

async function runClanAction(path, options = {}) {
    clanStatus.textContent = "";

    try {
        await requestJson(path, options);
        await renderClans();
    } catch (error) {
        clanStatus.textContent = error.message;
    }
}

async function renderClans() {
    accountClans.replaceChildren();
    clanStatus.textContent = "Ładowanie klanów…";

    try {
        const data = await requestJson("/api/clans");
        const currentClan = data.clans.find(clan => clan.isMember);
        clanCreateForm.hidden = Boolean(currentClan);
        clanStatus.textContent = currentClan
            ? `Należysz do klanu ${currentClan.name}.`
            : "Możesz utworzyć klan albo dołączyć do istniejącego.";

        if (data.clans.length === 0) {
            accountClans.append(createTextElement(
                "p",
                "Nie ma jeszcze żadnych klanów.",
                "account-empty"
            ));
            return;
        }

        data.clans.forEach(clan => {
            const card = document.createElement("article");
            card.className = "account-card";
            card.append(createTextElement("h3", clan.name));
            card.append(createTextElement(
                "p",
                `${clan.memberCount} ${clan.memberCount === 1 ? "członek" : "członków"}`
            ));

            const members = document.createElement("ul");
            members.className = "account-clan-members";
            clan.members.forEach(member => {
                members.append(createTextElement(
                    "li",
                    `${member.username}${member.isOwner ? " · właściciel" : ""}`
                ));
            });
            card.append(members);

            if (clan.isOwner) {
                const disbandButton = createTextElement("button", "Rozwiąż klan");
                disbandButton.type = "button";
                disbandButton.className = "site-auth-button account-action";
                disbandButton.addEventListener("click", () => {
                    if (window.confirm(`Czy na pewno rozwiązać klan „${clan.name}”?`)) {
                        runClanAction(
                            `/api/clans/${encodeURIComponent(clan.id)}/disband`,
                            { method: "POST" }
                        );
                    }
                });
                card.append(disbandButton);
            } else if (clan.isMember) {
                const leaveButton = createTextElement("button", "Opuść klan");
                leaveButton.type = "button";
                leaveButton.className = "site-auth-button account-action";
                leaveButton.addEventListener("click", () =>
                    runClanAction(
                        `/api/clans/${encodeURIComponent(clan.id)}/leave`,
                        { method: "POST" }
                    )
                );
                card.append(leaveButton);
            } else if (!currentClan) {
                const joinButton = createTextElement("button", "Dołącz do klanu");
                joinButton.type = "button";
                joinButton.className = "site-auth-button account-action";
                joinButton.addEventListener("click", () =>
                    runClanAction(
                        `/api/clans/${encodeURIComponent(clan.id)}/join`,
                        { method: "POST" }
                    )
                );
                card.append(joinButton);
            }

            accountClans.append(card);
        });
    } catch (error) {
        clanCreateForm.hidden = true;
        clanStatus.textContent = error.message;
        console.error("Could not load clans.", error);
    }
}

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
});

function renderClaims(claims) {
    accountClaims.replaceChildren();

    if (claims.length === 0) {
        accountClaims.append(createTextElement(
            "p",
            "Brak zgłoszeń.",
            "account-empty"
        ));
        return;
    }

    claims.forEach(claim => {
        const state = {
            pending: "Oczekuje na zatwierdzenie",
            approved: "Zatwierdzone",
            rejected: "Odrzucone"
        }[claim.status] ?? claim.status;
        const card = document.createElement("article");
        card.className = "account-card";
        card.append(createTextElement(
            "p",
            `${LIST_LABELS[claim.list_key] ?? claim.list_key}: ${claim.player_name}`
        ));
        card.append(createTextElement("p", state));

        if (claim.status === "pending" && claim.notification_status !== "sent") {
            card.append(createTextElement(
                "p",
                "Powiadomienie właściciela nie zostało wysłane. Kliknij ponownie przycisk przy nicku, aby ponowić próbę.",
                "account-message"
            ));
        }

        accountClaims.append(card);
    });
}

async function submitClaim(listKey, playerName, button) {
    const confirmed = window.confirm(
        `Czy to Twój profil "${playerName}" na liście ${LIST_LABELS[listKey]}? ` +
        "Zgłoszenie trafi do właściciela, który zweryfikuje powiązanie."
    );

    if (!confirmed) {
        return;
    }

    button.disabled = true;

    try {
        await requestJson("/api/player-claims", {
            method: "POST",
            body: JSON.stringify({ list: listKey, playerName })
        });
        accountStatus.textContent =
            "Zgłoszenie wysłane. Dotychczasowe wyniki zostaną przypisane po zatwierdzeniu.";
        await loadAccount();
    } catch (error) {
        accountStatus.textContent = error.message;
        button.disabled = false;
    }
}

function renderSuggestions(suggestions) {
    accountSuggestions.replaceChildren();

    let candidateCount = 0;

    Object.entries(suggestions).forEach(([listKey, candidates]) => {
        if (candidates.length === 0) {
            return;
        }

        const group = document.createElement("section");
        group.className = "account-list";
        group.append(createTextElement(
            "h3",
            LIST_LABELS[listKey] ?? listKey
        ));

        candidates.forEach(candidate => {
            candidateCount += 1;
            const card = document.createElement("article");
            card.className = "account-card";
            card.append(createTextElement(
                "p",
                `${candidate.playerName} — ${candidate.matchType === "exact" ? "dokładne dopasowanie" : "podobny nick"}`
            ));

            const button = createTextElement("button", "To mój profil");
            button.type = "button";
            button.className = "site-auth-button account-action";
            button.addEventListener("click", () =>
                submitClaim(listKey, candidate.playerName, button)
            );
            card.append(button);
            group.append(card);
        });

        accountSuggestions.append(group);
    });

    if (candidateCount === 0) {
        accountSuggestions.append(createTextElement(
            "p",
            "Nie znaleziono dokładnego ani podobnego nicku na listach.",
            "account-empty"
        ));
    }
}

async function reviewClaim(claimId, decision, button) {
    button.disabled = true;

    try {
        await requestJson(
            `/api/owner/claims/${encodeURIComponent(claimId)}/${decision}`,
            { method: "POST" }
        );
        accountStatus.textContent =
            decision === "approve" ? "Profil został przypisany." : "Zgłoszenie odrzucono.";
        await loadAccount();
    } catch (error) {
        accountStatus.textContent = error.message;
        button.disabled = false;
    }
}

async function renderOwnerClaims() {
    ownerClaimsPanel.hidden = false;
    ownerClaims.replaceChildren();
    const data = await requestJson("/api/owner/claims");

    if (data.claims.length === 0) {
        ownerClaims.append(createTextElement(
            "p",
            "Brak oczekujących zgłoszeń.",
            "account-empty"
        ));
        return;
    }

    data.claims.forEach(claim => {
        const card = document.createElement("article");
        card.className = "account-card";
        card.append(createTextElement(
            "h3",
            `${LIST_LABELS[claim.list_key] ?? claim.list_key}: ${claim.player_name}`
        ));
        card.append(createTextElement(
            "p",
            `Discord: ${claim.discord_username} (${claim.discord_id})`
        ));
        card.append(createTextElement(
            "p",
            claim.notification_status === "sent"
                ? "Powiadomienie Discord wysłane."
                : "Powiadomienie Discord nie zostało wysłane."
        ));

        ["approve", "reject"].forEach(decision => {
            const button = createTextElement(
                "button",
                decision === "approve" ? "Zatwierdź i przypisz wyniki" : "Odrzuć"
            );
            button.type = "button";
            button.className = "site-auth-button account-action";
            button.addEventListener("click", () =>
                reviewClaim(claim.id, decision, button)
            );
            card.append(button);
        });

        ownerClaims.append(card);
    });
}

async function loadAccount() {
    accountStatus.textContent = "Ładowanie konta…";

    try {
        const data = await requestJson("/api/account");

        renderLinks(data.links);
        renderClaims(data.claims);
        renderSuggestions(data.suggestions);
        accountStatus.textContent =
            `Zalogowano jako ${data.user.username}.`;
        await Promise.all([
            renderProgress(data.links),
            renderClans()
        ]);

        if (data.user.role === "owner") {
            await renderOwnerClaims();
        } else {
            ownerClaimsPanel.hidden = true;
        }
    } catch (error) {
        accountStatus.textContent = error.message;

        if (error.message === "Discord login is required.") {
            const loginLink = document.createElement("a");
            loginLink.className = "site-auth-button";
            loginLink.href = "/auth/discord";
            loginLink.textContent = "Zaloguj przez Discord";
            accountStatus.append(" ", loginLink);
        }

        console.error("Could not load account data.", error);
    }
}

loadAccount();
