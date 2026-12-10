const discordUsersStatus = document.querySelector("#discord-users-status");
const discordUsersList = document.querySelector("#discord-users-list");
const discordListNames = {
    zll: "Zwariowany Level List",
    zcl: "Zwariowany Challenge List"
};

async function loadDiscordUsers() {
    try {
        const response = await fetch("/api/users", { cache: "no-store" });
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || `Nie udało się wczytać użytkowników (${response.status}).`);
        }

        if (!Array.isArray(data.users)) {
            throw new Error("Serwer zwrócił nieprawidłową listę użytkowników.");
        }

        discordUsersList.replaceChildren();

        if (data.users.length === 0) {
            discordUsersStatus.textContent = "Nie ma jeszcze zweryfikowanych użytkowników.";
            return;
        }

        data.users.forEach(user => {
            if (
                typeof user.id !== "string" ||
                !/^\d{17,20}$/.test(user.id) ||
                !Array.isArray(user.profiles)
            ) {
                throw new Error("Serwer zwrócił nieprawidłowy profil użytkownika.");
            }

            const card = document.createElement("article");
            card.className = "account-card discord-user-card";
            const heading = document.createElement("div");
            heading.className = "discord-user-heading";
            const profileLink = document.createElement("a");
            profileLink.className = "discord-user-name";
            profileLink.href = `./user.html?id=${encodeURIComponent(user.id)}`;
            profileLink.textContent = user.username || "Nazwa Discord niedostępna";
            const verified = document.createElement("span");
            verified.className = "discord-verified-badge";
            verified.textContent = "Zweryfikowany przez Discorda";
            heading.append(profileLink, verified);
            card.append(heading);

            const profiles = document.createElement("ul");
            profiles.className = "discord-user-profiles";

            user.profiles.forEach(profile => {
                const listName = discordListNames[profile.list];

                if (!listName || typeof profile.playerName !== "string") {
                    throw new Error("Serwer zwrócił nieprawidłowe powiązanie profilu.");
                }

                const item = document.createElement("li");
                const list = document.createElement("span");
                list.textContent = listName;
                const player = document.createElement("strong");
                player.textContent = profile.playerName;
                item.append(list, player);
                profiles.append(item);
            });

            card.append(profiles);
            discordUsersList.append(card);
        });

        discordUsersStatus.textContent =
            `Znaleziono ${data.users.length} zweryfikowanych użytkowników.`;
    } catch (error) {
        discordUsersStatus.textContent = error.message;
        console.error("Could not load the Discord user directory.", error);
    }
}

loadDiscordUsers();
