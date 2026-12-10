const discordUserStatus = document.querySelector("#discord-user-status");
const discordUserName = document.querySelector("#discord-user-name");
const discordUserVerified = document.querySelector("#discord-user-verified");
const discordUserExternalLink = document.querySelector("#discord-user-external-link");
const discordUserProfile = document.querySelector("#discord-user-profile");
const discordUserNoProfiles = document.querySelector("#discord-user-no-profiles");
const discordUserProfilesList = document.querySelector("#discord-user-profiles-list");
const profileLists = {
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

async function readJsonResponse(response) {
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

function renderLinkedProfiles(profiles) {
    discordUserProfilesList.replaceChildren();

    profiles.forEach(profile => {
        const listName = profileLists[profile.list];

        if (!listName || typeof profile.playerName !== "string") {
            throw new Error("Serwer zwrócił nieprawidłowe powiązanie profilu.");
        }

        const item = document.createElement("li");
        const list = createUserProfileElement("span", listName);
        const playerLink = document.createElement("a");
        playerLink.href = getLinkedPlayerUrl(profile);
        playerLink.textContent = profile.playerName;
        item.append(list, playerLink);
        discordUserProfilesList.append(item);
    });

    discordUserNoProfiles.hidden = profiles.length > 0;
}

async function loadDiscordUserProfile() {
    const userId = new URLSearchParams(window.location.search).get("id");

    if (!/^\d{17,20}$/.test(userId ?? "")) {
        discordUserStatus.textContent = "Nieprawidłowy identyfikator użytkownika Discord.";
        return;
    }

    try {
        const profileResponse = await fetch(
            `/api/users/${encodeURIComponent(userId)}`,
            { cache: "no-store" }
        );
        const profileData = await readJsonResponse(profileResponse);
        const user = profileData.user;

        if (
            typeof user?.id !== "string" ||
            typeof user.username !== "string" ||
            !Array.isArray(user.profiles)
        ) {
            throw new Error("Serwer zwrócił nieprawidłowy profil użytkownika.");
        }

        discordUserName.textContent = user.username;
        discordUserVerified.hidden = user.profiles.length === 0;
        discordUserExternalLink.href =
            `https://discord.com/users/${encodeURIComponent(user.id)}`;
        discordUserExternalLink.hidden = false;
        renderLinkedProfiles(user.profiles);
        discordUserProfile.hidden = false;
        document.title = `${user.username} — użytkownik Zwariowanej Listy`;
        discordUserStatus.textContent = "";
    } catch (error) {
        discordUserStatus.textContent = error.message;
        console.error("Could not load a Discord user profile.", error);
    }
}

loadDiscordUserProfile();
