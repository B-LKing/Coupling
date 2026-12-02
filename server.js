require("dotenv").config();

const express = require("express");
const session = require("express-session");
const bcrypt = require("bcryptjs");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const sharp = require("sharp");
const { rateLimit } = require("express-rate-limit");

// Configuration
const app = express();
const PORT = process.env.PORT || 3000;
const APP_ORIGIN = process.env.APP_ORIGIN;
const SESSION_SECRET = process.env.SESSION_SECRET;
const SESSION_COOKIE = "linkspace.sid";
const usersFile = path.join(__dirname, "data", "users.json");
const pagesFile = path.join(__dirname, "data", "pages.json");
const avatarsDir = path.join(__dirname, "data", "avatars");
const allowedThemes = ["lavender", "midnight", "forest", "custom"];
const defaultColors = { background: "#ffffff", text: "#1f2937", linkBackground: "#ede9fe", linkText: "#3730a3" };
const imageTypes = { "image/jpeg": "jpeg", "image/png": "png", "image/webp": "webp" };
const avatarLimit = 5 * 1024 * 1024;
const usernamePattern = /^[a-zA-Z0-9_]{3,20}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const writeMethods = ["POST", "PUT", "PATCH", "DELETE"];

if (!SESSION_SECRET) throw new Error("SESSION_SECRET is missing from .env");
if (!APP_ORIGIN) throw new Error("APP_ORIGIN is missing from .env");

// Initialize local storage if it does not already exist.
fs.mkdirSync(avatarsDir, { recursive: true });

for (const file of [usersFile, pagesFile]) {
    if (!fs.existsSync(file)) {
        fs.writeFileSync(file, "[]");
    }
}

// Middleware and authentication
app.use(express.json({ limit: "10kb" }));
app.use(session({
    name: SESSION_COOKIE,
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: process.env.NODE_ENV === "production",
        maxAge: 1000 * 60 * 60
    }
}));

function requireSameOrigin(req, res, next) {
    if (writeMethods.includes(req.method) && req.get("Origin") !== APP_ORIGIN) {
        return res.status(403).json({ error: "Request origin not permitted." });
    }
    next();
}

function requireAuth(req, res, next) {
    if (!req.session.userId) {
        return res.status(401).json({ error: "Unauthorized. Please log in." });
    }
    next();
}

app.use(requireSameOrigin);
app.use(express.static(path.join(__dirname, "public")));

const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    message: { error: "Too many authentication requests. Try again later." }
});

// Shared JSON persistence, with separate account/page wrappers.
function readJson(file) {
    return JSON.parse(fs.readFileSync(file, "utf8"));
}

function writeJson(file, data) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

function readUsers() {
    return readJson(usersFile);
}

function writeUsers(users) {
    writeJson(usersFile, users);
}

function readPages() {
    return readJson(pagesFile);
}

function writePages(pages) {
    writeJson(pagesFile, pages);
}

function findUserPage(pages, userId) {
    return pages.find(page => page.ownerId === userId);
}

function getOrCreatePage(pages, userId) {
    let page = findUserPage(pages, userId);
    if (!page) {
        page = {
            ownerId: userId,
            displayName: "",
            bio: "",
            theme: "lavender",
            colors: { ...defaultColors },
            links: []
        };
        pages.push(page);
        writePages(pages);
    }
    return page;
}

