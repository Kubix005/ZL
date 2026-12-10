const discordUserStatus = document.querySelector("#discord-user-status");
const discordUserProfile = document.querySelector("#discord-user-profile");
const discordProfileLists = {
    zll: "Zwariowany Level List",
    zcl: "Zwariowany Challenge List"
};

function createUserProfileElement(tagName, text, className = "") {
    const element = document.createElement(tagName);
    element.textContent = text;

    if (className) {
        element.className = className;
    }

    return element;
}

function getLinkedPlayerUrl(profile) {
    const params = new URLSearchParams({
        player: profile.playerName,
        list: profile.list
    });

    return `./player.html?${params.toString()}`;
}

async function loadDiscordUserProfile() {
    const userId = new URLSearchParams(window.location.search).get("id");

    if (!/^\d{17,20}$/.test(userId ?? "")) {
        discordUserStatus.textContent = "Nieprawidłowy identyfikator użytkownika Discord.";
        return;
    }

    try {
        const response = await fetch(
            `/api/users/${encodeURIComponent(userId)}`,
            { cache: "no-store" }
        );
        const data = await response.json();

        if (!response.ok) {
            throw new Error(data.error || `Nie udało się wczytać profilu (${response.status}).`);
        }

        if (
            typeof data.user?.id !== "string" ||
            typeof data.user.username !== "string" ||
            !Array.isArray(data.user.profiles)
        ) {
            throw new Error("Serwer zwrócił nieprawidłowy profil użytkownika.");
        }

        const user = data.user;
        const heading = createUserProfileElement(
            "h2",
            user.username,
            "discord-user-profile-name"
        );
        const verified = createUserProfileElement(
            "span",
            "Zweryfikowany przez Discorda",
            "discord-verified-badge"
        );
        const discordLink = document.createElement("a");
        discordLink.className = "site-auth-button discord-user-external-link";
        discordLink.href = `https://discord.com/users/${encodeURIComponent(user.id)}`;
        discordLink.target = "_blank";
        discordLink.rel = "noopener noreferrer";
        discordLink.textContent = "Otwórz profil Discord";
        const profilesHeading = createUserProfileElement("h3", "Powiązane profile gracza");
        const profiles = document.createElement("ul");
        profiles.className = "discord-user-profiles";

        user.profiles.forEach(profile => {
            const listName = discordProfileLists[profile.list];

            if (!listName || typeof profile.playerName !== "string") {
                throw new Error("Serwer zwrócił nieprawidłowe powiązanie profilu.");
            }

            const item = document.createElement("li");
            const list = createUserProfileElement("span", listName);
            const playerLink = document.createElement("a");
            playerLink.href = getLinkedPlayerUrl(profile);
            playerLink.textContent = profile.playerName;
            item.append(list, playerLink);
            profiles.append(item);
        });

        discordUserProfile.replaceChildren(
            heading,
            verified,
            discordLink,
            profilesHeading,
            profiles
        );
        discordUserProfile.hidden = false;
        discordUserStatus.textContent = "";
        document.title = `${user.username} — użytkownik Zwariowanej Listy`;
    } catch (error) {
        discordUserStatus.textContent = error.message;
        console.error("Could not load a Discord user profile.", error);
    }
}

loadDiscordUserProfile();
