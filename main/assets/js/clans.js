const clanPanel = document.querySelector("#clan-panel");

if (clanPanel) {
    const clanStatus = clanPanel.querySelector("#clan-status");
    const clanCreateForm = clanPanel.querySelector("#clan-create-form");
    const clanList = clanPanel.querySelector("#clan-list");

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
            } else {
                clanStatus.textContent = error.message;
            }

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
        if (!clanCreateForm.hidden) {
            clanCreateForm.reset();
        }
    });

    loadClans();
}