// Custom palettes contain only the four expected six-digit hex colours.
function isValidColors(colors) {
    return colors !== null && typeof colors === "object" && !Array.isArray(colors) &&
        Object.keys(defaultColors).every(key =>
            typeof colors[key] === "string" && /^#[0-9a-f]{6}$/i.test(colors[key]));
}

function getColors(colors) {
    return Object.fromEntries(Object.keys(defaultColors).map(key => [
        key, isValidColors(colors) ? colors[key] : defaultColors[key]
    ]));
}

// Page customization: validation and owner-scoped media storage.
const avatarShapes = ['circle', 'rounded', 'square', 'diamond', 'hexagon', 'heart'];
const pageDecals = ['none', 'dots', 'grid', 'stripes', 'stars', 'hearts', 'custom'];
const linkBrands = ['youtube', 'instagram', 'github', 'tiktok', 'spotify', 'discord', 'twitch', 'x', 'website', 'email'];
const defaultCustomization = { avatarShape: 'circle', decal: 'none', decalSymbol: '✨' };
function validSymbol(value) {
    return typeof value === "string" && value.length <= 32 &&
        (value === "" || /^(?:\p{Extended_Pictographic}|\p{Regional_Indicator}|[0-9#*]\uFE0F?\u20E3)(?:[\p{Extended_Pictographic}\p{Regional_Indicator}\p{Emoji_Modifier}\uFE0F\u200D\u{E0020}-\u{E007F}]|[0-9#*]\uFE0F?\u20E3)*$/u.test(value));
}
function isValidIcon(value) {
    return typeof value === 'string' && (linkBrands.includes(value) || validSymbol(value));
}
function cleanIcon(value) { return isValidIcon(value) ? value : ''; }
function isValidCustomization(value) {
    return !!value && typeof value === 'object' && !Array.isArray(value) &&
        avatarShapes.includes(value.avatarShape) && pageDecals.includes(value.decal) &&
        validSymbol(value.decalSymbol) && (value.decal !== 'custom' || value.decalSymbol.trim() !== '');
}
function getCustomization(value) {
    return isValidCustomization(value) ? { avatarShape: value.avatarShape, decal: value.decal, decalSymbol: value.decalSymbol } : { ...defaultCustomization };
}

// Profile media: keep existing avatar URLs and file names compatible.
const pageMediaDir = path.join(__dirname, "data", "page-media");
const mediaKinds = ["avatar", "banner", "background"];
const mediaTypes = { ...imageTypes, "image/gif": "gif" };
const pageMediaLimit = 8 * 1024 * 1024;
const pixelLimit = 24_000_000;

function mediaFile(userId, kind) {
    return kind === "avatar" ? path.join(avatarsDir, userId + ".jpg") :
        path.join(pageMediaDir, `${userId}-${kind}.webp`);
}
function mediaRoute(base, kind) {
    return base + (kind === "avatar" ? "/avatar" : "/media/" + kind);
}
function mediaUrls(userId, base) {
    return Object.fromEntries(mediaKinds.map(kind => [kind + "Url",
        fs.existsSync(mediaFile(userId, kind)) ? mediaRoute(base, kind) : null]));
}
function sendMedia(res, userId, kind) {
    const file = mediaFile(userId, kind);
    if (!fs.existsSync(file)) return res.status(404).end();
    res.set("Cache-Control", "no-store");
    res.set("X-Content-Type-Options", "nosniff");
    return res.sendFile(file, { cacheControl: false });
}
async function processMedia(buffer, expectedFormat, kind) {
    if (!Buffer.isBuffer(buffer) || !buffer.length || !expectedFormat) throw new Error("Invalid image");
    const source = sharp(buffer, { limitInputPixels: pixelLimit });
    const info = await source.metadata();
    const frames = info.pages || 1;
    const height = info.pageHeight || info.height;
    if (info.format !== expectedFormat || !info.width || !height ||
        frames > 100 || info.width * height * frames > pixelLimit ||
        (kind !== "background" && frames > 1)) throw new Error("Invalid image dimensions or animation");
    if (kind === "avatar") {
        return source.rotate().resize(400, 400, { fit: "cover" })
            .flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer();
    }
    if (frames > 1) {
        // Resize by width alone so Sharp retains every animation frame.
        const width = Math.max(1, Math.floor(info.width * Math.min(1, 800 / Math.max(info.width, height))));
        return sharp(buffer, { animated: true, limitInputPixels: pixelLimit })
            .resize({ width, withoutEnlargement: true }).webp({ quality: 80, effort: 3 }).toBuffer();
    }
    return source.rotate().resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
        .webp({ quality: 80, effort: 3 }).toBuffer();
}
function registerMediaRoutes() {
    for (const kind of mediaKinds) {
        const endpoint = mediaRoute("/api/page", kind);
        const types = kind === "background" ? mediaTypes : imageTypes;
        const limit = kind === "avatar" ? avatarLimit : pageMediaLimit;
        app.get(endpoint, requireAuth, (req, res) => sendMedia(res, req.session.userId, kind));
        app.put(endpoint, requireAuth, express.raw({ type: Object.keys(types), limit, inflate: false }), async (req, res) => {
            const contentType = req.get("Content-Type")?.split(";")[0].trim().toLowerCase();
            let output;
            try {
                output = await processMedia(req.body, types[contentType], kind);
                if (output.length > limit) throw new Error("Output too large");
            } catch {
                return res.status(400).json({ error: kind === "background" ?
                    "Choose a valid image or GIF (up to 100 frames and 24 million total pixels)." :
                    "Choose a valid still JPEG, PNG or WebP image." });
            }
            let temporary;
            try {
                const userId = req.session.userId;
                getOrCreatePage(readPages(), userId);
                const file = mediaFile(userId, kind);
                fs.mkdirSync(path.dirname(file), { recursive: true });
                temporary = file + "." + crypto.randomUUID() + ".tmp";
                fs.writeFileSync(temporary, output);
                fs.renameSync(temporary, file);
                res.json({ message: "Image saved.", [kind + "Url"]: endpoint });
            } catch (error) {
                if (temporary) try { fs.rmSync(temporary, { force: true }); } catch {}
                serverError(res, error, "Media upload error:", "Could not save image.");
            }
        });
        app.delete(endpoint, requireAuth, (req, res) => {
            try {
                fs.rmSync(mediaFile(req.session.userId, kind), { force: true });
                res.json({ message: "Image removed." });
            } catch (error) {
                serverError(res, error, "Media removal error:", "Could not remove image.");
            }
        });
        app.get(mediaRoute("/api/public/:username", kind), (req, res) => {
            try {
                if (!usernamePattern.test(req.params.username)) return res.status(404).end();
                const user = readUsers().find(user => user.username.toLowerCase() === req.params.username.toLowerCase());
                if (!user || !findUserPage(readPages(), user.id)) return res.status(404).end();
                return sendMedia(res, user.id, kind);
            } catch (error) {
                serverError(res, error, "Public media error:", "Could not load image.");
            }
        });
    }
}

// Reuse link validation for creation and editing.
function isValidLinkUrl(value) {
    if (typeof value !== "string" || value.length > 2048 || value !== value.trim()) {
        return false;
    }
    try {
        const url = new URL(value);
        return ["https:", "http:"].includes(url.protocol) &&
            !url.username && !url.password &&
            Boolean(url.hostname) && !/\s/.test(url.hostname);
    } catch {
        return false;
    }
}

function isValidLink(title, url) {
    return typeof title === "string" &&
        typeof url === "string" &&
        title.trim().length >= 1 && title.trim().length <= 60 &&
        isValidLinkUrl(url);
}

function serverError(res, error, context, message) {
    console.error(context, error);
    return res.status(500).json({ error: message });
}

// Account routes
app.post("/api/register", authLimiter, async (req, res) => {
    const { username, email, password } = req.body || {};
    if (typeof username !== "string" || typeof email !== "string" || typeof password !== "string") {
        return res.status(400).json({ error: "Invalid registration data." });
    }

    const cleanUsername = username.trim();
    const cleanEmail = email.trim().toLowerCase();
    if (!usernamePattern.test(cleanUsername)) {
        return res.status(400).json({ error: "Username must be 3-20 letters, numbers or underscores." });
    }
    if (cleanEmail.length > 254 || !emailPattern.test(cleanEmail)) {
        return res.status(400).json({ error: "Please enter a valid email." });
    }
    if (password.length < 8 || Buffer.byteLength(password, "utf8") > 72) {
        return res.status(400).json({
            error: "Password must be at least 8 characters and no more than 72 UTF-8 bytes."
        });
    }

    try {
        const users = readUsers();
        const accountExists = users.some(user =>
            user.username.toLowerCase() === cleanUsername.toLowerCase() || user.email === cleanEmail
        );
        if (accountExists) {
            return res.status(409).json({ error: "Username or email already exists." });
        }

        const passwordHash = await bcrypt.hash(password, 12);
        const newUser = {
            id: crypto.randomUUID(),
            username: cleanUsername,
            email: cleanEmail,
            passwordHash
        };
        users.push(newUser);
        writeUsers(users);
        res.status(201).json({ message: "Account created successfully." });
    } catch (error) {
        serverError(res, error, "Registration error:", "Registration failed. Please try again.");
    }
});

app.post("/api/login", authLimiter, async (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== "string" || typeof password !== "string" ||
        email.length > 254 || password.length > 1024) {
        return res.status(400).json({ error: "Invalid login data." });
    }

    try {
        const users = readUsers();
        const user = users.find(user => user.email === email.trim().toLowerCase());
        if (!user || !await bcrypt.compare(password, user.passwordHash)) {
            return res.status(401).json({ error: "Invalid email or password." });
        }

        // Regenerate the session before storing the authenticated user.
        req.session.regenerate(error => {
            if (error) {
                return res.status(500).json({ error: "Unable to create session." });
            }
            req.session.userId = user.id;
            req.session.save(error => {
                if (error) {
                    return res.status(500).json({ error: "Unable to save session." });
                }
                res.json({ message: "Login successful." });
            });
        });
    } catch (error) {
        serverError(res, error, "Login error:", "Login failed. Please try again.");
    }
});

app.post("/api/logout", (req, res) => {
    req.session.destroy(error => {
        if (error) return res.status(500).json({ error: "Logout failed." });
        res.clearCookie(SESSION_COOKIE);
        res.json({ message: "Logged out successfully." });
    });
});

app.get("/api/me", requireAuth, (req, res) => {
    try {
        const user = readUsers().find(user => user.id === req.session.userId);
        if (!user) return res.status(401).json({ error: "User not found." });
        res.json({ id: user.id, username: user.username, email: user.email });
    } catch (error) {
        serverError(res, error, "Profile error:", "Unable to load profile.");
    }
});

// Private profile routes
app.get("/api/page", requireAuth, (req, res) => {
    try {
        const pages = readPages();
        const page = getOrCreatePage(pages, req.session.userId);
        res.json({ ...page, colors: getColors(page.colors),
            customization: getCustomization(page.customization),
            ...mediaUrls(req.session.userId, "/api/page") });
    } catch (error) {
        serverError(res, error, "Page read error:", "Could not load your page.");
    }
});

app.put("/api/page", requireAuth, (req, res) => {
    const { displayName, bio, theme, colors, customization } = req.body || {};
    if (customization !== undefined && !isValidCustomization(customization)) {
        return res.status(400).json({ error: "Choose a valid avatar shape, decal and emoji." });
    }
    if (typeof displayName !== "string" || typeof bio !== "string" || typeof theme !== "string") {
        return res.status(400).json({ error: "Invalid profile information." });
    }

    const cleanName = displayName.trim();
    const cleanBio = bio.trim();
    if (cleanName.length < 1 || cleanName.length > 50 || cleanBio.length > 300 ||
        !allowedThemes.includes(theme)) {
        return res.status(400).json({ error: "Invalid name, biography or theme." });
    }

    if ((theme === "custom" || colors !== undefined) && !isValidColors(colors)) {
        return res.status(400).json({ error: "Choose four valid hexadecimal colours." });
    }

    try {
        const pages = readPages();
        const page = getOrCreatePage(pages, req.session.userId);
        page.displayName = cleanName;
        page.bio = cleanBio;
        page.theme = theme;
        if (colors !== undefined) page.colors = getColors(colors);
        if (customization !== undefined) page.customization = getCustomization(customization);
        writePages(pages);
        res.json({ message: "Profile updated successfully.", page });
    } catch (error) {
        serverError(res, error, "Profile update error:", "Could not update your profile.");
    }
});

// Register private and public image endpoints with shared handlers.
registerMediaRoutes();

// Link management: every mutation searches only the authenticated user's page.
app.post("/api/links", requireAuth, (req, res) => {
    const { title, url, icon } = req.body || {};
    if (icon !== undefined && !isValidIcon(icon)) {
        return res.status(400).json({ error: "Choose a valid link icon or emoji." });
    }
    if (!isValidLink(title, url)) {
        return res.status(400).json({ error: "Enter a title (1-60 characters) and a valid URL." });
    }

    try {
        const pages = readPages();
        const page = getOrCreatePage(pages, req.session.userId);
        if (page.links.length >= 100) {
            return res.status(400).json({ error: "Maximum of 100 links per page." });
        }

        const newLink = { id: crypto.randomUUID(), title: title.trim(), url: url.trim(), icon: cleanIcon(icon) };
        page.links.push(newLink);
        writePages(pages);
        res.status(201).json({ message: "Link added successfully.", link: newLink });
    } catch (error) {
        serverError(res, error, "Create link error:", "Could not add the link.");
    }
});

app.put("/api/links/:id", requireAuth, (req, res) => {
    const { title, url, icon } = req.body || {};
    if (icon !== undefined && !isValidIcon(icon)) {
        return res.status(400).json({ error: "Choose a valid link icon or emoji." });
    }
    const linkId = req.params.id;
    if (!isValidLink(title, url)) {
        return res.status(400).json({ error: "Invalid title or URL." });
    }

    try {
        const pages = readPages();
        const page = findUserPage(pages, req.session.userId);
        const link = page?.links.find(link => link.id === linkId);
        if (!link) return res.status(404).json({ error: "Link not found." });

        link.title = title.trim();
        link.url = url.trim();
        if (icon !== undefined) link.icon = cleanIcon(icon);
        writePages(pages);
        res.json({ message: "Link updated successfully.", link });
    } catch (error) {
        serverError(res, error, "Update link error:", "Could not update the link.");
    }
});

app.delete("/api/links/:id", requireAuth, (req, res) => {
    const linkId = req.params.id;
    try {
        const pages = readPages();
        const page = findUserPage(pages, req.session.userId);
        const index = page ? page.links.findIndex(link => link.id === linkId) : -1;
        if (index === -1) return res.status(404).json({ error: "Link not found." });

        page.links.splice(index, 1);
        writePages(pages);
        res.json({ message: "Link deleted successfully." });
    } catch (error) {
        serverError(res, error, "Delete link error:", "Could not delete the link.");
    }
});

app.patch("/api/links/:id/move", requireAuth, (req, res) => {
    const linkId = req.params.id;
    const { direction } = req.body || {};
    if (direction !== "up" && direction !== "down") {
        return res.status(400).json({ error: "Invalid move direction." });
    }

    try {
        const pages = readPages();
        const page = findUserPage(pages, req.session.userId);
        if (!page) return res.status(404).json({ error: "Page not found." });

        const index = page.links.findIndex(link => link.id === linkId);
        if (index === -1) return res.status(404).json({ error: "Link not found." });
        const newIndex = direction === "up" ? index - 1 : index + 1;
        if (newIndex < 0 || newIndex >= page.links.length) {
            return res.status(400).json({ error: "Link cannot move further." });
        }

        const temp = page.links[index];
        page.links[index] = page.links[newIndex];
        page.links[newIndex] = temp;
        writePages(pages);
        res.json({ message: "Link reordered successfully." });
    } catch (error) {
        serverError(res, error, "Reorder error:", "Could not reorder link.");
    }
});

app.patch("/api/links/:id/visibility", requireAuth, (req, res) => {
    const linkId = req.params.id;
    const { visible } = req.body || {};
    if (typeof visible !== "boolean") {
        return res.status(400).json({ error: "Visibility must be true or false." });
    }

    try {
        const pages = readPages();
        const page = findUserPage(pages, req.session.userId);
        const link = page?.links.find(link => link.id === linkId);
        if (!link) return res.status(404).json({ error: "Link not found." });

        link.visible = visible;
        writePages(pages);
        res.json({ message: "Visibility updated.", link });
    } catch (error) {
        serverError(res, error, "Visibility error:", "Could not update visibility.");
    }
});

// Public profile API: expose only published profile fields and visible links.
app.get("/api/public/:username", (req, res) => {
    try {
        const username = req.params.username;
        if (!usernamePattern.test(username)) {
            return res.status(400).json({ error: "Invalid username." });
        }

        const users = readUsers();
        const pages = readPages();
        const user = users.find(user => user.username.toLowerCase() === username.toLowerCase());
        const page = user ? findUserPage(pages, user.id) : null;
        if (!user || !page) return res.status(404).json({ error: "Profile not found." });

        res.json({
            username: user.username,
            displayName: page.displayName || user.username,
            bio: page.bio || "",
            theme: allowedThemes.includes(page.theme) ? page.theme : "lavender",
            colors: getColors(page.colors),
            customization: getCustomization(page.customization),
            ...mediaUrls(user.id, "/api/public/" + encodeURIComponent(user.username)),
            links: page.links.filter(link => link.visible !== false)
                .map(link => ({ title: link.title, url: link.url, icon: cleanIcon(link.icon) }))
        });
    } catch (error) {
        serverError(res, error, "Public profile error:", "Unable to load public profile.");
    }
});

// HTML routes
app.get("/dashboard", requireAuth, (req, res) => {
    res.sendFile(path.join(__dirname, "private", "dashboard.html"));
});

app.get("/u/:username", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "profile.html"));
});

// Error handling and startup
app.use((error, req, res, next) => {
    if (error.status === 413) {
        return res.status(413).json({ error: req.path === "/api/page/avatar"
            ? "Pictures must be 5 MB or smaller." : req.path.startsWith("/api/page/media/")
                ? "Images must be 8 MB or smaller." : "Request is too large." });
    }
    if (error.status === 415) {
        return res.status(415).json({ error: "Unsupported upload encoding." });
    }
    if (error instanceof SyntaxError && error.status === 400) {
        return res.status(400).json({ error: "Malformed JSON request." });
    }
    next(error);
});

app.listen(PORT, () => {
    console.log(`Server running at http://localhost:${PORT}`);
});
