const levelSubmissionPanel = document.querySelector("#level-submission-panel");

if (levelSubmissionPanel) {
    const levelSubmissionStatus = levelSubmissionPanel.querySelector(
        "#level-submission-status"
    );
    const levelSubmissionForm = levelSubmissionPanel.querySelector(
        "#level-submission-form"
    );

    async function submitJson(url, body) {
        const response = await fetch(url, {
            method: "POST",
            cache: "no-store",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body)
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

    async function loadLevelSubmissionForm() {
        try {
            const response = await fetch("/api/me", { cache: "no-store" });

            if (!response.ok) {
                throw new Error(`Nie udało się sprawdzić logowania (${response.status}).`);
            }

            const data = await response.json();

            if (!data.authenticated) {
                levelSubmissionStatus.textContent =
                    "Zaloguj się przez Discord, aby zaproponować level.";
                const loginLink = document.createElement("a");
                loginLink.className = "site-auth-button";
                loginLink.href = "/auth/discord";
                loginLink.textContent = "Zaloguj przez Discord";
                levelSubmissionStatus.append(" ", loginLink);
                return;
            }

            levelSubmissionStatus.textContent =
                `Propozycja zostanie wysłana przez Discord jako ${data.user.username}.`;
            levelSubmissionForm.hidden = false;
        } catch (error) {
            levelSubmissionStatus.textContent = error.message;
            console.error("Could not initialize the level submission form.", error);
        }
    }

    levelSubmissionForm.addEventListener("submit", async event => {
        event.preventDefault();
        const submitButton = levelSubmissionForm.querySelector("button[type='submit']");
        const formData = new FormData(levelSubmissionForm);
        submitButton.disabled = true;
        levelSubmissionStatus.textContent = "Wysyłanie propozycji…";

        try {
            await submitJson("/api/level-submissions", {
                list: formData.get("list"),
                levelId: formData.get("levelId"),
                levelName: formData.get("levelName"),
                videoUrl: formData.get("videoUrl"),
                notes: formData.get("notes")
            });
            levelSubmissionForm.reset();
            levelSubmissionStatus.textContent =
                "Propozycję wysłano do administracji Discorda. Level zostanie sprawdzony przed dodaniem.";
        } catch (error) {
            levelSubmissionStatus.textContent = error.message;
            console.error("Could not submit a level.", error);
        } finally {
            submitButton.disabled = false;
        }
    });

    loadLevelSubmissionForm();
}
