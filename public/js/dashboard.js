document.addEventListener("DOMContentLoaded", function () {
    // Dashboard controls and state
    const welcomeMessage = document.getElementById("welcomeMessage");
    const dashboardMessage = document.getElementById("dashboardMessage");
    const profileForm = document.getElementById("profileForm");
    const displayNameInput = document.getElementById("displayName");
    const bioInput = document.getElementById("bio");
    const themeSelect = document.getElementById("themeSelect");
    const linkForm = document.getElementById("linkForm");
    const linkTitleInput = document.getElementById("linkTitle");
    const linkUrlInput = document.getElementById("linkUrl");
    const linksContainer = document.getElementById("linksContainer");
    const saveLinkButton = document.getElementById("saveLinkButton");
    const cancelEditButton = document.getElementById("cancelEditButton");
    const linkFormHeading = document.getElementById("linkFormHeading");
    const logoutButton = document.getElementById("logoutButton");
    const previewAvatar = document.getElementById("previewAvatar");
    const previewName = document.getElementById("previewName");
    const previewBio = document.getElementById("previewBio");
    const previewLinks = document.getElementById("previewLinks");
    const livePreviewCard = document.getElementById("livePreviewCard");
    const publicPageLink = document.getElementById("publicPageLink");
    const copyPageLink = document.getElementById("copyPageLink");
    const appearance = window.CouplingAppearance;
    const allowedThemes = appearance.themes;
    const shapeInput = document.getElementById("avatarShape");
    const decalInput = document.getElementById("pageDecal");
    const decalSymbolInput = document.getElementById("decalSymbol");
    const decalSymbolGroup = document.getElementById("decalSymbolGroup");
    const linkIconChoice = document.getElementById("linkIconChoice");
    const linkEmojiInput = document.getElementById("linkEmoji");
    const linkEmojiGroup = document.getElementById("linkEmojiGroup");
    const previewSurface = livePreviewCard.closest(".preview-wrapper");
    const media = { avatarUrl: null, bannerUrl: null, backgroundUrl: null };
    let pageReady = false;
    const mediaControls = {
        avatar: ["avatarInput", "uploadAvatarButton", "removeAvatarButton", "avatarMessage"],
        banner: ["bannerFile", "bannerUpload", "bannerRemove", "bannerStatus"],
        background: ["backgroundFile", "backgroundUpload", "backgroundRemove", "backgroundStatus"]
    };
    for (const [kind, ids] of Object.entries(mediaControls)) {
        const [input, upload, remove, message] = ids.map(id => document.getElementById(id));
        mediaControls[kind] = { input, upload, remove, message, busy: false };
    }
    const customColors = document.getElementById("customColors");
    const colorInputs = {
        background: document.getElementById("colorBackground"),
        text: document.getElementById("colorText"),
        linkBackground: document.getElementById("colorLinkBackground"),
        linkText: document.getElementById("colorLinkText")
    };
    const resetColorsButton = document.getElementById("resetColorsButton");

    let currentUsername = "";
    let currentLinks = [];
    let editingLinkId = null;

    // Shared API and validation helpers
    async function apiRequest(url, method = "GET", data = null) {
        const options = { method, headers: {} };
        if (data instanceof Blob) {
            options.headers["Content-Type"] = data.type;
            options.body = data;
        } else if (data !== null) {
            options.headers["Content-Type"] = "application/json";
            options.body = JSON.stringify(data);
        }

        const response = await fetch(url, options);
        if (response.status === 401) {
            window.location.replace("/login.html");
            throw new Error("Please log in again.");
        }

        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "Request failed.");
        return result;
    }

    let messageTimer;

    function showMessage(message, success = false) {
        clearTimeout(messageTimer);

        dashboardMessage.textContent = message;
        dashboardMessage.classList.toggle("success", success);

        if (success) {
            messageTimer = setTimeout(() => {
                dashboardMessage.textContent = "";
            }, 3000);
        }
    }

    function linkEndpoint(id) {
        return "/api/links/" + encodeURIComponent(id);
    }

    // Load profile and render saved links in both views.
    async function loadDashboard() {
        try {
            const user = await apiRequest("/api/me");
            currentUsername = user.username;
            copyPageLink.disabled = false;
            publicPageLink.href = "/u/" + encodeURIComponent(user.username);
            publicPageLink.hidden = false;
            welcomeMessage.textContent = "Welcome back, " + user.username + "!";

            const page = await apiRequest("/api/page");
            displayNameInput.value = page.displayName;
            bioInput.value = page.bio;
            themeSelect.value = allowedThemes.includes(page.theme) ? page.theme : "lavender";
            setColors(page.colors);
            loadCustomization(page);
            displayLinks(page.links);
        } catch (error) {
            showMessage(error.message);
        }
    }

    function displayLinks(links) {
        currentLinks = links;
        renderLinks();
        updatePreview();
    }

    async function refreshLinks() {
        const page = await apiRequest("/api/page");
        displayLinks(page.links);
    }

    function updatePreview() {
        const name = displayNameInput.value.trim();
        const bio = bioInput.value.trim();
        customColors.hidden = themeSelect.value !== "custom";
        appearance.applyTheme(livePreviewCard, themeSelect.value, readColors());
        previewName.textContent = name || currentUsername || "Your Name";
        previewBio.textContent = bio || "Your biography";
        appearance.renderAvatar(previewAvatar, previewName.textContent, media.avatarUrl);
        appearance.updatePageBackground(livePreviewCard, previewSurface);
        decalSymbolGroup.hidden = decalInput.value !== "custom";
        appearance.applyCustomization(livePreviewCard, previewAvatar, readCustomization(), media);
        appearance.renderLinks(previewLinks, currentLinks);
    }
    // Colour pickers and picture controls share the existing live preview.
    function readColors() {
        return Object.fromEntries(Object.entries(colorInputs).map(([key, input]) => [key, input.value]));
    }

    function setColors(colors) {
        const palette = appearance.getColors(colors);
        for (const [key, input] of Object.entries(colorInputs)) input.value = palette[key];
    }

    function readCustomization() {
        return { avatarShape: shapeInput.value, decal: decalInput.value,
            decalSymbol: decalInput.value === "custom" ? decalSymbolInput.value.trim() : "✨" };
    }
    function loadCustomization(page) {
        const settings = page.customization || {};
        shapeInput.value = appearance.shapes.includes(settings.avatarShape) ? settings.avatarShape : "circle";
        decalInput.value = appearance.decals.includes(settings.decal) ? settings.decal : "none";
        decalSymbolInput.value = settings.decalSymbol || "✨";
        for (const kind of Object.keys(mediaControls)) media[kind + "Url"] = page[kind + "Url"] || null;
        pageReady = true;
        updateMediaControls();
    }
    function readLinkIcon() {
        return linkIconChoice.value === "emoji" ? linkEmojiInput.value.trim() : linkIconChoice.value;
    }
    function setLinkIcon(value = "") {
        const brand = Object.hasOwn(appearance.brands, value);
        linkIconChoice.value = brand ? value : value ? "emoji" : "";
        linkEmojiInput.value = brand ? "" : value;
        linkEmojiGroup.hidden = linkIconChoice.value !== "emoji";
    }
    function updateMediaControls() {
        for (const [kind, control] of Object.entries(mediaControls)) {
            const disabled = !pageReady || control.busy;
            control.input.disabled = disabled;
            control.upload.disabled = disabled || !control.input.files.length;
            control.remove.disabled = disabled || !media[kind + "Url"];
        }
    }
    async function changeMedia(kind, remove = false) {
        const control = mediaControls[kind];
        if (!pageReady || control.busy) return;
        const file = control.input.files[0];
        const limit = kind === "avatar" ? 5 : 8;
        const types = ["image/jpeg", "image/png", "image/webp"];
        if (kind === "background") types.push("image/gif");
        function message(text, success = false) {
            control.message.textContent = text;
            control.message.classList.toggle("success", success);
        }
        if (remove && !media[kind + "Url"]) return;
        if (!remove && (!file || !types.includes(file.type) || file.size > limit * 1024 * 1024)) {
            message(`Choose a supported image up to ${limit} MB.`);
            return;
        }
        control.busy = true;
        updateMediaControls();
        message(remove ? "Removing…" : "Uploading…");
        try {
            const endpoint = kind === "avatar" ? "/api/page/avatar" : "/api/page/media/" + kind;
            const result = await apiRequest(endpoint, remove ? "DELETE" : "PUT", remove ? null : file);
            media[kind + "Url"] = remove ? null : result[kind + "Url"] + "?v=" + Date.now();
            control.input.value = "";
            updatePreview();
            message(result.message, true);
        } catch (error) {
            message(error.message);
        } finally {
            control.busy = false;
            updateMediaControls();
        }
    }

    // Common button setup; preserve all existing classes and handlers.
    function createActionButton(text, classes, onClick) {
        const button = document.createElement("button");
        button.type = "button";
        button.className = "btn btn-small" + (classes ? " " + classes : "");
        button.textContent = text;
        button.addEventListener("click", onClick);
        return button;
    }

    function renderLinks() {
        linksContainer.replaceChildren();
        if (currentLinks.length === 0) {
            const emptyMessage = document.createElement("p");
            emptyMessage.textContent = "You haven't added any links yet.";
            linksContainer.appendChild(emptyMessage);
            return;
        }

        currentLinks.forEach(function (link, index) {
            const item = document.createElement("div");
            item.className = "link-item";
            const information = document.createElement("div");
            information.className = "link-information";
            const title = document.createElement("strong");
            appearance.renderLinkLabel(title, link);
            const urlText = document.createElement("p");
            urlText.textContent = link.url;
            information.append(title, urlText);

            const actions = document.createElement("div");
            actions.className = "link-actions";

            const upButton = createActionButton("↑", "btn-secondary arrow-btn",
                () => moveLink(link.id, "up"));
            upButton.disabled = index === 0;
            upButton.setAttribute("aria-label", "Move link up");

            const downButton = createActionButton("↓", "btn-secondary arrow-btn",
                () => moveLink(link.id, "down"));
            downButton.disabled = index === currentLinks.length - 1;
            downButton.setAttribute("aria-label", "Move link down");

            const isVisible = link.visible !== false;
            const visibilityButton = createActionButton(
                isVisible ? "Visible" : "Hidden",
                isVisible ? "btn-visible" : "btn-hidden",
                () => changeVisibility(link.id, !isVisible)
            );
            visibilityButton.setAttribute("aria-label", (isVisible ? "Hide " : "Show ") + link.title);
            visibilityButton.setAttribute("aria-pressed", String(isVisible));

            const editButton = createActionButton("Edit", "", () => startEditing(link));
            const deleteButton = createActionButton("Delete", "btn-danger", () => deleteLink(link.id));
            actions.append(upButton, downButton, visibilityButton, editButton, deleteButton);
            item.append(information, actions);
            linksContainer.appendChild(item);
        });
    }

    // Link editor and mutations
    function startEditing(link) {
        editingLinkId = link.id;
        linkTitleInput.value = link.title;
        linkUrlInput.value = link.url;
        setLinkIcon(link.icon || "");
        linkFormHeading.textContent = "Edit Link";
        saveLinkButton.textContent = "Save Changes";
        cancelEditButton.hidden = false;
        linkTitleInput.focus();
    }

    function resetLinkForm() {
        editingLinkId = null;
        linkForm.reset();
        setLinkIcon();
        linkFormHeading.textContent = "Add a Link";
        saveLinkButton.textContent = "Add Link";
        cancelEditButton.hidden = true;
    }

    async function deleteLink(linkId) {
        if (!window.confirm("Are you sure you want to delete this link?")) return;
        try {
            await apiRequest(linkEndpoint(linkId), "DELETE");
            if (editingLinkId === linkId) resetLinkForm();
            await refreshLinks();
            showMessage("Link deleted successfully.", true);
        } catch (error) {
            showMessage(error.message);
        }
    }

    async function moveLink(linkId, direction) {
        try {
            await apiRequest(linkEndpoint(linkId) + "/move", "PATCH", { direction });
            await refreshLinks();
            showMessage("Link reordered successfully.", true);
        } catch (error) {
            showMessage(error.message);
        }
    }

    async function changeVisibility(linkId, visible) {
        try {
            await apiRequest(linkEndpoint(linkId) + "/visibility", "PATCH", { visible });
            await refreshLinks();
            showMessage("Link visibility updated.", true);
        } catch (error) {
            showMessage(error.message);
            await refreshLinks().catch(() => {});
        }
    }

    // Register event listeners together after the helper functions.
    displayNameInput.addEventListener("input", updatePreview);
    bioInput.addEventListener("input", updatePreview);
    themeSelect.addEventListener("change", updatePreview);
    cancelEditButton.addEventListener("click", resetLinkForm);
    Object.values(colorInputs).forEach(input => input.addEventListener("input", updatePreview));
    resetColorsButton.addEventListener("click", () => {
        setColors();
        updatePreview();
    });
    [shapeInput, decalInput, decalSymbolInput].forEach(input => input.addEventListener("input", updatePreview));
    linkIconChoice.addEventListener("change", () => {
        linkEmojiGroup.hidden = linkIconChoice.value !== "emoji";
    });
    for (const [kind, control] of Object.entries(mediaControls)) {
        control.input.addEventListener("change", updateMediaControls);
        control.upload.addEventListener("click", () => changeMedia(kind));
        control.remove.addEventListener("click", () => changeMedia(kind, true));
    }

    profileForm.addEventListener("submit", async function (event) {
        event.preventDefault();
        if (!pageReady) {
            showMessage("Wait for your profile to load.");
            return;
        }
        if (decalInput.value === "custom" && !appearance.symbol(decalSymbolInput.value.trim())) {
            showMessage("Enter a valid custom decal emoji.");
            return;
        }
        const displayName = displayNameInput.value.trim();
        const bio = bioInput.value.trim();
        if (displayName.length < 1 || displayName.length > 50 || bio.length > 300) {
            showMessage("Check your name and biography lengths.");
            return;
        }

        try {
            await apiRequest("/api/page", "PUT", {
                displayName, bio, theme: themeSelect.value, colors: readColors(), customization: readCustomization()
            });
            showMessage("Profile saved successfully.", true);
        } catch (error) {
            showMessage(error.message);
        }
    });

    linkForm.addEventListener("submit", async function (event) {
        event.preventDefault();
        const title = linkTitleInput.value.trim();
        const url = linkUrlInput.value.trim();
        if (title.length < 1 || title.length > 60) {
            showMessage("Link title must be 1-60 characters.");
            return;
        }
        if (!appearance.parseHttpUrl(url)) {
            showMessage("Enter a valid HTTP or HTTPS URL.");
            return;
        }

        const isEditing = editingLinkId !== null;
        const endpoint = isEditing ? linkEndpoint(editingLinkId) : "/api/links";
        const method = isEditing ? "PUT" : "POST";

        try {
            const icon = readLinkIcon();
            if (linkIconChoice.value === "emoji" && !appearance.symbol(icon)) {
                throw new Error("Enter a valid emoji for the link.");
            }
            await apiRequest(endpoint, method, { title, url, icon });
            resetLinkForm();
            await refreshLinks();
            showMessage(isEditing ? "Link updated successfully." : "Link added successfully.", true);
        } catch (error) {
            showMessage(error.message);
        }
    });

    copyPageLink.addEventListener("click", async function () {
        const pageUrl = new URL(publicPageLink.getAttribute("href"), window.location.origin).href;
        try {
            await navigator.clipboard.writeText(pageUrl);
            showMessage("Public page URL copied!", true);
        } catch {
            showMessage("Unable to copy automatically. Please copy the URL from your browser.");
        }
    });

    logoutButton.addEventListener("click", async function () {
        logoutButton.disabled = true;
        try {
            await apiRequest("/api/logout", "POST");
            window.location.replace("/login.html");
        } catch (error) {
            showMessage(error.message);
            logoutButton.disabled = false;
        }
    });

    loadDashboard();
});
