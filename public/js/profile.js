
document.addEventListener("DOMContentLoaded", async function () {
    const nameElement = document.getElementById("publicName");
    const bioElement = document.getElementById("publicBio");
    const avatarElement = document.getElementById("publicAvatar");
    const linksContainer = document.getElementById("publicLinks");
    const messageElement = document.getElementById("publicMessage");
    const publicProfileCard = document.getElementById("publicProfileCard");

    const username = window.location.pathname.split("/")[2];


    try {
        const response = await fetch(
            "/api/public/" + encodeURIComponent(username)
        );

        if (!response.ok)
            throw new Error("Profile not found.");

        const profile = await response.json();

        // Apply preset or custom theme.
        CouplingAppearance.applyTheme(
            publicProfileCard,
            profile.theme,
            profile.colors
        );

        CouplingAppearance.updatePageBackground(publicProfileCard, document.body);

        nameElement.textContent = profile.displayName;
        bioElement.textContent = profile.bio;

        // Display profile picture or fallback initial.
        CouplingAppearance.renderAvatar(
            avatarElement,
            profile.displayName,
            profile.avatarUrl
        );

        CouplingAppearance.applyCustomization(publicProfileCard, avatarElement,
            profile.customization, profile);
        document.title = profile.displayName + " | Coupling";

        CouplingAppearance.renderLinks(linksContainer, profile.links);

    } catch {
        nameElement.textContent = "Profile unavailable";
        bioElement.textContent = "";
        avatarElement.textContent = "?";

        messageElement.textContent =
            "This profile does not exist or could not be loaded.";
    }
});
