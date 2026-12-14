const LIST_LABELS = {
    zll: "Zwariowany Level List",
    zcl: "Zwariowany Challenge List"
};

const accountStatus = document.querySelector("#account-status");
const accountLinks = document.querySelector("#account-links .account-list");
const accountClaims = document.querySelector("#account-claims .account-list");
const accountSuggestions = document.querySelector("#account-suggestions .account-list");
const playerClaimForm = document.querySelector("#player-claim-form");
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

playerClaimForm.addEventListener("submit", event => {
    event.preventDefault();

    const formData = new FormData(playerClaimForm);
    const button = playerClaimForm.querySelector("button[type='submit']");

    submitClaim(
        String(formData.get("list")),
        String(formData.get("playerName")).trim(),
        button
    );
});

async function reviewClaim(claimId, decision, button) {
    button.disabled = true;
    const originalText = button.textContent;
    const card = button.closest(".account-card");
    const existingError = card?.querySelector(".claim-review-error");
    existingError?.remove();
    button.textContent = "Przetwarzanie...";
    button.setAttribute("aria-busy", "true");

    try {
        await requestJson(
            `/api/owner/claims/${encodeURIComponent(claimId)}/${decision}`,
            { method: "POST" }
        );
        accountStatus.textContent =
            decision === "approve" ? "Profil został przypisany." : "Zgłoszenie odrzucono.";
        await loadAccount();
    } catch (error) {
        const polishErrors = {
            "This player profile is already linked to another Discord account.":
                "Ten profil gracza jest już przypisany do innego konta Discord.",
            "This Discord account is already linked to another player profile on this list.":
                "To konto Discord jest już przypisane do innego profilu na tej liście.",
            "Could not link that player. The player name or Discord account may already be linked.":
                "Nie udało się powiązać profilu. Nick lub konto Discord może być już przypisane.",
            "Player claim has already been reviewed.":
                "To zgłoszenie zostało już wcześniej sprawdzone."
        };
        const message = polishErrors[error.message] ?? error.message;

        accountStatus.textContent = message;
        if (card) {
            card.append(createTextElement(
                "p",
                message,
                "account-message claim-review-error"
            ));
        }
        button.disabled = false;
        button.textContent = originalText;
        button.removeAttribute("aria-busy");
        console.error("Could not review the player claim.", error);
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
