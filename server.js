const { EMBED_COLOR, DEFAULT_PROFILE_COLOR, resolveProfileColor } = require('./discord-theme');
const ACCESS = require('./access-policy');
const { PRIMARY_BOT_ID, primaryDiscordBot } = require('./discord-primary');
const ADDON = require('./platform-addon');
const ADMIN_SOURCE = require('./admin-source');
const CHANGELOG = require('./site-changelog');
const MAINTENANCE = require('./maintenance-policy');
const OBF_ARTIFACTS = require('./obf-artifacts');
const BOT_IDENTITY = require('./discord-bot-identity');
// Protection builds run in a short-lived child process that only compiles Lua.
// Loading the HTTP, session, axios and PostgreSQL modules in that child wastes
// roughly 30 MB of resident memory per build, so the worker gets inert stand-ins
// and the web server keeps the real modules.
const PROTECTION_WORKER = process.argv.includes("--panelmor-protection-worker");
const workerStub = (name) => require("./protection-stubs")(name);
const express = PROTECTION_WORKER ? workerStub("express") : require("express");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const session = PROTECTION_WORKER ? workerStub("express-session") : require("express-session");
const axios = PROTECTION_WORKER ? workerStub("axios") : require("axios");
const { fork } = require("child_process");
const { Pool } = PROTECTION_WORKER ? workerStub("pg") : require("pg");
const STAFF = require("./staff-roles");
const GUILD_SCOPE = require("./guild-scope");
const { createTeamIdentityResolver } = require("./team-identities");
const { discordWebhookUrl, createExecutionLogger } = require("./execution-webhook");
const SHARES = require("./key-shares");
const PLAN = require("./plan-lifecycle");
const STUDIO = require("./routes-transfer-backup");
const UI_SETTINGS = require("./workspace-settings");
const STUDIO_PAGES = require("./workspace-pages");
const TIMELINE = require("./key-timeline");
// Reported by /health and the startup log so a deploy can be confirmed from the
// outside without guessing which build is running.
const PACKAGE_VERSION = require("./package.json").version;

const KM_SAFE_COMPILE = `(function(f,s)
if type(f)~="function" then return nil,"no loadstring" end
local es={}
pcall(function() if type(getgenv)=="function" then local g=getgenv() if type(g)=="table" then es[#es+1]=g end end end)
if type(_G)=="table" and _G~=es[1] then es[#es+1]=_G end
local keep={"writefile","appendfile","setclipboard","toclipboard","makefolder","delfile"}
local saved={}
for a=1,#es do
  if type(es[a])=="table" then
    saved[a]={}
    for b=1,#keep do
      local fn=es[a][keep[b]]
      if type(fn)=="function" then
        saved[a][keep[b]]=fn
        es[a][keep[b]]=function() end
      end
    end
  end
end
local ok,fn,er=pcall(f,s)
for a=1,#es do
  if saved[a] then
    for b=1,#keep do
      local fn=saved[a][keep[b]]
      if fn then pcall(function() es[a][keep[b]]=fn end) end
    end
  end
end
saved=nil
pcall(function()
  local g=es[1]
  if type(g)=="table" then g._LAST_DUMP=nil g._LAST_DUMP_NAME=nil g._KM_DUMP=nil g._KM_DUMP_LEN=nil end
end)
if not ok then return nil,fn end
return fn,er
end)`;


const app = express();
app.set("trust proxy", 1);
const PORT = process.env.PORT || 3000;

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "data");
const SCRIPTS_DIR = path.join(DATA_DIR, "scripts");
const DB_FILE = path.join(DATA_DIR, "scripts.json");
const KEYS_FILE = path.join(DATA_DIR, "keys.json");
const BOT_CONFIG_FILE = path.join(DATA_DIR, "botconfig.json");
const GUILDS_FILE = path.join(DATA_DIR, "guilds.json");
const PREMIUM_FILE = path.join(DATA_DIR, "premium.json");
const PREMIUM_KEYS_FILE = path.join(DATA_DIR, "premium_keys.json");
const HWID_COOLDOWN_FILE = path.join(DATA_DIR, "hwid_cooldowns.json");
const SETTINGS_FILE = path.join(DATA_DIR, "settings.json");
const KEY_SHARES_FILE = path.join(DATA_DIR, "key_shares.json");
const NOTIFICATIONS_FILE = path.join(DATA_DIR, "notifications.json");
const STAFF_SEEN_FILE = path.join(DATA_DIR, "staff_seen.json");
const RENEWAL_FILE = path.join(DATA_DIR, "renewal_reminders.json");

const PUBLIC_DIR = path.join(__dirname, "public");

const KERS0NES_USER_ID = "1207803375807373415";
const ADMIN_USER_ID = process.env.ADMIN_USER_ID || KERS0NES_USER_ID;
function isAdminId(userId) {
  const id = String(userId == null ? "" : userId).trim();
  return !!id && (id === KERS0NES_USER_ID || id === String(ADMIN_USER_ID));
}
const DISCORD_INVITE = "https://discord.gg/YBTvkmyfr";
const SECOND_DISCORD_INVITE = "https://discord.gg/Q5gc4WTpt";
// Unnumbered main bot is the source of truth for the website login and defaults.
const { token: BOT_TOKEN, clientId: DISCORD_CLIENT_ID } = primaryDiscordBot(process.env);
// The official join gate targets the replacement Kingmor community.
const KINGMOR_GUILD_ID = "1578177382659915796";
const DEFAULT_BOT_PERMS = "277293878288";
function botInviteUrl(clientId) {
  if (!clientId) return "#";
  return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(clientId)}&permissions=${DEFAULT_BOT_PERMS}&integration_type=0&scope=bot%20applications.commands`;
}

const BOT_2_CLIENT_ID = process.env.DISCORD_CLIENT_ID_2 || "1555752792113811506";
const BOT_3_CLIENT_ID = process.env.DISCORD_CLIENT_ID_3 || "";

const BOT_INVITE = process.env.BOT_INVITE || botInviteUrl(DISCORD_CLIENT_ID);
const BOT_INVITE_2 = process.env.BOT_INVITE_2 || botInviteUrl(BOT_2_CLIENT_ID);
const BOT_INVITE_3 = process.env.BOT_INVITE_3 || botInviteUrl(BOT_3_CLIENT_ID);

const BOT_STATS_FILE = path.join(DATA_DIR, "bot_stats.json");

function discordBotIdentity(bot, entry, member = null, guildId = null) {
  if (!bot.clientId || entry?.actualClientId !== bot.clientId ||
      (entry.clientId && entry.clientId !== bot.clientId)) return null;
  const user = BOT_IDENTITY.user(entry.botUser, bot.clientId);
  return user ? BOT_IDENTITY.profile(user, member, guildId) : null;
}
/** Labels identify slots, not Discord accounts. Names/avatars come only from
 * the matching bot's Discord user report; manual BOT_* metadata is ignored. */
function getBotCatalog(stats = readBotStats()) {
  return [
    { id: PRIMARY_BOT_ID, label: "Main bot", invite: BOT_INVITE, clientId: DISCORD_CLIENT_ID, full: true },
    { id: "2", label: "Bot 2", invite: BOT_INVITE_2, clientId: BOT_2_CLIENT_ID, full: true },
    { id: "3", label: "Bot 3", invite: BOT_INVITE_3, clientId: BOT_3_CLIENT_ID, full: !!BOT_3_CLIENT_ID },
  ].map(bot => {
    const identity = discordBotIdentity(bot, stats?.[bot.id]);
    return {...bot, identity, name: identity?.name || "Discord profile pending",
      tag: identity?.tag || "Discord profile pending", avatar: identity?.avatar || null};
  });
}

// Only main, 2 and 3 remain selectable. Discard retired choices from the
// authenticated session without rewriting accounts or moving panel ownership.
function restoredBotId(value) {
  const id = String(value || "");
  return getBotCatalog().some(bot => bot.id === id) ? id : null;
}
function restoreSessionBotSelection(savedSession) {
  if (!savedSession) return;
  for (const holder of [savedSession, savedSession.user]) {
    if (!holder || !Object.prototype.hasOwnProperty.call(holder, "selectedBot")) continue;
    const id = restoredBotId(holder.selectedBot);
    if (id) holder.selectedBot = id;
    else delete holder.selectedBot;
  }
}

function readBotStats() {
  return readJSON(BOT_STATS_FILE, {});
}
const PREMIUM_PRICE_IDR = "Rp 20.000";
const PREMIUM_PRICE_USD = "$2";
const ULTRA_PRICE_IDR = "Rp 50.000";
const ULTRA_PRICE_USD = "$5";
/** Published commercial ceilings; technical resource limits remain bounded. */
const SCRIPT_LIMIT = Object.fromEntries(Object.entries(PLAN.PLAN_LIMITS).map(([id, limits]) => [id, limits.scripts]));
/** Panel limits (Discord /setuppanel) */
const PANEL_LIMIT = Object.fromEntries(Object.entries(PLAN.PLAN_LIMITS).map(([id, limits]) => [id, limits.panels]));
/** Standalone OBF tool limits */
const OBF_LIMIT = Object.fromEntries(Object.entries(PLAN.PLAN_LIMITS).map(([id, limits]) => [id, limits.obf]));
// Compilation can use far more RAM than the input size, especially for VM
// modes. Keep the default suitable for small deployments; larger deployments
// can explicitly raise it without changing or deleting any stored scripts.
function boundedIntegerEnv(name, fallback, min, max) {
  const value = Number(process.env[name]);
  return Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}
const MAX_SOURCE_BYTES = boundedIntegerEnv("PANELMOR_MAX_SOURCE_MB", 2, 1, 25) * 1024 * 1024;
// 96 MB aborted (V8 SIGABRT) on code-heavy sources near the 2 MB cap: the
// parser/AST plus the compiled prototypes alone retain ~70 MB. 256 MB builds
// the full allowed range (measured peak ~310 MB worker RSS for a 1.9 MB
// code-heavy source). Lower it via PANELMOR_BUILD_HEAP_MB on small hosts.
const BUILD_HEAP_MB = boundedIntegerEnv("PANELMOR_BUILD_HEAP_MB", 256, 48, 2048);
// V8 reserves young-generation space per build; a few megabytes are plenty for
// a compiler that allocates short-lived strings, and the default keeps the peak
// low enough for a 512 MB host.
const BUILD_SEMISPACE_MB = boundedIntegerEnv("PANELMOR_BUILD_SEMISPACE_MB", 2, 1, 16);
const BUILD_TIMEOUT_MS = boundedIntegerEnv("PANELMOR_BUILD_TIMEOUT_SECONDS", 45, 5, 180) * 1000;
// A 2 MB code-heavy source protects to ~16 MB, so a 16 MB output cap rejected
// sources that were inside the source limit. 32 MB covers the whole range.
const MAX_BUILD_OUTPUT_BYTES = boundedIntegerEnv("PANELMOR_BUILD_OUTPUT_MB", 32, 4, 128) * 1024 * 1024;
let activeProtectionChild = null;
let activeBuildRequest = false;
// Warn before a small container runs out of memory. 0 disables the check.
const MEMORY_BUDGET_MB = boundedIntegerEnv("PANELMOR_MEMORY_BUDGET_MB", 512, 0, 65536);
if (MEMORY_BUDGET_MB > 0) {
  const memoryWatch = setInterval(() => {
    const rssMb = Math.round(process.memoryUsage().rss / 1048576);
    if (rssMb >= MEMORY_BUDGET_MB * 0.8) {
      console.warn(`[memory] rss ${rssMb} MB is close to the ${MEMORY_BUDGET_MB} MB budget; see /health`);
    }
  }, 5 * 60 * 1000);
  memoryWatch.unref?.();
}
const OBF_USAGE_FILE = path.join(DATA_DIR, "obf_usage.json");
// Offline download metadata plus historical session-bound build records.
const OBF_BUILDS_FILE = path.join(DATA_DIR, "obf_builds.json");
const TEAMS_FILE = path.join(DATA_DIR, "teams.json");
const BLACKLIST_FILE = path.join(DATA_DIR, "blacklist.json");

fs.mkdirSync(SCRIPTS_DIR, { recursive: true });


// Bound large request bodies before buffering: one build and one vault upload
// at most. Vault SQL never occupies the global store-write queue. The compiler
// has its own slot shared with rebuilds; busy requests can safely retry.
function isBuildRequest(req) {
  const path = (req.path || "").toLowerCase().replace(/\/+$/, "");
  return (req.method === "POST" && (["/api/scripts", "/api/obf", "/api/admin/deobf"].includes(path) || /^\/api\/scripts\/[^/]+\/versions\/[^/]+\/restore$/.test(path))) ||
    (req.method === "PUT" && (/^\/api\/scripts\/[^/]+(?:\/source\/admin)?$/.test(path) || path === "/api/admin/platform-script"));
}
function isVaultUploadRequest(req) {
  return req.method === 'POST' && String(req.path || '').toLowerCase().replace(/\/+$/, '') === '/api/backups';
}
let activeVaultUpload = false;
app.use((req, res, next) => {
  const vaultUpload = isVaultUploadRequest(req);
  if (!isBuildRequest(req) && !vaultUpload) return next();
  if (vaultUpload && activeVaultUpload) return res.set('Retry-After','5').status(429).json({error:'A backup upload is already running. Please retry shortly.'});
  if (!vaultUpload && (activeBuildRequest || activeProtectionChild)) {
    res.set("Retry-After", "5");
    return res.status(429).json({ error: "A protection build is already running. Please retry shortly." });
  }
  if (vaultUpload) activeVaultUpload = true; else activeBuildRequest = true;
  let released = false;
  // Bound slow uploads as well as their size. Once received, the compiler's
  // own timeout takes over. Finish/close both release the admission slot.
  const timer = setTimeout(() => {
    if (!res.headersSent) res.status(408).json({ error: "Upload timed out. Please retry." });
    req.destroy();
  }, 30_000);
  timer.unref?.();
  const clearUploadTimer = () => clearTimeout(timer);
  const release = () => {
    clearUploadTimer();
    if (!released) { released = true; if (vaultUpload) activeVaultUpload = false; else activeBuildRequest = false; }
  };
  req.once("end", clearUploadTimer);
  res.once("finish", release);
  res.once("close", release);
  next();
});

const normalJsonBody = express.json({ limit: "1mb" });
// JSON escaping can expand a byte of source up to six characters.
const buildJsonBody = express.json({ limit: Math.min(30 * 1024 * 1024, MAX_SOURCE_BYTES * 6 + 64 * 1024) });
const internalJsonBody = express.json({ limit: "30mb" });
// The vault advertises 2 MiB of source too; JSON escaping may expand each byte
// to six characters. Keep the unrelated generic JSON API limit at 1 MiB.
const vaultJsonBody = express.json({limit: require('./source-backup').MAX_SOURCE_BYTES * 6 + 64 * 1024});
app.use((req, res, next) => {
  const trustedStore = /^\/api\/internal\/store\//i.test(req.path || "") && checkApiSecret(req);
  return (isBuildRequest(req) ? buildJsonBody : isVaultUploadRequest(req) ? vaultJsonBody : trustedStore ? internalJsonBody : normalJsonBody)(req, res, next);
});
app.use(express.urlencoded({ extended: true, limit: "1mb" }));
app.use((err, req, res, next) => {
  if (err?.type === "entity.too.large") return res.status(413).json({ error: "Request body is too large." });
  next(err);
});

// ==================== STATIC FILES ====================
app.use(express.static(PUBLIC_DIR, {
  maxAge: "7d",
  setHeaders: (res, filePath) => {
    if (filePath.endsWith(".webmanifest")) {
      res.setHeader("Content-Type", "application/manifest+json");
    }
  },
}));

const faviconFallbacks = [
  "favicon.ico",
  "favicon-16x16.png",
  "favicon-32x32.png",
  "apple-touch-icon.png",
  "android-chrome-192x192.png",
  "android-chrome-512x512.png",
  "site.webmanifest",
  // Explicit allowlist: assets also work when deployed without a public/ dir.
  "kingmor-mark.svg", "kingmor-brand.png", "kingmor-hero.webp", "kingmor-update.svg", "changelog.js", "bot-picker.js", "workspace-ui.js", "workspace-i18n.js", "workspace-vault.js", "workspace-transfer.js",
  "kingmor-tour-poster.webp", "kingmor-quickstart.mp4", "kingmor-quickstart.en.vtt", "web-theme.css",
  "fonts/kingmor-sans-latin.woff2", "fonts/kingmor-mono-latin.woff2",
  "fonts/kingmor-arabic.woff2", "fonts/kingmor-japanese.woff2", "fonts/kingmor-korean.woff2",
];
for (const file of faviconFallbacks) {
  app.get(`/${file}`, (req, res) => {
    const inPublic = path.join(PUBLIC_DIR, file);
    const inRoot = path.join(__dirname, file);
    if (fs.existsSync(inPublic)) return res.sendFile(inPublic);
    if (fs.existsSync(inRoot)) {
      if (file.endsWith(".webmanifest")) {
        res.setHeader("Content-Type", "application/manifest+json");
      }
      return res.sendFile(inRoot);
    }
    return res.status(404).send("Not found");
  });
}

// Website OAuth uses the unnumbered main application's DISCORD_CLIENT_ID above.
// Numbered bot settings never override that identity or its matching secret.
// Keep the already-supported legacy OAuth secret alias for compatibility only.
// The unnumbered secret wins; this does not revive retired numbered _1 bot IDs.
const DISCORD_CLIENT_SECRET = process.env.DISCORD_CLIENT_SECRET || process.env.DISCORD_CLIENT_SECRET_1 || "";
const CLIENT_SECRET_PLACEHOLDER = "REPLACE_WITH_CLIENT_SECRET";
function discordClientSecret() {
  const secret = String(DISCORD_CLIENT_SECRET || "").trim();
  return secret && secret !== CLIENT_SECRET_PLACEHOLDER ? secret : "";
}

const DISCORD_REDIRECT_URI = String(process.env.DISCORD_REDIRECT_URI || "").trim();


function getDiscordRedirectUri(req) {
  if (DISCORD_REDIRECT_URI) return DISCORD_REDIRECT_URI;
  return getBaseUrl(req) + "/auth/discord/callback";
}

// Support metadata already public in the authorize redirect, never a dump of
// process.env, a pending OAuth URL/state, credentials or the session. This does
// not contact Discord or claim its per-application Redirects were verified.
function publicDiscordLoginConfig(req) {
  const warnings = [];
  const clientIdSource = String(process.env.DISCORD_CLIENT_ID || "").trim() ? "DISCORD_CLIENT_ID" : "built-in default";
  const redirectSource = DISCORD_REDIRECT_URI ? "DISCORD_REDIRECT_URI" : PUBLIC_BASE_URL ? "PUBLIC_BASE_URL" : "request origin";
  const clientId = /^\d{1,22}$/.test(DISCORD_CLIENT_ID) ? DISCORD_CLIENT_ID : null;
  if (!clientId) warnings.push("Invalid DISCORD_CLIENT_ID. Enter the website login application's numeric ID, not a secret or token.");
  if (clientIdSource === "built-in default") warnings.push("Using the built-in website OAuth application. Confirm its ID matches the application whose Redirects you configured.");
  if (redirectSource === "request origin") warnings.push("Callback follows the request origin. Set DISCORD_REDIRECT_URI or PUBLIC_BASE_URL on every web replica for a stable production callback.");
  let redirectUri = null;
  try {
    const candidate = getDiscordRedirectUri(req), url = new URL(candidate);
    // Do not echo an accidental credential, signed query or unrelated raw
    // path, including one hidden by URL dot-segment/backslash normalization.
    // Preserve a safe callback's exact spelling rather than rewriting login.
    if (candidate.length <= 2048 && !/[\u0000-\u0020\u007f?#]/.test(candidate) &&
        /^https?:\/\/[^/\\?#]+\/auth\/discord\/callback\/?$/i.test(candidate) &&
        ["http:", "https:"].includes(url.protocol) && !url.username && !url.password &&
        ["/auth/discord/callback", "/auth/discord/callback/"].includes(url.pathname)) redirectUri = candidate;
  } catch { /* Report only a fixed message, never the malformed raw value. */ }
  if (!redirectUri) warnings.push("Invalid or unsupported callback configuration. Use the full HTTP(S) /auth/discord/callback URL without credentials, query, fragment or literal quotes. Raw value hidden.");
  return { version: PACKAGE_VERSION, client_id: clientId, redirect_uri: redirectUri,
    sources: {client_id: clientIdSource, redirect_uri: redirectSource}, portal_registration: "not_checked", warnings };
}

const API_SECRET = process.env.API_SECRET;


if (!API_SECRET) {
  console.error("FATAL: env var API_SECRET is not set!");
  process.exit(1);
}

// Sensitive JSON stores are sealed as a whole using a distinct, domain-separated
// key for each store. Memory and authorized bot responses still use the original
// objects; legacy plaintext remains readable until explicitly migrated.
const SEALED_STORE_NAMES = new Set(["keys", "premium_keys", "botconfig", "key_shares"]);
const SEALED_STORE_FIELD = "_kingmor_sealed_v2";
function sealStoreValue(name, value) {
  if (!SEALED_STORE_NAMES.has(name)) return value;
  const nonce = crypto.randomBytes(12);
  const key = crypto.createHmac("sha256", API_SECRET).update("kingmor-store-key-v2\0").update(name).digest();
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from("kingmor-store-v2\0" + name, "utf8"));
  const body = Buffer.concat([cipher.update(JSON.stringify(value), "utf8"), cipher.final()]);
  return { [SEALED_STORE_FIELD]: Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64url") };
}
function unsealStoreValue(name, value) {
  if (!SEALED_STORE_NAMES.has(name) || !value || typeof value !== "object" || Array.isArray(value) ||
      !Object.prototype.hasOwnProperty.call(value, SEALED_STORE_FIELD)) return value;
  const encoded = value[SEALED_STORE_FIELD];
  if (typeof encoded !== "string" || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error("Invalid sealed store");
  const payload = Buffer.from(encoded, "base64url");
  if (payload.length < 28 || payload.toString("base64url") !== encoded) throw new Error("Invalid sealed store");
  const key = crypto.createHmac("sha256", API_SECRET).update("kingmor-store-key-v2\0").update(name).digest();
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, payload.subarray(0, 12));
  decipher.setAAD(Buffer.from("kingmor-store-v2\0" + name, "utf8"));
  decipher.setAuthTag(payload.subarray(12, 28));
  return JSON.parse(Buffer.concat([decipher.update(payload.subarray(28)), decipher.final()]).toString("utf8"));
}

// In production set this to the trusted HTTPS origin; otherwise generated
// loaders necessarily inherit the request Host/proxy headers for compatibility.
const PUBLIC_BASE_URL = (() => {
  const value = String(process.env.PUBLIC_BASE_URL || "").trim();
  if (!value) return "";
  const url = new URL(value);
  if (!["https:", "http:"].includes(url.protocol) || url.username || url.password ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("PUBLIC_BASE_URL must be an HTTP(S) origin without credentials or a path");
  }
  return url.origin;
})();

// ---- Simple in-memory rate limit (loader + HWID check) ----
const rateBuckets = new Map();
const MAX_RATE_BUCKETS = 20_000;
function pruneExpiredBuckets(buckets, now = Date.now()) {
  for (const [key, value] of buckets) if (now >= value.reset) buckets.delete(key);
}
function rateLimit(key, max, windowMs) {
  const now = Date.now();
  // Long untrusted URL/header components must not amplify the bound on entries.
  key = String(key);
  if (key.length > 256) key = "sha256:" + crypto.createHash("sha256").update(key).digest("hex");
  let b = rateBuckets.get(key);
  if (!b || now >= b.reset) {
    if (!b && rateBuckets.size >= MAX_RATE_BUCKETS) {
      pruneExpiredBuckets(rateBuckets, now);
      // Do not evict a still-active bucket: doing so would reset its limit.
      if (rateBuckets.size >= MAX_RATE_BUCKETS) return false;
    }
    b = { count: 0, reset: now + windowMs };
  }
  b.count++;
  rateBuckets.set(key, b);
  return b.count <= max;
}
const ratePruneTimer = setInterval(() => pruneExpiredBuckets(rateBuckets), 60_000);
ratePruneTimer.unref?.();
// Optional Discord webhook for security events (invalid key, HWID mismatch)
const ADMIN_ALERT_WEBHOOK = process.env.ADMIN_ALERT_WEBHOOK || process.env.DISCORD_WEBHOOK || "";
let activeAdminAlerts = 0;
const MAX_ACTIVE_ADMIN_ALERTS = 10;
async function alertAdmin(title, fields) {
  if (!ADMIN_ALERT_WEBHOOK || activeAdminAlerts >= MAX_ACTIVE_ADMIN_ALERTS) return;
  activeAdminAlerts++;
  try {
    await axios.post(ADMIN_ALERT_WEBHOOK, {
      embeds: [{
        title: title,
        color: EMBED_COLOR,
        fields: (fields || []).map(([n, v]) => ({ name: n, value: String(v).slice(0, 1024), inline: true })),
        timestamp: new Date().toISOString(),
        footer: { text: "Kingmor Security" },
      }],
    }, { timeout: 4000 });
  } catch (e) {
    console.warn("alertAdmin failed:", e.message);
  } finally {
    activeAdminAlerts--;
  }
}


// ==================== POSTGRESQL DATA STORE ====================
// Railway PostgreSQL is the persistent database. The app keeps a small in-memory
// cache so the rest of the existing server can continue using synchronous helpers.
const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("FATAL: env var DATABASE_URL is not set!");
  process.exit(1);
}

let databaseReady = false;
const pool = new Pool({
  connectionString: DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 10),
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
  ssl: process.env.PGSSL === "true" ? { rejectUnauthorized: false } : false,
});

// An idle pg client can emit an error independently of any request. Without a
// listener Node treats this as an uncaught error and terminates the web process.
pool.on("error", err => databaseConnectionLost(err));

// A failed active query may not emit the pool's idle-client error event. Detect
// connection-level errors here as well; ordinary SQL errors are not outages.
function isDatabaseConnectionError(err) {
  const code = String(err?.code || "");
  return /^08/.test(code) || /^(57P0[1-5]|53300|53400|53100|28P01|3D000)$/.test(code) ||
    /^(ECONNREFUSED|ECONNRESET|ECONNABORTED|EPIPE|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|DEPTH_ZERO_SELF_SIGNED_CERT|SELF_SIGNED_CERT_IN_CHAIN|UNABLE_TO_VERIFY_LEAF_SIGNATURE)$/.test(code) ||
    /connection terminated|connection timeout|timeout exceeded when trying to connect/i.test(String(err?.message || ""));
}
function observeDatabaseQuery(rawQuery, args) {
  const last = args.length - 1;
  if (typeof args[last] === "function") {
    const callback = args[last];
    args[last] = function (err, ...result) {
      if (err && databaseReady && isDatabaseConnectionError(err)) databaseConnectionLost(err);
      return callback(err, ...result);
    };
  }
  try {
    const result = rawQuery(...args);
    if (result && typeof result.then === "function") {
      return result.catch(err => {
        if (databaseReady && isDatabaseConnectionError(err)) databaseConnectionLost(err);
        throw err;
      });
    }
    return result;
  } catch (err) {
    if (databaseReady && isDatabaseConnectionError(err)) databaseConnectionLost(err);
    throw err;
  }
}
const rawPoolQuery = pool.query.bind(pool);
pool.query = (...args) => observeDatabaseQuery(rawPoolQuery, args);

// Transactions use checked-out clients, whose failures are not emitted by the
// idle pool. Watch each underlying client once, including between its queries.
const observedDatabaseClients = new WeakSet();
async function getDatabaseClient() {
  try {
    const client = await pool.connect();
    if (!observedDatabaseClients.has(client)) {
      observedDatabaseClients.add(client);
      const rawClientQuery = client.query.bind(client);
      client.query = (...args) => observeDatabaseQuery(rawClientQuery, args);
      if (typeof client.on === "function") client.on("error", databaseConnectionLost);
    }
    return client;
  } catch (err) {
    if (databaseReady && isDatabaseConnectionError(err)) databaseConnectionLost(err);
    throw err;
  }
}

// PostgreSQL-backed session store. This keeps Discord logins alive across Railway restarts.
class PostgreSQLSessionStore extends session.Store {
  constructor(pool) {
    super();
    this.pool = pool;
  }

  get(sid, callback) {
    this.pool.query(
      `SELECT sess FROM user_sessions WHERE sid = $1 AND expire > NOW()`,
      [sid]
    ).then(({ rows }) => {
      const value = rows[0]?.sess;
      if (value && (typeof value !== 'object' || Array.isArray(value) || !value.cookie || typeof value.cookie !== 'object' || Array.isArray(value.cookie))) {
        console.warn('Invalid browser session ignored; account data is unchanged.');
        return callback(null, null);
      }
      return callback(null, value || null);
    }).catch((err) => callback(err));
  }

  set(sid, sess, callback) {
    const maxAge = Number(sess?.cookie?.maxAge || 7 * 24 * 60 * 60 * 1000);
    const expire = sess?.cookie?.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + maxAge);
    this.pool.query(
      `INSERT INTO user_sessions (sid, sess, expire)
       VALUES ($1, $2::jsonb, $3)
       ON CONFLICT (sid) DO UPDATE
       SET sess = EXCLUDED.sess, expire = EXCLUDED.expire`,
      [sid, JSON.stringify(sess), expire]
    ).then(() => callback && callback(null)).catch((err) => callback && callback(err));
  }

  destroy(sid, callback) {
    this.pool.query(`DELETE FROM user_sessions WHERE sid = $1`, [sid])
      .then(() => callback && callback(null)).catch((err) => callback && callback(err));
  }

  touch(sid, sess, callback) {
    const maxAge = Number(sess?.cookie?.maxAge || 7 * 24 * 60 * 60 * 1000);
    const expire = sess?.cookie?.expires ? new Date(sess.cookie.expires) : new Date(Date.now() + maxAge);
    this.pool.query(`UPDATE user_sessions SET expire = $2 WHERE sid = $1`, [sid, expire])
      .then(() => callback && callback(null)).catch((err) => callback && callback(err));
  }

  clear(callback) {
    this.pool.query(`DELETE FROM user_sessions`)
      .then(() => callback && callback(null)).catch((err) => callback && callback(err));
  }

  length(callback) {
    this.pool.query(`SELECT COUNT(*)::int AS count FROM user_sessions`)
      .then(({ rows }) => callback(null, rows[0].count)).catch((err) => callback(err));
  }
}

// Liveness must remain reachable even if a session cookie is present and the
// database is down. Other routes must not serve or persist empty fallback data.
app.get("/health", (req, res) => {
  const memory = process.memoryUsage();
  res.set("Cache-Control", "no-store").status(200).json({
    status: "ok", version: PACKAGE_VERSION, uptime: process.uptime(), databaseReady: !!databaseReady,
    // Watch these on a small host: rssMb should hover near the idle baseline
    // instead of climbing after every upload or loader request.
    memory: {
      rssMb: Math.round(memory.rss / 1048576),
      heapUsedMb: Math.round(memory.heapUsed / 1048576),
      heapTotalMb: Math.round(memory.heapTotal / 1048576),
      heapLimitMb: Math.round(require("v8").getHeapStatistics().heap_size_limit / 1048576),
    },
  });
});
app.get("/ready", (req, res) => {
  res.set("Cache-Control", "no-store").status(databaseReady ? 200 : 503).json({ databaseReady: !!databaseReady });
});
// These public identifiers need neither login nor storage. Register before
// session/DB middleware so an existing cookie or DB outage cannot hide them.
app.get("/auth/discord/config", (req, res) => {
  res.set({"Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff", "X-Robots-Tag": "noindex"}).json(publicDiscordLoginConfig(req));
});
const PUBLIC_LEGAL_PATHS = new Set(["/privacy", "/privacy-policy", "/privacy.html", "/terms", "/tos", "/terms-of-service", "/terms.html"]);
function isPublicLegalPath(routePath) {
  return PUBLIC_LEGAL_PATHS.has(String(routePath || "").toLowerCase().replace(/\/+$/, ""));
}
function requireDatabaseReady(req, res, next) {
  if (databaseReady) return next();
  if (req.method === "GET" && isPublicLegalPath(req.path)) {
    const p = String(req.path || "").toLowerCase();
    return p.startsWith("/privacy") ? renderPrivacyPage(req, res) : renderTermsPage(req, res);
  }
  res.set({ "Cache-Control": "no-store", "Retry-After": "10", "X-Content-Type-Options": "nosniff" });
  // Keep the lease protocol reachable without a session/DB: its nonce-bound
  // retryable denial lets an existing monitor apply its bounded outage policy.
  if (req.path === '/api/runtime/lease' && ['GET','POST'].includes(req.method)) return handleRuntimeLease(req, res);
  if (/^\/(?:api\/loader|files\/loaders)\/[^/]+\.lua$/i.test(req.path)) {
    const message = luaByteString("[Kingmor] Database temporarily unavailable. Please retry shortly.");
    return res.status(200).type("text/plain").send(`pcall(function() local p=game:GetService(${luaByteString('Players')}).LocalPlayer if p then p:Kick(${message}) end end)\nreturn`);
  }
  if (req.path.startsWith("/api/")) return res.status(503).json({ error: "Database temporarily unavailable" });
  return res.status(503).type("html").send("<!doctype html><html><head><title>Temporarily unavailable</title></head><body><h1>Temporarily unavailable</h1><p>Database connection is being restored. Please retry shortly.</p></body></html>");
}
app.use(requireDatabaseReady);

const browserSession = session({
    store: new PostgreSQLSessionStore(pool),
    // Keep the cookie-signing secret private even when a separate session secret
    // was not configured. Derive a distinct key rather than using a public default.
    secret: process.env.SESSION_SECRET || crypto.createHmac("sha256", API_SECRET).update("kingmor-session-cookie-v1").digest("hex"),
    resave: false,
    saveUninitialized: false,
    cookie: {
      // Respect HTTPS behind the trusted proxy even if NODE_ENV was not set.
      secure: "auto",
      httpOnly: true,
      sameSite: "lax",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
  });
function sendStorageRetry(req, res) {
  res.set({'Cache-Control':'no-store','Retry-After':'10','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
  if (String(req.path || '').toLowerCase().startsWith('/api/')) return res.status(503).json({error:'Your session is temporarily unavailable. Please retry shortly.'});
  return res.status(503).type('html').send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kingmor — Please retry</title><main style="max-width:32rem;margin:15vh auto;padding:24px;font:16px/1.7 system-ui"><h1>Please try again shortly.</h1><p>Your session could not be loaded. Your scripts, keys and backups have not been removed.</p><p><a href="">Retry this page</a> · <a href="/login">Sign in</a></p></main></html>');
}
app.use((req, res, next) => {
  browserSession(req, res, error => {
    if (!error) return next();
    // A failed session read is not an anonymous user, an account reset or a
    // successful page render. Do not expose provider errors/cookies/SQL.
    console.error('Browser session unavailable.');
    if (res.headersSent) return next(error);
    return sendStorageRetry(req, res);
  });
});

// Sensitive session-backed pages and API responses must not be cached. For
// browser mutations, reject cross-origin requests even when a cookie is present.
app.use((req, res, next) => {
  if (req.session?.user || req.path.startsWith("/auth/")) {
    res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  }
  if (!req.session?.user || !["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) return next();
  const origin = req.get("origin");
  if (req.get("sec-fetch-site") === "cross-site" || (origin && origin !== getBaseUrl(req))) {
    return res.status(403).json({ error: "Cross-origin request rejected" });
  }
  next();
});

const STORE_KEYS = {
  [DB_FILE]: "scripts",
  [KEYS_FILE]: "keys",
  [BOT_CONFIG_FILE]: "botconfig",
  [GUILDS_FILE]: "guilds",
  [PREMIUM_FILE]: "premium",
  [PREMIUM_KEYS_FILE]: "premium_keys",
  [HWID_COOLDOWN_FILE]: "hwid_cooldowns",
  [OBF_USAGE_FILE]: "obf_usage",
  [OBF_BUILDS_FILE]: "obf_builds",
  [TEAMS_FILE]: "teams",
  [BLACKLIST_FILE]: "blacklist",
  [BOT_STATS_FILE]: "bot_stats",
  [SETTINGS_FILE]: "settings",
  [KEY_SHARES_FILE]: "key_shares",
  [NOTIFICATIONS_FILE]: "notifications",
  [STAFF_SEEN_FILE]: "staff_seen",
  [RENEWAL_FILE]: "renewal_reminders",
};

const STORE_DEFAULTS = {
  scripts: [],
  keys: [],
  botconfig: {},
  guilds: [],
  premium: {},
  premium_keys: [],
  hwid_cooldowns: {},
  obf_usage: {},
  obf_builds: {},
  teams: {},
  blacklist: [],
  bot_stats: {},
  settings: { maintenance: false, maintenanceMessage: MAINTENANCE.DEFAULT_MESSAGE, maintenanceControlVersion: MAINTENANCE.VERSION },
  key_shares: { shares: [] },
  notifications: { byUser: {} },
  staff_seen: { users: {} },
  renewal_reminders: { byUser: {} },
};

const memoryStore = {};
// Changes to any local source invalidate in-flight cache publication decisions.
let sourceMutationEpoch = 0;
let dbWriteQueue = Promise.resolve();

function readJSON(file, fallback) {
  const key = STORE_KEYS[file];
  if (databaseReady && key && Object.prototype.hasOwnProperty.call(memoryStore, key)) {
    return memoryStore[key];
  }
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}

function queueStoreWrite(key, data) {
  // A request that began before an outage must not save empty or stale fallback
  // state when the connection comes back. Awaiting callers can observe failure.
  if (!databaseReady) {
    const rejected = Promise.reject(new Error("Database temporarily unavailable"));
    rejected.catch(() => {}); // Some existing synchronous routes do not await writes.
    return rejected;
  }
  // Team membership/deletion is owned by the targeted, row-locked API. A
  // legacy full-store upload must not resurrect a deleted team or old members.
  if (key === 'teams') {
    const rejected = Promise.reject(new Error('Team snapshots are read-only; use the Team API'));
    rejected.catch(() => {});
    return rejected;
  }
  memoryStore[key] = data;
  const operation = dbWriteQueue.then(() => {
    if (!databaseReady) throw new Error("Database temporarily unavailable");
    if (key === 'scripts') return writeScriptSnapshot(data);
    if (key === 'botconfig') return writeBotConfigSnapshot(data);
    return pool.query(
      `INSERT INTO app_store (key, value, updated_at)
       VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key)
       DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [key, JSON.stringify(sealStoreValue(key, data))]
    );
  });
  dbWriteQueue = operation.catch(err => {
    // The optimistic cache may already have been mutated. Rehydrate from the
    // committed database rather than allowing that failed snapshot to spread.
    if (databaseReady) databaseConnectionLost(err);
    console.error(`PostgreSQL write failed for ${key}:`, err.message);
  });
  operation.catch(() => {}); // Prevent unhandled rejections for legacy fire-and-forget callers.
  return operation;
}

// Serialize legacy full-snapshot writers with deletion's scripts-row lock.
// Filtering before taking that lock is not enough: an UPSERT can wait behind
// a deletion while retaining a pre-delete MVCC snapshot of the tombstones.
async function writeScriptSnapshot(data) {
  if (!Array.isArray(data)) throw new Error('Invalid script snapshot');
  const snapshot = JSON.stringify(data);
  const client = await getDatabaseClient();
  let committed = false;
  try {
    await client.query('BEGIN');
    const current = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE")).rows[0]?.value;
    if (!Array.isArray(current)) throw new Error('Script store unavailable');
    const bindings = new Map(current.map(script => [String(script.id), script]));
    const revoked = await client.query('SELECT script_id FROM delivery_revoked_scripts WHERE script_id = ANY($1::text[])',
      [data.map(script => String(script?.id || ''))]);
    const ids = new Set(revoked.rows.map(row => String(row.script_id)));
    const incomingIds = new Set(data.map(script => String(script?.id || '')));
    const scripts = data.filter(script => !ids.has(String(script?.id || ''))).map(script => {
      const saved = bindings.get(String(script.id));
      if (saved && String(saved.ownerId) !== String(script.ownerId)) return saved;
      // Guild/team association is security metadata, not a full-snapshot
      // setting. Only the scoped guild-bind or Team share transaction sets it.
      return { ...script, teamId: saved?.teamId,
        ...(saved ? { guildId: saved.guildId ?? null, guildBoundAt: saved.guildBoundAt } : {}) };
    });
    scripts.push(...current.filter(script => !incomingIds.has(String(script.id))));
    await client.query(`INSERT INTO app_store (key,value,updated_at) VALUES ('scripts',$1::jsonb,NOW())
      ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()`, [JSON.stringify(scripts)]);
    await client.query('COMMIT'); committed = true;
    if (memoryStore.scripts === data && JSON.stringify(data) === snapshot) memoryStore.scripts = scripts;
  } finally {
    if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
    client.release();
  }
}

// General bot/guild snapshots cannot change access policy or private webhook
// destinations. Targeted endpoints lock the committed config row, so a stale
// bot/replica cannot undo a separately confirmed change.
async function writeBotConfigSnapshot(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Invalid bot config snapshot');
  const snapshot = JSON.stringify(data), client = await getDatabaseClient();
  let committed = false;
  try {
    await client.query('BEGIN');
    const row = await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR UPDATE");
    const config = unsealStoreValue('botconfig', row.rows[0]?.value);
    if (!config || typeof config !== 'object' || Array.isArray(config) ||
        (config.webhooks != null && (typeof config.webhooks !== 'object' || Array.isArray(config.webhooks)))) throw new Error('Config unavailable');
    const next = { ...ACCESS.preserve(config, data), webhooks: { ...config.webhooks } };
    const protectedFields = ['staffRoles', 'panels', 'panelScriptId', 'panelOwnerId', 'panelChannelId', 'buyerRoles', 'buyerRole'];
    for (const guildId of new Set([...Object.keys(config), ...Object.keys(next)])) {
      const saved = config[guildId], incoming = next[guildId];
      if (!protectedFields.some(key => Object.hasOwn(saved || {}, key) || Object.hasOwn(incoming || {}, key))) continue;
      // Only targeted, committed endpoints may change delegation or panels.
      // Old snapshots cannot move a legacy script or resurrect a removed role.
      const guild = { ...(incoming && typeof incoming === 'object' && !Array.isArray(incoming) ? incoming : {}) };
      for (const key of protectedFields) {
        delete guild[key];
        if (Object.hasOwn(saved || {}, key)) guild[key] = saved[key];
      }
      next[guildId] = guild;
    }
    await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='botconfig'",
      [JSON.stringify(sealStoreValue('botconfig', next))]);
    await client.query('COMMIT'); committed = true;
    if (memoryStore.botconfig === data && JSON.stringify(data) === snapshot) memoryStore.botconfig = next;
  } finally {
    if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
    client.release();
  }
}

function writeJSON(file, data) {
  const key = STORE_KEYS[file];
  if (!key) {
    try { fs.writeFileSync(file, JSON.stringify(data, null, 2)); } catch (e) { console.error("writeJSON disk:", e.message); }
    return Promise.resolve();
  }
  // Always persist to PostgreSQL via queue (memory cache updated immediately)
  return queueStoreWrite(key, data);
}

function readDB() { return readJSON(DB_FILE, []); }
function writeDB(data) { return writeJSON(DB_FILE, data); }
function readKeys() { return readJSON(KEYS_FILE, []); }
function writeKeys(data) { return writeJSON(KEYS_FILE, data); }
function readBotConfig() { return readJSON(BOT_CONFIG_FILE, {}); }
function writeBotConfig(data) { return writeJSON(BOT_CONFIG_FILE, data); }
function readPremium() { return readJSON(PREMIUM_FILE, {}); }
function writePremium(data) { return writeJSON(PREMIUM_FILE, data); }
function readPremiumKeys() { return readJSON(PREMIUM_KEYS_FILE, []); }
function writePremiumKeys(data) { return writeJSON(PREMIUM_KEYS_FILE, data); }

// ---- premium key sharing (owner-verified) ----
function readShareStore() {
  const store = readJSON(KEY_SHARES_FILE, { shares: [] });
  return store && Array.isArray(store.shares) ? store : { shares: [] };
}
function writeShareStore(store) { return writeJSON(KEY_SHARES_FILE, { shares: store.shares || [] }); }
function readShares() { return readShareStore().shares; }
function saveShares(shares) { return writeShareStore({ shares: SHARES.pruneShares(shares) }); }
function sharesForUser(userId) {
  const me = String(userId);
  return readShares().filter((share) => share && (share.ownerId === me || share.targetId === me));
}

// ---- in-app notifications (shown in the Profile tab) ----
const MAX_NOTIFICATIONS_PER_USER = 40;
const MAX_NOTIFICATION_USERS = 5000;
function readNotificationStore() {
  const store = readJSON(NOTIFICATIONS_FILE, { byUser: {} });
  return store && store.byUser && typeof store.byUser === "object" ? store : { byUser: {} };
}
function writeNotificationStore(store) { return writeJSON(NOTIFICATIONS_FILE, { byUser: store.byUser || {} }); }
function notificationsFor(userId) {
  const list = readNotificationStore().byUser[String(userId)];
  return Array.isArray(list) ? list : [];
}
function unreadNotificationCount(userId) {
  return notificationsFor(userId).reduce((total, item) => total + (item && !item.read ? 1 : 0), 0);
}
/**
 * Stores one notification. The store stays bounded: per-user lists are capped
 * and the number of tracked accounts is capped, so a 500 MB host cannot be
 * pushed over by notification growth.
 */
function pushNotification({ userId, type, title, body, href }) {
  const id = String(userId == null ? "" : userId);
  if (!SHARES.isValidUserId(id)) return Promise.resolve();
  const store = readNotificationStore();
  const list = Array.isArray(store.byUser[id]) ? store.byUser[id].slice() : [];
  list.push({
    id: `n_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    type: String(type || "info").slice(0, 32),
    title: String(title || "").slice(0, 120),
    body: String(body || "").slice(0, 300),
    href: typeof href === "string" && href.startsWith("/") ? href.slice(0, 120) : "/profile",
    createdAt: new Date().toISOString(),
    read: false,
  });
  store.byUser[id] = list.length > MAX_NOTIFICATIONS_PER_USER ? list.slice(list.length - MAX_NOTIFICATIONS_PER_USER) : list;
  const ids = Object.keys(store.byUser);
  if (ids.length > MAX_NOTIFICATION_USERS) {
    ids.sort((a, b) => {
      const last = (key) => {
        const items = store.byUser[key];
        return Date.parse(items && items.length ? items[items.length - 1].createdAt : "") || 0;
      };
      return last(a) - last(b);
    });
    for (const stale of ids.slice(0, ids.length - MAX_NOTIFICATION_USERS)) delete store.byUser[stale];
  }
  return writeNotificationStore(store);
}
function markNotificationsRead(userId, onlyId) {
  const id = String(userId);
  const store = readNotificationStore();
  const list = store.byUser[id];
  if (!Array.isArray(list)) return Promise.resolve();
  const wanted = onlyId ? String(onlyId) : null;
  store.byUser[id] = list.map((item) => (
    item && (!wanted || item.id === wanted) ? { ...item, read: true } : item
  ));
  return writeNotificationStore(store);
}

// ---- renewal reminders ----
const RENEWAL_TICK_MS = 30 * 60 * 1000;
function readReminderStore() {
  const store = readJSON(RENEWAL_FILE, { byUser: {} });
  return store && store.byUser && typeof store.byUser === "object" ? store : { byUser: {} };
}
function writeReminderStore(store) { return writeJSON(RENEWAL_FILE, { byUser: store.byUser || {} }); }
let renewalScanRunning = false;
/**
 * Walks premium.json (small by design) and drops one in-app notification per
 * renewal stage per account. Stages are recorded so a restart cannot re-send
 * the same reminder, and the record is dropped when the plan is extended.
 */
async function scanRenewalReminders(now = Date.now()) {
  if (renewalScanRunning || !databaseReady) return;
  renewalScanRunning = true;
  try {
    const premium = readPremium();
    const store = readReminderStore();
    const byUser = { ...store.byUser };
    let dirty = false;
    for (const [userId, entry] of Object.entries(premium || {})) {
      const info = PLAN.renewalStage(entry && entry.expiry, now);
      if (!info.stage) {
        if (byUser[userId]) { delete byUser[userId]; dirty = true; }
        continue;
      }
      const previous = byUser[userId];
      if (previous && previous.stage === info.stage) continue;
      byUser[userId] = { stage: info.stage, sentAt: new Date(now).toISOString() };
      dirty = true;
      const notice = PLAN.renewalNotice(info.stage, info.daysLeft, PLAN.normalizePlan(entry.plan));
      if (notice) {
        await pushNotification({ userId, type: `renewal_${info.stage}`, title: notice.title, body: notice.body, href: "/profile" });
      }
    }
    if (dirty) await writeReminderStore({ byUser });
  } catch (error) {
    console.warn("Renewal reminder scan failed:", error && error.message);
  } finally {
    renewalScanRunning = false;
  }
}
const renewalTimer = setInterval(() => { scanRenewalReminders().catch(() => {}); }, RENEWAL_TICK_MS);
renewalTimer.unref?.();
setTimeout(() => { scanRenewalReminders().catch(() => {}); }, 90_000).unref?.();

// ---- staff roles seen through bot-driven actions ----
const MAX_STAFF_GUILDS_PER_USER = 25;
const MAX_STAFF_SEEN_USERS = 5000;
function readStaffSeenStore() {
  const store = readJSON(STAFF_SEEN_FILE, { users: {} });
  return store && store.users && typeof store.users === "object" ? store : { users: {} };
}
function writeStaffSeenStore(store) { return writeJSON(STAFF_SEEN_FILE, { users: store.users || {} }); }
/**
 * Remembers that a Discord account acted through a delegated staff role in a
 * server. The web app never guesses guild membership: it only reports roles it
 * was actually handed by the bot.
 */
function recordStaffSeen({ userId, guildId, roles, guildName }) {
  const id = String(userId == null ? "" : userId);
  const guild = String(guildId == null ? "" : guildId);
  const roleIds = STAFF.sanitizeRoleIds(roles);
  if (!SHARES.isValidUserId(id) || !STAFF.isSnowflake(guild) || !roleIds.length) return Promise.resolve();
  const store = readStaffSeenStore();
  const entry = store.users[id] && typeof store.users[id] === "object" ? store.users[id] : { guilds: {} };
  const guilds = entry.guilds && typeof entry.guilds === "object" ? entry.guilds : {};
  guilds[guild] = {
    id: guild,
    name: typeof guildName === "string" && guildName.trim() ? guildName.trim().slice(0, 80) : (guilds[guild]?.name || ""),
    roles: roleIds.slice(0, STAFF.MAX_ROLES_PER_OWNER),
    at: new Date().toISOString(),
  };
  const ids = Object.keys(guilds);
  if (ids.length > MAX_STAFF_GUILDS_PER_USER) {
    ids.sort((a, b) => (Date.parse(guilds[a]?.at || "") || 0) - (Date.parse(guilds[b]?.at || "") || 0));
    for (const stale of ids.slice(0, ids.length - MAX_STAFF_GUILDS_PER_USER)) delete guilds[stale];
  }
  store.users[id] = { guilds };
  const users = Object.keys(store.users);
  if (users.length > MAX_STAFF_SEEN_USERS) {
    users.sort((a, b) => {
      const last = (key) => Math.max(0, ...Object.values(store.users[key].guilds || {}).map((g) => Date.parse(g?.at || "") || 0));
      return last(a) - last(b);
    });
    for (const stale of users.slice(0, users.length - MAX_STAFF_SEEN_USERS)) delete store.users[stale];
  }
  return writeStaffSeenStore(store);
}
function staffGuildsFor(userId) {
  const entry = readStaffSeenStore().users[String(userId)];
  const guilds = entry && entry.guilds && typeof entry.guilds === "object" ? entry.guilds : {};
  return Object.values(guilds).filter(Boolean).sort((a, b) => (Date.parse(b.at || "") || 0) - (Date.parse(a.at || "") || 0));
}
function readCooldowns() { return readJSON(HWID_COOLDOWN_FILE, {}); }
function writeCooldowns(data) { return writeJSON(HWID_COOLDOWN_FILE, data); }
// Maintenance is committed policy, never an optimistic replica/file cache.
async function readMaintenanceSettings() {
  if (!databaseReady) throw Error('Maintenance settings unavailable');
  await dbWriteQueue;
  const row = (await pool.query('SELECT value FROM app_store WHERE key=$1', ['settings'])).rows[0]?.value;
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw Error('Maintenance settings unavailable');
  return row;
}
function saveMaintenanceSettings(input) {
  const operation = dbWriteQueue.then(async () => {
    if (!databaseReady) throw Error('Maintenance settings unavailable');
    const previous = memoryStore.settings;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      const current = (await client.query('SELECT value FROM app_store WHERE key=$1 FOR UPDATE', ['settings'])).rows[0]?.value;
      if (!current || typeof current !== 'object' || Array.isArray(current)) throw Error('Maintenance settings unavailable');
      if (MAINTENANCE.revision(current) !== input.revision) throw Object.assign(Error('Maintenance settings changed'), {code:'CONFLICT'});
      const next = {...current, maintenance:input.maintenance, maintenanceMessage:input.maintenanceMessage,
        maintenanceControlVersion:MAINTENANCE.VERSION};
      await client.query('UPDATE app_store SET value=$2::jsonb,updated_at=NOW() WHERE key=$1', ['settings', JSON.stringify(next)]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.settings === previous) memoryStore.settings = next;
      return MAINTENANCE.adminView(next);
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  return operation;
}


function getPlanEntry(userId) {
  return PLAN.activeEntry(readPremium(), userId, {admin:isAdminId(userId)});
}
/** Active plan: "trial" | "premium" | "ultra" | "super_premium" | null */
function getUserPlan(userId) {
  const entry = getPlanEntry(userId);
  if (!entry) return null;
  const plan = PLAN.normalizePlan(entry.plan || "premium");
  return plan === 'free' ? null : plan;
}
function isPremium(userId) { return getUserPlan(userId) != null; }
function isUltra(userId) { return PLAN.rank(getUserPlan(userId)) >= PLAN.rank('ultra'); }
function scriptLimitFor(userId) { return PLAN.limitsFor(getUserPlan(userId)).scripts; }
function panelLimitFor(userId) { return PLAN.limitsFor(getUserPlan(userId)).panels; }
function planQuotaLabel(value) { return Number.isFinite(value) ? String(value) : '∞'; }

function readObfUsage() { return readJSON(OBF_USAGE_FILE, {}); }
function writeObfUsage(data) { return writeJSON(OBF_USAGE_FILE, data); }
function readObfBuilds() { return readJSON(OBF_BUILDS_FILE, {}); }
function writeObfBuilds(data) { return writeJSON(OBF_BUILDS_FILE, data); }

// The legacy registry retains prior offline/history records. New online OBF
// artifacts live in their own SQL table and use the shared delivery/lease path.
const OBF_MODES = ['kingmor'];
function normObfMode(mode) {
  const value = String(mode == null || mode === '' ? 'kingmor' : mode).trim().toLowerCase();
  return ['kingmor', 'v13', 'obf kingmor'].includes(value) ? 'kingmor' : null;
}
// Delivery mode is separate from access control. Only an explicit, committed
// none marker permits plaintext delivery; old/unmarked plaintext still rebuilds.
function isPlainDelivery(script) {
  return script?.protected === true && script.obfuscated === false && script.obfMode === 'none' && script.obfEngine === 'none';
}
function deliveryMode(body, fallback = 'kingmor') {
  const value = body.obfMode ?? (body.obfuscate === false ? 'none' : body.obfuscate === true ? 'kingmor' : fallback);
  return ['none', 'false', '0'].includes(String(value).trim().toLowerCase()) ? 'none' : normObfMode(value);
}
async function buildDelivery(source, mode, scriptId, macro, response) {
  if (mode === 'none') return {lua: source, meta: {engine: 'none', macro: null}};
  return protectScriptIsolated(source, mode, scriptId, macro, response);
}
// Historical standalone registry sessions only; no new paid-only engine.
function legacyPaidObfPlan(plan) { return PLAN.rank(plan) > 0; }
// Same hash as the compiled auth gate (portable, no bit library required).
function obfDigest(secret, text) {
  let h = 7;
  const s = String(secret || "") + "|" + String(text || "");
  for (let i = 0; i < s.length; i++) h = (h * 131 + s.charCodeAt(i)) % 16000057;
  return h;
}
const obfSessions = new Map();
const OBF_SESSION_TTL_MS = 10 * 60 * 1000;
const obfSessionRate = new Map();
function obfSessionAllowed(key, limit, windowMs) {
  const now = Date.now();
  const entry = obfSessionRate.get(key);
  if (!entry || now > entry.reset) {
    obfSessionRate.set(key, { count: 1, reset: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= limit;
}
function pruneObfSessions() {
  const now = Date.now();
  for (const [token, entry] of obfSessions) if (entry.exp <= now) obfSessions.delete(token);
  for (const [key, entry] of obfSessionRate) if (now > entry.reset) obfSessionRate.delete(key);
}
function obfLimitFor(userId) {
  const plan = getUserPlan(userId);
  if (plan === "super_premium") return Infinity;
  if (plan === "ultra") return OBF_LIMIT.ultra;
  if (plan === "premium") return OBF_LIMIT.premium;
  return OBF_LIMIT.free;
}
function planLabel(userId) {
  const plan = getUserPlan(userId);
  if (plan === "super_premium") return "Super Premium";
  if (plan === "ultra") return "Ultra";
  if (plan === "trial") return "Trial";
  if (plan === "premium") return "Premium";
  return "Free";
}
/** Short badge text: Ultra | Premium | Trial | Free. */
function planBadgeText(userId) { return PLAN.planBadge(getUserPlan(userId)); }

function readTeams() { return readJSON(TEAMS_FILE, {}); }
function writeTeams(data) { return writeJSON(TEAMS_FILE, data); }

function getTeamsForUser(userId) {
  const uid = String(userId);
  const all = readTeams();
  const out = [];
  for (const id of Object.keys(all)) {
    const t = all[id];
    if (!t) continue;
    const members = Array.isArray(t.members) ? t.members.map(String) : [];
    if (String(t.ownerId) === uid || members.includes(uid)) out.push(t);
  }
  return out;
}

function userCanAccessScript(userId, script) {
  if (!script) return false;
  const uid = String(userId);
  if (String(script.ownerId) === uid || isAdminId(uid)) return true;
  if (!script.teamId) return false;
  const teams = readTeams();
  const t = teams[String(script.teamId)];
  if (!t) return false;
  const members = Array.isArray(t.members) ? t.members.map(String) : [];
  return String(t.ownerId) === uid || members.includes(uid);
}


function getObfUsed(userId) {
  const u = readObfUsage()[String(userId)];
  return u && typeof u.count === "number" ? u.count : 0;
}
function incObfUsed(userId) {
  const all = readObfUsage();
  const id = String(userId);
  const cur = all[id] || { count: 0 };
  cur.count = (cur.count || 0) + 1;
  cur.lastAt = new Date().toISOString();
  all[id] = cur;
  writeObfUsage(all);
  return cur.count;
}
function generateId() {
  return crypto.randomBytes(7).toString("hex");
}
function normalizeKey(k) {
  return String(k || "").toLowerCase().trim();
}
function findKeyRecord(allKeys, providedKey, scriptId) {
  const nk = normalizeKey(providedKey);
  const sid = String(scriptId || "");
  return (allKeys || []).find(k =>
    normalizeKey(k.key) === nk && String(k.scriptId || "") === sid
  ) || null;
}

// References are keyed, script-scoped hashes, never the key or HWID itself.
// They let a short-lived delivery grant be revalidated without copying a key
// into the loader, the token body, or every individual part URL.
function deliveryReference(secret, kind, scriptId, value) {
  return crypto.createHmac("sha256", String(secret))
    .update(JSON.stringify(["kingmor-delivery-ref-v1", kind, String(scriptId), String(value)]))
    .digest("hex");
}
function keyReference(secret, scriptId, key) {
  return deliveryReference(secret, "key", scriptId, normalizeKey(key));
}
function hwidReference(secret, scriptId, hwid) {
  return deliveryReference(secret, "hwid", scriptId, String(hwid));
}
function findKeyByReference(keys, secret, scriptId, reference) {
  if (!/^[0-9a-f]{64}$/.test(String(reference || ""))) return null;
  return (keys || []).find(k => String(k.scriptId || "") === String(scriptId) &&
    keyReference(secret, scriptId, k.key) === reference) || null;
}
function keyIsExpired(keyData) {
  if (!keyData || !keyData.expiry) return false;
  const expiry = new Date(keyData.expiry).getTime();
  return !Number.isFinite(expiry) || expiry <= Date.now();
}
function boundHwids(keyData) {
  const values = Array.isArray(keyData?.hwids) ? keyData.hwids.map(String) : [];
  if (keyData?.hwid && !values.includes(String(keyData.hwid))) values.push(String(keyData.hwid));
  return values;
}
function hwidEpoch(keyData) {
  return String(keyData?.hwidGeneration || keyData?.lastHwidReset || "");
}
function freeModeFor(botConfig, scriptId) {
  return ACCESS.isFree(botConfig, String(scriptId));
}

// Encode internal messages and identifiers as UTF-8 bytes. This hides literals
// from a static scan; it cannot make messages secret from the executing client.
function luaByteString(value) {
  const bytes = Array.from(Buffer.from(String(value == null ? "" : value), "utf8"));
  if (!bytes.length) return '""';
  const parts = [];
  for (let i = 0; i < bytes.length; i += 64) parts.push(`string.char(${bytes.slice(i, i + 64).join(",")})`);
  return parts.length === 1 ? parts[0] : `(${parts.join("..")})`;
}

async function upsertDiscordUser(discordUser) {
  const avatar = discordUser.avatar
    ? `https://cdn.discordapp.com/avatars/${discordUser.id}/${discordUser.avatar}.png`
    : `https://cdn.discordapp.com/embed/avatars/0.png`;

  const globalName = typeof discordUser.global_name === 'string' ? discordUser.global_name : null;
  await pool.query(
    `INSERT INTO users (discord_id, username, global_name, avatar, first_login, last_login, updated_at)
     VALUES ($1, $2, $3, $4, NOW(), NOW(), NOW())
     ON CONFLICT (discord_id) DO UPDATE
     SET username = EXCLUDED.username,
         global_name = EXCLUDED.global_name,
         avatar = EXCLUDED.avatar,
         last_login = NOW(),
         updated_at = NOW()`,
    [String(discordUser.id), String(discordUser.username || "Unknown"), globalName, avatar]
  );

  const row = await pool.query(
    `SELECT selected_bot FROM users WHERE discord_id = $1`,
    [String(discordUser.id)]
  );
  const selectedBot = restoredBotId(row.rows[0]?.selected_bot);

  return {
    id: String(discordUser.id),
    username: discordUser.username,
    globalName,
    avatar,
    selectedBot,
  };
}

async function initPostgres() {
  databaseReady = false;
  const client = await getDatabaseClient();
  try {
    await client.query("SELECT 1");
    await client.query(`
      CREATE TABLE IF NOT EXISTS app_store (
        key TEXT PRIMARY KEY,
        value JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`
      CREATE TABLE IF NOT EXISTS script_sources (
        script_id TEXT PRIMARY KEY,
        protected_source TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    // Revoked keys may not be resurrected by another bot's stale full-store
    // snapshot. Only keyed references, never the raw keys, are retained.
    await client.query(`
      CREATE TABLE IF NOT EXISTS delivery_revoked_keys (
        key_ref TEXT PRIMARY KEY,
        revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    // A deleted ID must stay dead even if a legacy replica/bot later writes a
    // stale full scripts snapshot. Tombstones contain no source/key material.
    await client.query(`CREATE TABLE IF NOT EXISTS delivery_revoked_scripts (
      script_id TEXT PRIMARY KEY, revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    // protected_source = delivered source (an obfuscated build or explicit No Obfuscate).
    // raw_source = the owner's encrypted editing original. Compiled delivery
    // never serves it; explicit No Obfuscate intentionally delivers a readable copy.
    await client.query(`ALTER TABLE script_sources ADD COLUMN IF NOT EXISTS raw_source TEXT`);
    await client.query(`
      CREATE TABLE IF NOT EXISTS script_versions (
        version_id TEXT PRIMARY KEY,
        script_id TEXT NOT NULL REFERENCES script_sources(script_id) ON DELETE CASCADE,
        owner_id TEXT NOT NULL,
        protected_source TEXT NOT NULL,
        raw_source TEXT,
        obf_mode TEXT,
        obf_engine TEXT,
        obf_macro TEXT,
        guard_version INTEGER,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE script_versions ADD COLUMN IF NOT EXISTS obf_engine TEXT`);
    await client.query(`CREATE INDEX IF NOT EXISTS script_versions_owner_script_idx ON script_versions (owner_id, script_id, created_at DESC)`);
    // Admin backups and the platform addition are separate from paid owner
    // history and from every owner's original/build. Migration is idempotent.
    await client.query(ADMIN_SOURCE.SCHEMA);
    await client.query(ADDON.SCHEMA);
    await client.query(OBF_ARTIFACTS.SCHEMA);
    // Idempotency records for bulk compensation; never store key material.
    await client.query(`CREATE TABLE IF NOT EXISTS guild_access_operations (
      operation_id TEXT PRIMARY KEY, guild_id TEXT NOT NULL, script_id TEXT NOT NULL,
      actor_id TEXT NOT NULL, duration_ms BIGINT NOT NULL, result JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS workspace_projects (
      project_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, name TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS workspace_projects_owner_idx ON workspace_projects (owner_id, created_at)`);
    await client.query(`CREATE TABLE IF NOT EXISTS workspace_project_scripts (
      project_id TEXT NOT NULL REFERENCES workspace_projects(project_id) ON DELETE CASCADE,
      script_id TEXT NOT NULL, PRIMARY KEY (project_id, script_id)
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS developer_tokens (
      token_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, label TEXT NOT NULL,
      digest TEXT NOT NULL, scopes JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS developer_tokens_owner_idx ON developer_tokens (owner_id, created_at)`);
    await client.query(`CREATE TABLE IF NOT EXISTS workspace_metrics (
      owner_id TEXT NOT NULL, script_id TEXT NOT NULL, day DATE NOT NULL,
      action TEXT NOT NULL, count BIGINT NOT NULL DEFAULT 0,
      PRIMARY KEY(owner_id, script_id, day, action)
    )`);
    await client.query(`CREATE TABLE IF NOT EXISTS workspace_audit (
      event_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, script_id TEXT NOT NULL,
      action TEXT NOT NULL, actor_type TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await client.query(`CREATE INDEX IF NOT EXISTS workspace_audit_owner_time_idx ON workspace_audit (owner_id, created_at DESC)`);
    await client.query(STUDIO.SCHEMA);

    // Persistent Discord users: login/account data lives in PostgreSQL.
    await client.query(`
      CREATE TABLE IF NOT EXISTS users (
        discord_id TEXT PRIMARY KEY,
        username TEXT NOT NULL,
        global_name TEXT,
        avatar TEXT,
        selected_bot TEXT,
        first_login TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        last_login TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS selected_bot TEXT`);
    await client.query(`ALTER TABLE users ADD COLUMN IF NOT EXISTS global_name TEXT`);

    // Persistent express-session data: Discord login survives Railway restarts/deploys.
    await client.query(`
      CREATE TABLE IF NOT EXISTS user_sessions (
        sid TEXT PRIMARY KEY,
        sess JSONB NOT NULL,
        expire TIMESTAMPTZ NOT NULL
      )
    `);
    await client.query(`CREATE INDEX IF NOT EXISTS user_sessions_expire_idx ON user_sessions (expire)`);
    await client.query(`DELETE FROM user_sessions WHERE expire <= NOW()`);

    const loadedStore = {};
    for (const [key, file] of [
      ["scripts", DB_FILE],
      ["keys", KEYS_FILE],
      ["botconfig", BOT_CONFIG_FILE],
      ["guilds", GUILDS_FILE],
      ["premium", PREMIUM_FILE],
      ["premium_keys", PREMIUM_KEYS_FILE],
      ["hwid_cooldowns", HWID_COOLDOWN_FILE],
      ["obf_usage", OBF_USAGE_FILE],
      ["obf_builds", OBF_BUILDS_FILE],
      ["teams", TEAMS_FILE],
      ["blacklist", BLACKLIST_FILE],
      ["bot_stats", BOT_STATS_FILE],
      ["settings", SETTINGS_FILE],
      ["key_shares", KEY_SHARES_FILE],
      ["notifications", NOTIFICATIONS_FILE],
      ["staff_seen", STAFF_SEEN_FILE],
      ["renewal_reminders", RENEWAL_FILE],
    ]) {
      const result = await client.query("SELECT value FROM app_store WHERE key = $1", [key]);
      if (result.rowCount) {
        loadedStore[key] = unsealStoreValue(key, result.rows[0].value);
      } else {
        let value = STORE_DEFAULTS[key];
        try {
          if (fs.existsSync(file)) value = JSON.parse(fs.readFileSync(file, "utf8"));
        } catch (e) {
          console.warn(`Could not migrate ${file}:`, e.message);
        }
        // Another replica may be initializing simultaneously. Never replace an
        // existing store with this replica's defaults or local migration file.
        const inserted = await client.query(
          `INSERT INTO app_store (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
           ON CONFLICT (key) DO NOTHING RETURNING value`,
          [key, JSON.stringify(sealStoreValue(key, value))]
        );
        if (inserted.rowCount) loadedStore[key] = unsealStoreValue(key, inserted.rows[0].value);
        else {
          const existing = await client.query("SELECT value FROM app_store WHERE key = $1", [key]);
          if (!existing.rowCount) throw new Error(`Store ${key} unavailable during initialization`);
          loadedStore[key] = unsealStoreValue(key, existing.rows[0].value);
        }
      }
    }

    // Old replicas may have written a stale snapshot after deletion. Do not
    // expose those IDs or migrate any leftover local Lua file back to storage.
    const revokedScripts = await client.query('SELECT script_id FROM delivery_revoked_scripts');
    const revokedIds = new Set(revokedScripts.rows.map(row => String(row.script_id)));
    if (Array.isArray(loadedStore.scripts)) loadedStore.scripts = loadedStore.scripts.filter(script => !revokedIds.has(String(script.id)));

    // Do not fetch all raw and protected scripts on boot: a large database can
    // otherwise exhaust the web/DB memory before readiness. Load bodies on demand.
    const sourceRows = await client.query("SELECT script_id FROM script_sources");
    const sourceIds = new Set(sourceRows.rows.map(row => String(row.script_id)));

    // Migrate old protected Lua files into PostgreSQL once.
    const scripts = Array.isArray(loadedStore.scripts) ? loadedStore.scripts : [];
    let scriptsChanged = false;
    for (const script of scripts) {
      const id = String(script.id || "");
      if (!id || sourceIds.has(id)) continue;
      const filepath = path.join(SCRIPTS_DIR, script.filename || `${id}.lua`);
      if (!fs.existsSync(filepath)) continue;
      const protectedSource = fs.readFileSync(filepath, "utf8");
      const inserted = await client.query(
        `INSERT INTO script_sources (script_id, protected_source, updated_at)
         VALUES ($1, $2, NOW()) ON CONFLICT (script_id) DO NOTHING RETURNING script_id`,
        [id, protectedSource]
      );
      if (inserted.rowCount) scriptsChanged = true;
    }

    if (scriptsChanged) {
      console.log("Existing script source files migrated to PostgreSQL.");
    }

    // Publish only a complete snapshot; a failed retry must not expose partial
    // state. Drop old per-replica source caches after reconnecting.
    for (const [key, value] of Object.entries(loadedStore)) memoryStore[key] = value;
    sourceMutationEpoch++;
    deliveryKeyCache.clear();
    deliverySourceCache.clear();
    deliveryB64Cache.clear();
    platformAddonCache.clear();
    databaseReady = true;
    console.log("PostgreSQL connected and data store initialized.");
  } finally {
    client.release();
  }
}

/**
 * protectedSource is what the loader ships; No Obfuscate is explicitly marked in metadata.
 * rawSource (optional) is the owner's separately encrypted editing original.
 * Explicit No Obfuscate puts the same readable text in the delivery envelope.
 */
async function saveScriptSource(scriptId, protectedSource, rawSource) {
  const id = String(scriptId);
  try {
    await pool.query(
      `INSERT INTO script_sources (script_id, protected_source, raw_source, updated_at)
       VALUES ($1, $2, $3, NOW())
       ON CONFLICT (script_id)
       DO UPDATE SET protected_source = EXCLUDED.protected_source,
                     raw_source = COALESCE(EXCLUDED.raw_source, script_sources.raw_source),
                     updated_at = NOW()`,
      [id, protectedSource, rawSource != null ? rawSource : null]
    );
  } catch (e) {
    console.error("PostgreSQL script source write failed:", e.message);
    throw e;
  }
  sourceMutationEpoch++;
  deliverySourceCache.delete(id);
}

// Deleting a script also removes its history and project memberships. Revoke
// only this script's keys: other script entries of a project key remain valid.
// The transaction prevents a partial delete or an invisible project member.
async function deleteOwnedScript(ownerId, scriptId, guildId) {
  const operation = dbWriteQueue.then(async () => {
    const id = String(scriptId), owner = String(ownerId);
    const previousScripts = memoryStore.scripts, previousKeys = memoryStore.keys;
    const scriptsSnapshot = JSON.stringify(previousScripts), keysSnapshot = JSON.stringify(previousKeys);
    const previousConfig = memoryStore.botconfig, configSnapshot = JSON.stringify(previousConfig);
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const sr = await client.query("SELECT value FROM app_store WHERE key = 'scripts' FOR UPDATE");
      const scripts = sr.rows[0]?.value;
      if (!Array.isArray(scripts)) throw new Error('Script store unavailable');
      const index = scripts.findIndex(s => String(s.id) === id);
      if (index < 0) { const e = new Error('Script not found'); e.code = 'NOT_FOUND'; throw e; }
      const script = scripts[index];
      if (String(script.ownerId) !== owner) { const e = new Error('Forbidden'); e.code = 'FORBIDDEN'; throw e; }
      const row = await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR UPDATE");
      const config = unsealStoreValue('botconfig', row.rows[0]?.value);
      if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Panel configuration unavailable');
      if (guildId && !GUILD_SCOPE.isInGuild(script, guildId, config)) throw Object.assign(Error('Forbidden'), { code: 'FORBIDDEN' });
      for (const guild of Object.values(config)) {
        removeGuildPanelRecord(guild, id);
        if (guild?.buyerRoles) delete guild.buyerRoles[id];
      }
      await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='botconfig'", [JSON.stringify(sealStoreValue('botconfig', config))]);
      const kr = await client.query("SELECT value FROM app_store WHERE key = 'keys' FOR UPDATE");
      const keys = unsealStoreValue('keys', kr.rows[0]?.value);
      if (!Array.isArray(keys)) throw new Error('Key store unavailable');
      const removedKeys = keys.filter(k => String(k.scriptId) === id);
      const remainingKeys = keys.filter(k => String(k.scriptId) !== id);
      if (removedKeys.length) {
        const refs = removedKeys.map(k => keyReference(API_SECRET, id, k.key));
        await client.query(`INSERT INTO delivery_revoked_keys (key_ref)
          SELECT UNNEST($1::text[]) ON CONFLICT (key_ref) DO UPDATE SET revoked_at = NOW()`, [refs]);
        await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='keys'", [JSON.stringify(sealStoreValue('keys', remainingKeys))]);
      }
      await client.query(`INSERT INTO delivery_revoked_scripts (script_id) VALUES ($1)
        ON CONFLICT (script_id) DO NOTHING`, [id]);
      await client.query('DELETE FROM workspace_project_scripts WHERE script_id=$1', [id]);
      // Explicit deletion also covers legacy schemas that lack the FK cascade.
      await client.query('DELETE FROM script_versions WHERE script_id=$1', [id]);
      await client.query('DELETE FROM script_sources WHERE script_id=$1', [id]);
      scripts.splice(index, 1);
      await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.scripts === previousScripts && JSON.stringify(previousScripts) === scriptsSnapshot) memoryStore.scripts = scripts;
      if (memoryStore.keys === previousKeys && JSON.stringify(previousKeys) === keysSnapshot) memoryStore.keys = remainingKeys;
      if (memoryStore.botconfig === previousConfig && JSON.stringify(previousConfig) === configSnapshot) memoryStore.botconfig = config;
      sourceMutationEpoch++;
      invalidateScriptDelivery(id);
      return script;
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(e => console.error('Script deletion failed:', e.message));
  return operation;
}

// ==================== SOURCE PROTECTION AT REST ====================
// KM2 uses authenticated encryption with a fresh nonce for every write. The
// master secret never leaves the server. KM1 and historical plaintext remain
// readable for compatibility; existing rows are upgraded separately.
function deriveScriptKey(scriptId) {
  return crypto.createHmac("sha256", String(API_SECRET || "kingmor")).update(String(scriptId)).digest();
}

/**
 * Deterministic seed for obfuscateLua(), derived from scriptId + API_SECRET.
 * Needed so large scripts delivered in multiple HTTP parts (pack mode) can be
 * re-obfuscated IDENTICALLY on each separate part request / Railway replica —
 * obfuscateLua is normally random per call, which breaks multi-part reassembly.
 */
function deriveObfSeed(scriptId) {
  return crypto.createHmac("sha256", String(API_SECRET || "kingmor")).update("obf:" + String(scriptId)).digest();
}

function xorScramble(buf, keyBuf) {
  const out = Buffer.allocUnsafe(buf.length);
  const kl = keyBuf.length;
  for (let i = 0; i < buf.length; i++) {
    const ki = keyBuf[i % kl];
    const drift = ((i * 131 + Math.floor(i / kl)) % 256);
    out[i] = buf[i] ^ ki ^ drift;
  }
  return out;
}

function sourceEncryptionKey(scriptId) {
  return crypto.createHmac("sha256", API_SECRET)
    .update("kingmor-source-at-rest-v2\0").update(String(scriptId)).digest();
}

/** Encrypt source at rest. The script ID is authenticated to prevent swapping rows. */
function protectSource(plain, scriptId) {
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", sourceEncryptionKey(scriptId), nonce);
  cipher.setAAD(Buffer.from("KM2\0" + String(scriptId), "utf8"));
  const encrypted = Buffer.concat([cipher.update(String(plain), "utf8"), cipher.final()]);
  return "KM2:" + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString("base64url");
}

/** Read authenticated KM2, or historical KM1/plaintext without altering it. */
function unprotectSource(stored, scriptId) {
  if (stored == null) return "";
  const s = String(stored);
  if (s.startsWith("KM2:")) {
    try {
      const encoded = s.slice(4);
      if (!/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error("Malformed source");
      const raw = Buffer.from(encoded, "base64url");
      if (raw.length < 28 || raw.toString("base64url") !== encoded) throw new Error("Malformed source");
      const decipher = crypto.createDecipheriv("aes-256-gcm", sourceEncryptionKey(scriptId), raw.subarray(0, 12));
      decipher.setAAD(Buffer.from("KM2\0" + String(scriptId), "utf8"));
      decipher.setAuthTag(raw.subarray(12, 28));
      return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString("utf8");
    } catch {
      // Never treat a damaged or wrong-key ciphertext as Lua or return garbage.
      throw new Error("Source authentication failed");
    }
  }
  if (!s.startsWith("KM1:")) return s; // legacy plaintext uploads
  const enc = Buffer.from(s.slice(4), "base64");
  return xorScramble(enc, deriveScriptKey(scriptId)).toString("utf8");
}

// Paid edits and restores keep the old build and original in an authenticated
// envelope, and publish source + metadata in one transaction. Never trim a
// downgraded account's saved versions automatically.
async function publishScriptWithHistory(ownerId, scriptId, next, restoreId = null, response = null) {
  let restoreSnapshot;
  if (restoreId) {
    if (!await ownedScriptCommitted(ownerId, scriptId)) throw Object.assign(new Error("Script not found"), {code: "NOT_FOUND"});
    if (await userPlanCommitted(ownerId) === 'free') throw Object.assign(new Error("Paid plan required"), {code: "PLAN"});
    const result = await pool.query("SELECT * FROM script_versions WHERE version_id=$1 AND script_id=$2 AND owner_id=$3", [restoreId, scriptId, ownerId]);
    restoreSnapshot = result.rows[0];
    if (!restoreSnapshot) throw Object.assign(new Error("Version not found"), {code: "NOT_FOUND"});
    // Authenticate the historical envelope, but never republish a retired VM.
    // Compile outside the write transaction so a large restore holds no DB
    // locks. Recheck the immutable version and plan before the atomic publish.
    unprotectSource(restoreSnapshot.protected_source, scriptId);
    const raw = restoreSnapshot.raw_source == null ? '' : unprotectSource(restoreSnapshot.raw_source, scriptId);
    if (!raw.trim()) throw Object.assign(new Error("Original required for restore"), {code: "KM_RESTORE_SOURCE_REQUIRED"});
    const mode = restoreSnapshot.obf_mode === 'none' && restoreSnapshot.obf_engine === 'none' ? 'none' : 'kingmor';
    const built = await buildDelivery(raw, mode, scriptId, 'kingmor', response);
    next = {
      protectedSource: protectSource(built.lua, scriptId), rawSource: protectSource(raw, scriptId),
      obfMode: mode, obfEngine: built.meta.engine, obfMacro: mode === 'none' ? null : 'kingmor', guardVersion: GUARD_POLICY_VERSION,
    };
  }
  const operation = dbWriteQueue.then(async () => {
    const previousCache = memoryStore.scripts;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const rows = await client.query("SELECT value FROM app_store WHERE key = 'scripts' FOR UPDATE");
      const scripts = rows.rows[0]?.value;
      if (!Array.isArray(scripts)) throw new Error("Script store unavailable");
      const script = scripts.find(s => String(s.id) === String(scriptId));
      if (!script || String(script.ownerId) !== String(ownerId)) { const e = new Error("Script not found"); e.code = "NOT_FOUND"; throw e; }
      const premiumRows = await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE");
      if (!premiumRows.rows[0]?.value) throw new Error("Plan store unavailable");
      const currentPlan = projectPlanFromStore(premiumRows.rows[0].value, ownerId);
      if (currentPlan === 'free') { const e = new Error("Version history requires an active paid plan"); e.code = "PLAN"; throw e; }
      const sourceRows = await client.query("SELECT protected_source, raw_source FROM script_sources WHERE script_id=$1 FOR UPDATE", [scriptId]);
      const current = sourceRows.rows[0];
      if (!current) { const e = new Error("Source missing"); e.code = "NOT_FOUND"; throw e; }
      if (restoreId) {
        const result = await client.query("SELECT * FROM script_versions WHERE version_id=$1 AND script_id=$2 AND owner_id=$3", [restoreId, scriptId, ownerId]);
        const version = result.rows[0];
        if (!version) { const e = new Error("Version not found"); e.code = "NOT_FOUND"; throw e; }
        if (version.protected_source !== restoreSnapshot.protected_source || version.raw_source !== restoreSnapshot.raw_source) {
          throw Object.assign(new Error("Version changed during compilation"), {code: "KM_RESTORE_CHANGED"});
        }
      }
      if (script.protected && (script.obfuscated || isPlainDelivery(script))) {
        const count = await client.query("SELECT COUNT(*)::int AS count FROM script_versions WHERE script_id=$1 AND owner_id=$2", [scriptId, ownerId]);
        const limit = currentPlan === 'super_premium' ? Infinity : currentPlan === 'ultra' ? 50 : 10;
        if (Number(count.rows[0].count) >= limit) {
          const e = new Error("Version history is full; delete a version first"); e.code = "HISTORY_FULL"; throw e;
        }
        const oldProtected = protectSource(unprotectSource(current.protected_source, scriptId), scriptId);
        const oldRaw = current.raw_source == null ? null : protectSource(unprotectSource(current.raw_source, scriptId), scriptId);
        await client.query(`INSERT INTO script_versions
          (version_id, script_id, owner_id, protected_source, raw_source, obf_mode, obf_engine, obf_macro, guard_version)
          VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
          [crypto.randomBytes(16).toString("hex"), scriptId, ownerId, oldProtected, oldRaw,
            script.obfMode || null, script.obfEngine || null, script.obfMacro || null, script.guardVersion || null]);
      }
      await client.query("UPDATE script_sources SET protected_source=$2, raw_source=$3, updated_at=GREATEST(NOW(), updated_at + INTERVAL '1 microsecond') WHERE script_id=$1",
        [scriptId, next.protectedSource, next.rawSource]);
      if (next.name !== undefined) script.name = next.name;
      script.protected = true; script.obfuscated = next.obfMode !== 'none';
      script.obfMode = next.obfMode || "kingmor"; script.obfEngine = next.obfEngine || null; script.obfMacro = next.obfMacro || null;
      script.guardVersion = next.guardVersion || 0; script.updatedAt = new Date().toISOString();
      await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      await client.query("COMMIT"); committed = true;
      if (memoryStore.scripts === previousCache) memoryStore.scripts = scripts;
      sourceMutationEpoch++; deliverySourceCache.delete(String(scriptId));
      return script;
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("Script version update failed:", err.message));
  return operation;
}

// Free edits have no version history, but source and metadata still have to
// commit together. Existing over-quota scripts remain editable.
async function publishFreeScript(ownerId, scriptId, next) {
  const operation = dbWriteQueue.then(async () => {
    const previous = memoryStore.scripts, snapshot = JSON.stringify(previous);
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      const sr = await client.query("SELECT value FROM app_store WHERE key = 'scripts' FOR UPDATE");
      const pr = await client.query("SELECT value FROM app_store WHERE key = $1 FOR SHARE", ['premium']);
      const scripts = sr.rows[0]?.value, plans = pr.rows[0]?.value;
      if (!Array.isArray(scripts) || !plans || typeof plans !== 'object' || Array.isArray(plans)) throw new Error('Script store unavailable');
      const script = scripts.find(s => String(s.id) === String(scriptId) && String(s.ownerId) === String(ownerId));
      if (!script) { const e = new Error('Script not found'); e.code = 'NOT_FOUND'; throw e; }
      if (projectPlanFromStore(plans, ownerId) !== 'free') { const e = new Error('Plan changed'); e.code = 'PLAN'; throw e; }
      await client.query(`INSERT INTO script_sources (script_id, protected_source, raw_source)
        VALUES ($1,$2,$3) ON CONFLICT (script_id) DO UPDATE SET
        protected_source=EXCLUDED.protected_source, raw_source=EXCLUDED.raw_source,
        updated_at=GREATEST(NOW(), script_sources.updated_at + INTERVAL '1 microsecond')`,
        [scriptId, next.protectedSource, next.rawSource]);
      if (next.name !== undefined) script.name = next.name;
      script.protected = true; script.obfuscated = next.obfMode !== 'none'; script.obfMode = next.obfMode;
      script.obfEngine = next.obfEngine; script.obfMacro = next.obfMacro;
      script.guardVersion = next.guardVersion; script.updatedAt = new Date().toISOString();
      await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.scripts === previous && JSON.stringify(previous) === snapshot) memoryStore.scripts = scripts;
      sourceMutationEpoch++; deliverySourceCache.delete(String(scriptId));
      return script;
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => { if (!['NOT_FOUND', 'PLAN'].includes(err.code)) console.error('Free script edit failed:', err.message); });
  return operation;
}

// Explicit, resumable conversion for existing plaintext/KM1 rows. Stop all old
// replicas and take a backup before running it: they cannot read KM2 or sealed
// stores, and KM1 has no authentication to detect an incorrect API_SECRET.
async function migrateSensitiveStorage() {
  const counts = { stores: 0, sources: 0, raced: 0 };
  for (const name of SEALED_STORE_NAMES) {
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT value FROM app_store WHERE key = $1 FOR UPDATE", [name]);
      const value = result.rows[0]?.value;
      if (result.rowCount && !(value && typeof value === "object" && !Array.isArray(value) &&
          Object.prototype.hasOwnProperty.call(value, SEALED_STORE_FIELD))) {
        await client.query("UPDATE app_store SET value = $2::jsonb, updated_at = NOW() WHERE key = $1",
          [name, JSON.stringify(sealStoreValue(name, value))]);
        counts.stores++;
      } else if (result.rowCount) {
        unsealStoreValue(name, value); // fail closed if the existing envelope is damaged or the secret is wrong
      }
      await client.query("COMMIT");
      committed = true;
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  }
  let lastId = null;
  for (;;) {
    const result = await pool.query(
      `SELECT script_id, protected_source, raw_source FROM script_sources
       WHERE ($1::text IS NULL OR script_id > $1) ORDER BY script_id LIMIT 1`, [lastId]);
    if (!result.rowCount) break;
    const row = result.rows[0];
    lastId = String(row.script_id);
    const protectedLegacy = row.protected_source != null && !String(row.protected_source).startsWith("KM2:");
    const rawLegacy = row.raw_source != null && !String(row.raw_source).startsWith("KM2:");
    if (!protectedLegacy && !rawLegacy) continue;
    const protectedSource = protectedLegacy ? protectSource(unprotectSource(row.protected_source, lastId), lastId) : row.protected_source;
    const rawSource = rawLegacy ? protectSource(unprotectSource(row.raw_source, lastId), lastId) : row.raw_source;
    // Preserve updated_at: the content did not change. Compare both old values
    // so an upload or protected rebuild racing this conversion wins instead.
    const updated = await pool.query(
      `UPDATE script_sources SET protected_source=$2, raw_source=$3
       WHERE script_id=$1 AND protected_source IS NOT DISTINCT FROM $4::text
         AND raw_source IS NOT DISTINCT FROM $5::text`,
      [lastId, protectedSource, rawSource, row.protected_source, row.raw_source]);
    if (updated.rowCount) counts.sources++;
    else counts.raced++;
  }
  return counts;
}

// A replica's in-memory store is not an authorization authority: another
// replica or the bot can revoke a key, reset a HWID, or disable a script. Read
// the committed state for each delivery request and fail closed on DB errors.
const DELIVERY_KEY_CACHE_BYTES = 4 * 1024 * 1024;
const DELIVERY_KEY_CACHE_TTL_MS = 30_000;
const MAX_DELIVERY_KEY_WAITERS = 128;
const deliveryKeyCache = new Map();
const deliveryKeyPruneTimer = setInterval(() => {
  const now = Date.now();
  for (const [id, entry] of deliveryKeyCache) if (entry.expires <= now) deliveryKeyCache.delete(id);
}, DELIVERY_KEY_CACHE_TTL_MS);
deliveryKeyPruneTimer.unref?.();
let deliveryKeySnapshotInFlight = null;
let deliveryKeyWaiters = 0;
// xmin changes on every committed row update, including legacy writers that
// omit updated_at. The nonce also distinguishes new sealed values; the short
// TTL bounds exposure to exceptional transaction-ID wrap/freeze scenarios.
const KEY_REVISION_SQL = `xmin::text || ':' || EXTRACT(EPOCH FROM updated_at)::text || ':' ||
  COALESCE(LEFT(value->>'_kingmor_sealed_v2', 22), '')`;

function loadDeliveryKeySnapshot() {
  if (deliveryKeySnapshotInFlight) return deliveryKeySnapshotInFlight;
  const job = pool.query(`/* km_delivery_keys_snapshot */
    SELECT ${KEY_REVISION_SQL} AS revision, value FROM app_store WHERE key = 'keys'`).then(result => {
    const row = result.rows[0];
    const keys = unsealStoreValue("keys", row?.value);
    if (!row?.revision || !Array.isArray(keys)) throw new Error("Key store unavailable");
    return { revision: String(row.revision), keys, byScript: new Map() };
  });
  deliveryKeySnapshotInFlight = job;
  job.then(() => { if (deliveryKeySnapshotInFlight === job) deliveryKeySnapshotInFlight = null; },
    () => { if (deliveryKeySnapshotInFlight === job) deliveryKeySnapshotInFlight = null; });
  return job;
}

async function deliveryKeysFor(scriptId, revision) {
  const id = String(scriptId);
  const hit = deliveryKeyCache.get(id);
  if (hit && hit.revision === revision && hit.expires > Date.now()) {
    deliveryKeyCache.delete(id);
    deliveryKeyCache.set(id, hit);
    return hit.keys;
  }
  if (hit) deliveryKeyCache.delete(id);
  if (deliveryKeyWaiters >= MAX_DELIVERY_KEY_WAITERS) throw new Error("Key delivery busy");
  deliveryKeyWaiters++;
  try {
    const snapshot = await loadDeliveryKeySnapshot();
    // The row changed between the state and key queries. The caller retries
    // both, rather than combining authorization from different snapshots.
    if (snapshot.revision !== revision) return null;
    const loaded = deliveryKeyCache.get(id);
    if (loaded && loaded.revision === revision && loaded.expires > Date.now()) return loaded.keys;
    let keys = snapshot.byScript.get(id);
    if (!keys) {
      keys = snapshot.keys.filter(k => String(k?.scriptId || "") === id);
      snapshot.byScript.set(id, keys);
    }
    // Include conservative per-object overhead, not just UTF-8 string bytes.
    const bytes = Buffer.byteLength(JSON.stringify(keys), "utf8") * 3 + keys.length * 128;
    cacheBounded(deliveryKeyCache, id, { revision, keys, bytes, expires: Date.now() + DELIVERY_KEY_CACHE_TTL_MS },
      entry => entry.bytes, DELIVERY_KEY_CACHE_BYTES);
    return keys;
  } finally {
    deliveryKeyWaiters--;
  }
}

async function readObfDeliveryState(scriptId) {
  if (!databaseReady) throw Error('Delivery database unavailable');
  await dbWriteQueue;
  const row = (await pool.query(`/* km_obf_state */ SELECT a.build_id,a.owner_id,a.name,a.revision,a.guard_version,a.revoked_at,
    (SELECT value FROM app_store WHERE key='settings') AS settings
    FROM obf_artifacts a WHERE build_id=$1`, [scriptId.slice(4)])).rows[0];
  // Missing builds are denied too; do not synthesize a live record from a local cache.
  if (!row) return {keys:null,botconfig:{},settings:MAINTENANCE.normalize(await readMaintenanceSettings()),script:null,sourceVersion:'',storedSourceVersion:'',addon:ADDON.summary(null),blacklist:[]};
  if (!row.settings || typeof row.settings !== 'object' || Array.isArray(row.settings) || !/^[0-9a-f]{32}$/.test(row.revision)) throw Error('OBF policy unavailable');
  return {keys:null,botconfig:{accessPolicy:{[scriptId]:{freeMode:true,revision:row.revision}}},
    settings:MAINTENANCE.normalize(row.settings), script:{id:scriptId,name:row.name,ownerId:row.owner_id,
      enabled:!row.revoked_at,protected:true,obfuscated:true,obfMode:'kingmor',obfEngine:'kingmor',guardVersion:row.guard_version,obfArtifact:true},
    sourceVersion:row.revision,storedSourceVersion:row.revision,addon:ADDON.summary(null),blacklist:[]};
}
async function readDeliveryState(scriptId, { includeKeys = true } = {}) {
  if (OBF_ARTIFACTS.SCRIPT_ID.test(String(scriptId))) return readObfDeliveryState(String(scriptId));
  if (!databaseReady) throw new Error("Delivery database unavailable");
  await dbWriteQueue;
  // Project only this script's metadata. Every request still checks a fresh
  // committed key revision, config, settings and source version. A cache hit
  // is used only when the committed revision matches; mutable app caches are
  // never authorization input. A bootstrap without a URL key and the first
  // HWID check cannot deliver payloads, so they do not need decrypted keys.
  for (let attempt = 0; attempt < 3; attempt++) {
    const result = await pool.query(`/* km_delivery_state */
      SELECT
        (SELECT jsonb_typeof(value) FROM app_store WHERE key = 'scripts') AS scripts_type,
        (SELECT item FROM app_store CROSS JOIN LATERAL jsonb_array_elements(
          CASE WHEN jsonb_typeof(value) = 'array' THEN value ELSE '[]'::jsonb END
        ) AS entry(item) WHERE key = 'scripts' AND item->>'id' = $1
          AND NOT EXISTS (SELECT 1 FROM delivery_revoked_scripts WHERE script_id=$1) LIMIT 1) AS script,
        (SELECT jsonb_typeof(value) FROM app_store WHERE key = 'keys') AS keys_type,
        (SELECT ${KEY_REVISION_SQL} FROM app_store WHERE key = 'keys') AS keys_revision,
        (SELECT value FROM app_store WHERE key = 'botconfig') AS botconfig,
        (SELECT value FROM app_store WHERE key = 'settings') AS settings,
        (SELECT value FROM app_store WHERE key = 'blacklist') AS blacklist,
        (SELECT value FROM app_store WHERE key = 'platform_addon') AS platform_addon,
        (SELECT EXTRACT(EPOCH FROM updated_at)::text FROM script_sources WHERE script_id = $1) AS source_version`,
      [String(scriptId)]);
    const row = result.rows[0];
    const botconfig = unsealStoreValue("botconfig", row?.botconfig);
    if (!row || row.scripts_type !== "array" || !["array", "object"].includes(row.keys_type) || !row.keys_revision ||
        !botconfig || typeof botconfig !== "object" || Array.isArray(botconfig) ||
        !row.settings || typeof row.settings !== "object" || Array.isArray(row.settings)) {
      throw new Error("Delivery state unavailable");
    }
    // Free-mode requests have no key to authorize. Decide from the same
    // committed config snapshot used below; if free mode later changes, the
    // next read follows the paid path and a free ticket cannot authorize it.
    // Validate even on credential-free bootstrap reads, so malformed policy
    // follows the caller's fail-closed state-read error path, never an uncaught
    // exception after that path has completed.
    const addon = ADDON.summary(row.platform_addon);
    if (addon.enabled && (addon.guardVersion < ADDON.MIN_GUARD_VERSION || addon.guardVersion > GUARD_POLICY_VERSION)) {
      throw new Error("Platform script needs an admin rebuild");
    }
    const free = freeModeFor(botconfig, scriptId);
    const needsKeys = includeKeys && !!row.script && !free;
    const keys = needsKeys ? await deliveryKeysFor(scriptId, String(row.keys_revision)) : null;
    if (needsKeys && keys === null) continue;
    return {
      keys, botconfig, settings: MAINTENANCE.normalize(row.settings), script: row.script || null,
      sourceVersion: ADDON.deliveryVersion(row.source_version, addon),
      storedSourceVersion: row.source_version == null ? "" : String(row.source_version),
      addon,
      blacklist: Array.isArray(row.blacklist) ? row.blacklist : [],
    };
  }
  throw new Error("Delivery state changed repeatedly");
}

async function readCommittedKeys() {
  if (!databaseReady) throw new Error("Key database unavailable");
  await dbWriteQueue;
  const result = await pool.query("SELECT value FROM app_store WHERE key = $1", ["keys"]);
  const keys = unsealStoreValue("keys", result.rows[0]?.value);
  if (!Array.isArray(keys)) throw new Error("Key store unavailable");
  return keys;
}

// A Discord key claim must use the committed store, not a bot's potentially
// five-minute-old snapshot. The row lock serializes claims across replicas.
async function redeemDiscordKey({ key, userId, username, roleIds }) {
  if (!databaseReady) throw new Error("Key database unavailable");
  const operation = dbWriteQueue.then(async () => {
    const previousCache = memoryStore.keys;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      // Keep the applicable maintenance/blacklist state stable through commit.
      const settingsResult = await client.query("SELECT value FROM app_store WHERE key = $1 FOR SHARE", ["settings"]);
      const blacklistResult = await client.query("SELECT value FROM app_store WHERE key = $1 FOR SHARE", ["blacklist"]);
      const settings = settingsResult.rows[0]?.value;
      const blacklist = blacklistResult.rows[0]?.value;
      if (!settings || typeof settings !== "object" || Array.isArray(settings) || !Array.isArray(blacklist)) {
        throw new Error("Redeem policy unavailable");
      }
      if (MAINTENANCE.normalize(settings).maintenance) {
        return {code:'MAINTENANCE', message:MAINTENANCE.publicView(settings).message};
      }

      const result = await client.query("SELECT value FROM app_store WHERE key = 'keys' FOR UPDATE");
      const keys = unsealStoreValue("keys", result.rows[0]?.value);
      if (!Array.isArray(keys)) throw new Error("Key store unavailable");
      const matches = keys.filter(k => normalizeKey(k?.key) === key);
      if (!matches.length || matches.some(k => !k?.scriptId)) return { code: "INVALID_KEY" };
      const bundle = matches[0].projectKeyId;
      if (matches.length > 1 && (!bundle || matches.some(k => k.projectKeyId !== bundle) ||
          new Set(matches.map(k => String(k.scriptId))).size !== matches.length)) return { code: "INVALID_KEY" };
      const keyData = matches[0];
      const scriptIds = new Set(matches.map(k => String(k.scriptId)));
      const relevant = blacklist.filter(b => b && (!b.scriptId || scriptIds.has(String(b.scriptId))));
      if (relevant.some(b => b.type !== "role" && String(b.userId) === userId)) return { code: "BLACKLISTED_USER" };
      const roleBlacklist = relevant.filter(b => b.type === "role");
      if (roleBlacklist.length && roleIds === null) return { code: "ROLE_CHECK_UNAVAILABLE" };
      if (roleBlacklist.some(b => roleIds.includes(String(b.roleId)))) return { code: "BLACKLISTED_ROLE" };
      if (matches.some(keyIsExpired)) return { code: "EXPIRED_KEY" };
      if (matches.some(k => k.userId && String(k.userId) !== userId)) return { code: "KEY_USED" };

      const alreadyOwned = matches.every(k => !!k.userId);
      if (!alreadyOwned) {
        const existingKey = keys.find(k => !matches.includes(k) && String(k?.userId) === userId &&
          scriptIds.has(String(k?.scriptId)) && !keyIsExpired(k));
        // A project key may overlap an older individual key; keep the old key
        // intact and still grant the remaining scripts in the project.
        if (existingKey && !bundle) return { code: "ALREADY_HAS_ACCESS" };
        const redeemedAt = new Date().toISOString();
        for (const item of matches) { item.userId = userId; item.username = username; item.redeemedAt = redeemedAt; }
        await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'keys'", [JSON.stringify(sealStoreValue("keys", keys))]);
      }
      await client.query("COMMIT");
      committed = true;
      if (memoryStore.keys === previousCache) memoryStore.keys = keys;
      return { success: true, key: keyData, keys: matches, alreadyOwned };
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("Key redemption persistence failed:", err.message));
  return operation;
}

// Per-replica delivery caches. A protected build of a 1-2 MB source is 2-16 MB,
// so the old 4 MB / 8 MB budgets skipped it: every one of dozens of part
// requests re-read and re-encrypted the whole payload in the web process.
// Budgets are totals across entries, so the heap cost stays bounded.
const deliverySourceCache = new Map();
const DELIVERY_SOURCE_CACHE_BYTES = 24 * 1024 * 1024;
const DELIVERY_ENCODED_CACHE_BYTES = 48 * 1024 * 1024;
function cacheBounded(cache, key, value, sizeOf, limit) {
  cache.delete(key);
  const bytes = sizeOf(value);
  if (bytes > limit) return;
  let used = 0;
  for (const item of cache.values()) used += sizeOf(item);
  while (cache.size && (cache.size >= 32 || used + bytes > limit)) {
    const oldest = cache.keys().next().value;
    used -= sizeOf(cache.get(oldest));
    cache.delete(oldest);
  }
  cache.set(key, value);
}
async function readDeliverySource(scriptId, sourceVersion) {
  // Combined ticket versions also include the separately managed platform
  // revision. The owner build cache itself remains byte-for-byte untouched.
  sourceVersion = ADDON.storedVersion(sourceVersion);
  const id = String(scriptId);
  const hit = deliverySourceCache.get(id);
  if (hit && hit.version === sourceVersion) return hit.source;
  const result = OBF_ARTIFACTS.SCRIPT_ID.test(id)
    ? await pool.query('SELECT protected_source,revision AS source_version FROM obf_artifacts WHERE build_id=$1 AND revoked_at IS NULL', [id.slice(4)])
    : await pool.query(`/* km_delivery_source */
    SELECT protected_source, EXTRACT(EPOCH FROM updated_at)::text AS source_version
      FROM script_sources WHERE script_id = $1`, [id]);
  const row = result.rows[0];
  if (!row) return null;
  if (String(row.source_version) !== String(sourceVersion)) throw new Error("Delivery source changed");
  const source = unprotectSource(row.protected_source, id);
  cacheBounded(deliverySourceCache, id, { version: String(row.source_version), source },
    entry => Buffer.byteLength(entry.source, "utf8"), DELIVERY_SOURCE_CACHE_BYTES);
  return source;
}

// Older saved obfuscated builds contain their own VM/guard. Updating the outer
// loader alone cannot improve their embedded decoder or per-frame VM, so
// bounded on-demand rebuilds use the server-only original for every mode.
function needsProtectedRebuild(script) {
  return !!script?.obfuscated && ((Number(script.guardVersion) || 0) < GUARD_POLICY_VERSION || script.obfEngine !== 'kingmor' || script.obfMode !== 'kingmor');
}
// Lock and compare both records before publishing to avoid clobbering an edit.
async function publishProtectedRebuild(scriptId, expectedVersion, expectedPolicy, expectedRaw, built, expectedMode, expectedMacro) {
  const operation = dbWriteQueue.then(async () => {
    const id = String(scriptId);
    const previousScripts = memoryStore.scripts;
    const previousScriptsSnapshot = JSON.stringify(previousScripts);
    const previousSourceEpoch = sourceMutationEpoch;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT value FROM app_store WHERE key = 'scripts' FOR UPDATE");
      const scripts = result.rows[0]?.value;
      if (!Array.isArray(scripts)) throw new Error("Script store unavailable");
      const index = scripts.findIndex(s => String(s.id) === id);
      if (index < 0 || !scripts[index].enabled) throw new Error("Script disabled or removed during rebuild");
      const policy = Number(scripts[index].guardVersion) || 0;
      if (!needsProtectedRebuild(scripts[index])) {
        await client.query("COMMIT");
        committed = true;
        return;
      }
      if (!scripts[index].obfuscated || policy !== expectedPolicy ||
          String(scripts[index].obfMode || '') !== String(expectedMode || '') ||
          String(scripts[index].obfMacro || '') !== String(expectedMacro || '')) {
        throw new Error("Script policy changed during rebuild");
      }
      const current = await client.query(`SELECT raw_source, EXTRACT(EPOCH FROM updated_at)::text AS source_version
        FROM script_sources WHERE script_id = $1 FOR UPDATE`, [id]);
      if (!current.rows[0] || String(current.rows[0].source_version) !== String(expectedVersion) ||
          current.rows[0].raw_source !== expectedRaw) throw new Error("Script source changed during rebuild");
      const protectedSource = protectSource(built.lua, id);
      await client.query("UPDATE script_sources SET protected_source = $1, updated_at = GREATEST(NOW(), updated_at + INTERVAL '1 microsecond') WHERE script_id = $2", [protectedSource, id]);
      scripts[index] = { ...scripts[index], obfMode: "kingmor", obfMacro: "kingmor", obfEngine: built.meta?.engine || null,
        guardVersion: GUARD_POLICY_VERSION, updatedAt: new Date().toISOString() };
      await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'scripts'", [JSON.stringify(scripts)]);
      await client.query("COMMIT");
      committed = true;
      // Existing routes can mutate the cached array in place while the DB
      // transaction awaits. Preserve those newer edits as well as new arrays.
      const sourceUnchanged = sourceMutationEpoch === previousSourceEpoch;
      if (memoryStore.scripts === previousScripts && JSON.stringify(previousScripts) === previousScriptsSnapshot) {
        memoryStore.scripts = scripts;
      } else if (memoryStore.scripts === previousScripts && sourceUnchanged) {
        const cached = previousScripts.find(s => String(s.id) === id);
        const published = scripts[index];
        if (cached?.obfuscated && (Number(cached.guardVersion) || 0) === expectedPolicy &&
            String(cached.obfMode || "") === String(expectedMode || "") && String(cached.obfMacro || "") === String(expectedMacro || "")) {
          cached.guardVersion = GUARD_POLICY_VERSION;
          cached.obfEngine = published.obfEngine;
          cached.obfMode = published.obfMode; cached.obfMacro = published.obfMacro;
        }
      }
      sourceMutationEpoch++;
      deliverySourceCache.delete(id);
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("Protected rebuild persistence failed:", err.message));
  return operation;
}

const protectedRebuilds = new Map();
const protectedRebuildSkips = new Map();
// Rebuilds run in the isolated worker (a 2 MB source takes ~2.5 s, once; the
// next loader request is served the stored build), so the old 256 KB cap only
// excluded exactly the scripts that benefit most. Never exceed the source cap.
const MAX_AUTOMATIC_REBUILD_BYTES = MAX_SOURCE_BYTES;
// KM1 and KM2 store base64 plus a small nonce/tag envelope.
const MAX_AUTOMATIC_STORED_BYTES = Math.ceil((MAX_AUTOMATIC_REBUILD_BYTES + 28) / 3) * 4 + 8;
let protectedRebuildBusy = false;
function skipProtectedRebuild(jobKey) {
  if (protectedRebuildSkips.size >= 256) protectedRebuildSkips.clear();
  protectedRebuildSkips.set(jobKey, Date.now() + 60_000);
}
async function upgradeProtectedBuild(script, sourceVersion) {
  const id = String(script.id);
  const policy = Number(script.guardVersion) || 0;
  if (!needsProtectedRebuild(script) || script.obfArtifact) return false;
  const jobKey = JSON.stringify([id, String(sourceVersion), policy]);
  if ((protectedRebuildSkips.get(jobKey) || 0) > Date.now()) return false;
  let job = protectedRebuilds.get(jobKey);
  if (!job) {
    // Rebuilding many different scripts in parallel can exhaust a small web
    // container and flood PostgreSQL. Refuse retired payload delivery while
    // another is being upgraded; a later current-loader request can retry.
    if (protectedRebuildBusy || activeProtectionChild || activeBuildRequest) return false;
    protectedRebuildBusy = true;
    job = (async () => {
      const result = await pool.query(`/* km_rebuild_source */
        SELECT CASE WHEN OCTET_LENGTH(raw_source) <= $2 THEN raw_source ELSE NULL END AS raw_source,
               OCTET_LENGTH(raw_source) AS raw_size,
               EXTRACT(EPOCH FROM updated_at)::text AS source_version
          FROM script_sources WHERE script_id = $1`, [id, MAX_AUTOMATIC_STORED_BYTES]);
      const row = result.rows[0];
      if (!row || String(row.source_version) !== String(sourceVersion)) throw new Error("Script source changed before rebuild");
      // Older uploads may lack an original. Large sources are left untouched:
      // rebuilding them synchronously can take hundreds of MB and block HTTP.
      if (row.raw_source == null) { skipProtectedRebuild(jobKey); return false; }
      let raw;
      try { raw = unprotectSource(row.raw_source, id); }
      catch (error) {
        if (policy < COMPATIBILITY_POLICY_VERSION) throw error;
        skipProtectedRebuild(jobKey);
        return false;
      }
      if (!raw.trim()) {
        if (policy < COMPATIBILITY_POLICY_VERSION) throw new Error("Original source unavailable for rebuild");
        skipProtectedRebuild(jobKey);
        return false;
      }
      if (Buffer.byteLength(raw, "utf8") > MAX_AUTOMATIC_REBUILD_BYTES) {
        skipProtectedRebuild(jobKey);
        return false;
      }
      if (activeBuildRequest) return false;
      let built;
      try { built = await protectScriptIsolated(raw, "kingmor", id, "kingmor"); }
      catch (error) {
        if (error.code === "KM_BUILD_BUSY") return false;
        if (policy >= COMPATIBILITY_POLICY_VERSION) {
          // Keep the stored bytes intact on failure, but the delivery route
          // refuses a retired engine. Never run a weaker legacy fallback.
          skipProtectedRebuild(jobKey);
          console.warn("Obf Kingmor rebuild deferred; retired payload delivery refused");
          return false;
        }
        throw error;
      }
      if (!built?.lua || !String(built.lua).trim()) throw new Error("Empty protected rebuild");
      if (built.meta?.engine !== 'kingmor') throw new Error('Unexpected protection engine');
      await publishProtectedRebuild(id, sourceVersion, policy, row.raw_source, built, script.obfMode, script.obfMacro);
      return true;
    })().finally(() => { protectedRebuildBusy = false; });
    protectedRebuilds.set(jobKey, job);
  }
  try { return await job; }
  finally { if (protectedRebuilds.get(jobKey) === job) protectedRebuilds.delete(jobKey); }
}

// Publish a legacy rebuild without overwriting a newer source, a disable, or
// unrelated script edits made by another replica while obfuscation was running.
async function publishLegacyBuild(scriptId, expectedVersion, rawSource, built) {
  const operation = dbWriteQueue.then(async () => {
    const previousCache = memoryStore.scripts;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT value FROM app_store WHERE key = 'scripts' FOR UPDATE");
      const scripts = result.rows[0]?.value;
      if (!Array.isArray(scripts)) throw new Error("Script store unavailable");
      const index = scripts.findIndex(s => String(s.id) === String(scriptId));
      if (index < 0 || !scripts[index].enabled) throw new Error("Script disabled or removed during rebuild");
      if (scripts[index].obfuscated || isPlainDelivery(scripts[index])) {
        await client.query("COMMIT");
        committed = true;
        return;
      }
      const current = await client.query(`SELECT raw_source, EXTRACT(EPOCH FROM updated_at)::text AS source_version
        FROM script_sources WHERE script_id = $1 FOR UPDATE`, [String(scriptId)]);
      if (!current.rows[0] || String(current.rows[0].source_version) !== String(expectedVersion)) {
        throw new Error("Script source changed during rebuild");
      }
      const protectedSource = protectSource(built, scriptId);
      const protectedRaw = protectSource(rawSource, scriptId);
      await client.query(`UPDATE script_sources SET protected_source = $1,
        raw_source = COALESCE(raw_source, $2), updated_at = NOW() WHERE script_id = $3`,
        [protectedSource, protectedRaw, String(scriptId)]);
      scripts[index] = { ...scripts[index], obfuscated: true, obfMode: "kingmor", obfEngine: "kingmor", obfMacro: "kingmor",
        guardVersion: GUARD_POLICY_VERSION, updatedAt: new Date().toISOString() };
      await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'scripts'", [JSON.stringify(scripts)]);
      await client.query("COMMIT");
      committed = true;
      if (memoryStore.scripts === previousCache) memoryStore.scripts = scripts;
      sourceMutationEpoch++;
      deliverySourceCache.delete(String(scriptId));
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("Legacy rebuild persistence failed:", err.message));
  return operation;
}

function credentialProof(key, challenge, hwid) {
  return crypto.createHmac("sha256", normalizeKey(key))
    .update("kingmor-proof-v1\n").update(challenge).update("\n").update(hwid).digest("hex");
}
function keyForCredential(keys, scriptId, key, reference, proof, challenge, hwid) {
  const supplied = normalizeKey(key);
  let found = null;
  if (proof) {
    if (!challenge || !/^[0-9a-f]{64}$/.test(proof)) return null;
    const candidate = Buffer.from(proof, "hex");
    // Compare all candidate proofs under the same locked, committed key store.
    // The proof is not a reusable key and is scoped to challenge + device.
    for (const entry of keys) {
      if (String(entry?.scriptId || "") !== String(scriptId) || !entry?.key) continue;
      const expected = Buffer.from(credentialProof(entry.key, challenge, hwid), "hex");
      if (crypto.timingSafeEqual(candidate, expected) && !found) found = entry;
    }
    if (supplied && (!found || normalizeKey(found.key) !== supplied)) return null;
  } else {
    found = supplied ? findKeyRecord(keys, supplied, scriptId)
      : findKeyByReference(keys, API_SECRET, scriptId, reference);
  }
  if (!found) return null;
  if (reference && keyReference(API_SECRET, scriptId, found.key) !== reference) return null;
  return found;
}

// ---------------------------------------------------------------------------
// Every reason the loader or the compiled guard can refuse to run a script.
//
// Each vector gets its own message so an operator can tell a wrong key from a
// blacklisted device from a tampered environment without guessing from one
// generic "authorization failed". The client only ever sees the text; the
// server keeps the detail in its logs.
// ---------------------------------------------------------------------------
const KICK = Object.freeze({
  // -- key / session ------------------------------------------------------
  NO_KEY: "No key provided — run the loader with your key",
  KEY_INVALID: "Invalid key — check your key and try again",
  KEY_EXPIRED: "Key expired — renew your key",
  KEY_REVOKED: "This key has been revoked",
  KEY_BOUND_OTHER: "Key is bound to another device — reset your HWID",
  SESSION_EXPIRED: "Session expired — run the loader again",
  AUTH_REQUIRED: "Authorization required — run the loader with a valid key",
  ACCESS_CHANGED: "Access policy changed — run the current loader again",
  // -- device -------------------------------------------------------------
  HWID_MISMATCH: "Device not authorized — HWID does not match this key",
  HWID_LIMIT: "HWID limit reached — reset your HWID to use this device",
  HWID_UNBOUND: "HWID is not bound yet — run the loader first",
  BLACKLIST_USER: "You are blacklisted from this script",
  BLACKLIST_ROLE: "Your role is blacklisted from this script",
  // -- build --------------------------------------------------------------
  SCRIPT_DISABLED: "This script is disabled by its owner",
  SCRIPT_DELETED: "This script has been deleted by its owner",
  BUILD_REVOKED: "This build has been revoked",
  SOURCE_MISSING: "Script source is unavailable",
  // -- tampering (raised by the compiled guard) ---------------------------
  TAMPER_DEBUG: "Blocked — debug hook detected",
  TAMPER_REGISTRY: "Blocked — registry access detected",
  TAMPER_UPVALUE: "Blocked — upvalue tampering detected",
  TAMPER_INTERCEPT: "Blocked — payload interception detected",
  TAMPER_KEYWRITE: "Blocked — protected key write detected",
  TAMPER_ENVSEED: "Blocked — environment tampering detected",
  // -- platform -----------------------------------------------------------
  MAINTENANCE: "Kingmor is under maintenance — try again later",
  RATE_LIMITED: "Too many requests — wait a moment and retry",
  DELIVERY_EXPIRED: "Delivery expired — run the loader again",
  BAD_REQUEST: "Malformed loader request",
  PROTECTION_UNAVAILABLE: "Protection temporarily unavailable — try again",
});

// Bracketed kick text. A KICK key resolves to its message; anything else is
// used verbatim so older callers keep working.
function kickText(reason) {
  return "[Kingmor] " + String(KICK[reason] || reason || "Execution stopped");
}

// The blacklist used to be enforced only when a key was redeemed, so a user
// blacklisted afterwards kept running builds they had already downloaded. Call
// this with the key owner's id at every authorization point.
function blacklistReason(blacklist, scriptId, userId) {
  const uid = String(userId || "").trim();
  if (!uid || !Array.isArray(blacklist) || !blacklist.length) return null;
  const sid = String(scriptId || "");
  const relevant = blacklist.filter(b => b && (!b.scriptId || String(b.scriptId) === sid));
  if (relevant.some(b => b.type !== "role" && String(b.userId) === uid)) return KICK.BLACKLIST_USER;
  // Role blacklists need the runner's Discord roles, which a loader request does
  // not carry; those stay enforced at redeem time.
  return null;
}

// Serialize local store writes, then lock the shared PostgreSQL key record while
// binding a new device. The response is sent only after the commit succeeds.
async function checkAndBindHwid(scriptId, key, reference, hwid, proof = "", challenge = "") {
  const operation = dbWriteQueue.then(async () => {
    const previousCache = memoryStore.keys;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT value FROM app_store WHERE key = 'keys' FOR UPDATE");
      const keys = unsealStoreValue("keys", result.rows[0]?.value);
      if (!Array.isArray(keys)) throw new Error("Key store unavailable");
      const keyData = keyForCredential(keys, scriptId, key, reference, proof, challenge, hwid);
      if (!keyData) return { valid: false, reason: KICK.KEY_INVALID };
      if (keyIsExpired(keyData)) return { valid: false, reason: KICK.KEY_EXPIRED };
      const hwids = boundHwids(keyData);
      const maxHwid = Math.max(1, Math.min(5, Number(keyData.maxHwid) || 1));
      if (hwids.includes(hwid)) {
        await client.query("COMMIT");
        committed = true;
        return { valid: true, keyData };
      }
      if (hwids.length >= maxHwid) return { valid: false, reason: KICK.HWID_MISMATCH, keyData, devices: hwids.length, maxHwid };
      hwids.push(hwid);
      keyData.hwids = hwids;
      keyData.hwid = hwids[0];
      if (!keyData.hwidGeneration) keyData.hwidGeneration = crypto.randomBytes(16).toString('hex');
      await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'keys'", [JSON.stringify(sealStoreValue("keys", keys))]);
      await client.query("COMMIT");
      committed = true;
      // Do not overwrite a newer in-process key update queued while the DB lock
      // was held. Delivery itself always re-reads the committed DB state.
      if (memoryStore.keys === previousCache) memoryStore.keys = keys;
      return { valid: true, bound: true, devices: hwids.length, maxHwid, keyData };
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  // Keep the shared queue usable after a failed transaction, while allowing this
  // request to observe the failure rather than silently authorizing a device.
  dbWriteQueue = operation.catch(err => console.error("HWID persistence failed:", err.message));
  return operation;
}

// Merge explicit key changes against the committed row. Legacy full snapshots
// are accepted only when they do not omit an existing key: omission is not
// evidence of a revoke and could be a stale bot cache.
async function mergeBotKeySnapshot(incoming, changes = null, authority = null) {
  const operation = dbWriteQueue.then(async () => {
    const previousCache = memoryStore.keys;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      if (authority) {
        const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR SHARE")).rows[0]?.value;
        if (!Array.isArray(scripts)) throw Error('Script store unavailable');
        if (!scripts.some(script => String(script.id) === authority.id && String(script.ownerId) === authority.owner)) {
          throw Object.assign(Error('Script not found'), {status:404});
        }
      }
      const result = await client.query("SELECT value FROM app_store WHERE key = 'keys' FOR UPDATE");
      const current = unsealStoreValue("keys", result.rows[0]?.value);
      if (!Array.isArray(current)) throw new Error("Key store unavailable");
      const identity = k => JSON.stringify([String(k?.scriptId || ""), normalizeKey(k?.key)]);
      const reference = k => keyReference(API_SECRET, String(k?.scriptId || ""), k?.key);
      const existing = new Map(current.map(k => [identity(k), k]));
      const resetIds = new Set(changes ? changes.reset.map(identity) : []);
      if (changes) {
        const removed = new Set(changes.remove.map(identity));
        incoming = current.filter(k => !removed.has(identity(k))).map(k =>
          resetIds.has(identity(k)) ? { ...k, lastHwidReset: new Date().toISOString() } : k);
        // Retried creates are idempotent and never replace an existing claim.
        incoming.push(...changes.add.filter(k => !existing.has(identity(k))));
      }
      const incomingIds = new Set(incoming.map(identity));
      if (!changes && current.some(k => !incomingIds.has(identity(k)))) {
        const err = new Error("Unsafe legacy key snapshot; update the bot to use explicit key changes");
        err.code = "KEY_SNAPSHOT_UNSAFE";
        throw err;
      }
      const additions = incoming.filter(k => !existing.has(identity(k))).map(reference);
      if (additions.length) {
        const revoked = await client.query("SELECT key_ref FROM delivery_revoked_keys WHERE key_ref = ANY($1::text[])", [additions]);
        if (revoked.rows.length) {
          const err = new Error("A revoked key cannot be reintroduced; issue a new key instead");
          err.code = "KEY_REVOKED";
          throw err;
        }
      }
      const removals = current.filter(k => !incomingIds.has(identity(k))).map(reference);
      if (removals.length) {
        await client.query(`INSERT INTO delivery_revoked_keys (key_ref)
          SELECT UNNEST($1::text[]) ON CONFLICT (key_ref) DO UPDATE SET revoked_at = NOW()`, [removals]);
      }
      const merged = incoming.map(entry => {
        const next = { ...entry, key: normalizeKey(entry?.key) };
        if (entry?.scriptId != null) next.scriptId = String(entry.scriptId);
        if (entry?.userId != null) next.userId = String(entry.userId);
        const old = existing.get(identity(next));
        if (!old) {
          next.hwidGeneration = crypto.randomBytes(16).toString('hex');
          return next;
        }
        if (!changes) {
          if ((Date.parse(next.lastHwidReset || "") || 0) > (Date.parse(old.lastHwidReset || "") || 0)) {
            const err = new Error("Legacy reset requires a bot update");
            err.code = "KEY_SNAPSHOT_UNSAFE";
            throw err;
          }
          return old;
        }
        // A delayed bot snapshot must not unclaim or transfer a key after an
        // atomic redeem. Revoke and issue a new key to change its owner.
        if (old.userId) {
          for (const field of ["userId", "username", "redeemedAt"]) {
            if (Object.prototype.hasOwnProperty.call(old, field)) next[field] = old[field];
            else delete next[field];
          }
        }
        const incomingReset = Date.parse(next.lastHwidReset || "") || 0;
        const currentReset = Date.parse(old.lastHwidReset || "") || 0;
        if (resetIds.has(identity(next)) || incomingReset > currentReset) {
          next.hwid = null;
          next.hwids = [];
          next.hwidGeneration = crypto.randomBytes(16).toString('hex');
        } else {
          next.hwids = boundHwids(old);
          next.hwid = next.hwids[0] || null;
          if (old.hwidGeneration) next.hwidGeneration = old.hwidGeneration;
          else delete next.hwidGeneration;
          if (old.lastHwidReset) next.lastHwidReset = old.lastHwidReset;
          else delete next.lastHwidReset;
        }
        return next;
      });
      await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'keys'", [JSON.stringify(sealStoreValue("keys", merged))]);
      await client.query("COMMIT");
      committed = true;
      if (memoryStore.keys === previousCache) memoryStore.keys = merged;
      return merged;
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("Key synchronization failed:", err.message));
  return operation;
}

async function resetBoundHwids(userId, scriptId, withCooldown, guildId) {
  const operation = dbWriteQueue.then(async () => {
    const previousCache = memoryStore.keys;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      if (guildId) {
        // Discord self-service rechecks the current panel under the same
        // transaction as the reset. Website key-owner resets have no guild.
        const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR SHARE")).rows[0]?.value;
        const config = unsealStoreValue('botconfig', (await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR SHARE")).rows[0]?.value);
        if (!Array.isArray(scripts) || !config || typeof config !== 'object' || Array.isArray(config)) throw Error('Panel configuration unavailable');
        const script = scripts.find(item => String(item.id) === scriptId);
        if (!script || !committedGuildPanel(config, guildId, script)) throw Object.assign(Error('Panel unavailable in this server'), { code: 'SCOPE' });
      }
      const result = await client.query("SELECT value FROM app_store WHERE key = 'keys' FOR UPDATE");
      const keys = unsealStoreValue("keys", result.rows[0]?.value);
      if (!Array.isArray(keys)) throw new Error("Key store unavailable");
      // Self-service requires an active key, checked under the same lock as
      // the reset. Manager-initiated resets retain their existing behavior.
      const mine = keys.filter(k => String(k.userId) === String(userId) &&
        (!scriptId || String(k.scriptId) === String(scriptId)) && (!withCooldown || !keyIsExpired(k)));
      if (!mine.length) return withCooldown
        ? { success: false, code: "NO_ACTIVE_KEY", reason: "No active key found for this script.", resetCount: 0 }
        : { success: false, reason: "No key found for this script.", resetCount: 0 };
      const bound = mine.filter(k => boundHwids(k).length > 0);
      if (!bound.length) return { success: false, reason: "HWID is not bound yet.", resetCount: 0 };
      let cooldownMs = 0;
      if (withCooldown) {
        const cooldownResult = await client.query("SELECT value FROM app_store WHERE key = 'hwid_cooldowns'");
        const cooldowns = cooldownResult.rows[0]?.value || {};
        const entry = cooldowns[scriptId] || {};
        cooldownMs = Math.max(60 * 1000, Number(entry.cooldownMs) || 24 * 60 * 60 * 1000);
        const last = mine.reduce((acc, k) => Math.max(acc, k.lastHwidReset ? new Date(k.lastHwidReset).getTime() || 0 : 0), 0);
        if (last && Date.now() - last < cooldownMs) {
          return { success: false, cooldown: true, nextResetAt: new Date(last + cooldownMs).toISOString(),
            reason: "HWID reset is on cooldown.", resetCount: 0 };
        }
      }
      const now = new Date().toISOString();
      for (const keyData of bound) {
        keyData.hwid = null;
        keyData.hwids = [];
        keyData.lastHwidReset = now;
        keyData.hwidGeneration = crypto.randomBytes(16).toString('hex');
      }
      await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'keys'", [JSON.stringify(sealStoreValue("keys", keys))]);
      await client.query("COMMIT");
      committed = true;
      if (memoryStore.keys === previousCache) memoryStore.keys = keys;
      return { success: true, resetCount: bound.length, cooldownMs,
        ...(withCooldown ? { nextResetAt: new Date(Date.now() + cooldownMs).toISOString() } : {}) };
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("HWID reset failed:", err.message));
  return operation;
}

/**
 * The owner's original upload. Falls back to the delivered payload for scripts
 * created before raw sources were kept separately. Dashboard/admin only —
 * never send this to the loader.
 */
async function readRawSource(script) {
  const id = String(script?.id || "");
  const result = await pool.query(`SELECT COALESCE(raw_source, protected_source) AS source
    FROM script_sources WHERE script_id = $1`, [id]);
  if (!result.rows[0] || result.rows[0].source == null) return null;
  return unprotectSource(result.rows[0].source, id);
}

async function readProtectedSource(script) {
  const id = String(script?.id || "");
  const result = await pool.query("SELECT protected_source FROM script_sources WHERE script_id = $1", [id]);
  if (!result.rows[0] || result.rows[0].protected_source == null) return null;
  return unprotectSource(result.rows[0].protected_source, id);
}



// ==================== KINGMOR DELIVERY CIPHER + GUARD ====================
// Shared stream cipher for compact Kingmor images and secure delivery,
// hardened delivery with verified parts, and the multi-method dump guard.
// Source for the guard stays on the server. Build it into the VM before delivery;
// never fall back to sending this readable source to a client.
// Version 6 fixed compatibility; 7 improved the masked V12 runtime; 8
// improved decoding across all modes. Version 9 reduces V11/V12 per-call
// allocations. Version 10 adds anti-dump hardening: deeper environment
// fingerprinting, more wrapped loaders, guard self-integrity checks, and
// binding to the Kingmor auth session. Version 11 adds loader-interception
// detection and debug-hook traps. Version 12 adds memory-scan pattern
// detection and cross-environment consistency checks. Version 13 is the
// tightest anti-dump policy: full environment lockdown, self-modification
// detection, anti-debug/anti-dump traps, integrity-hashed guard body, and
// Kingmor session-bound validation. Version 14 ships the lightweight wrapper
// (body embedded once; no multi-megabyte byte table), so 1 MB+ sources protect
// to a fraction of the size and load on the client without materialising a
// million-entry table. Version 15 preserves V13 lexical cells, constructor
// multireturn/array offsets, assignment/evaluation order, loop scopes, Luau
// iteration and function environments. Older saved builds must be recompiled,
// not merely rewrapped, to receive these compiler/runtime correctness fixes.
// Version 16 removes per-frame cell probes/result packs and fuses verified
// straight-line bytecode; existing dashboard payloads must be rebuilt too.
// Version 17 adds scalar-register bytecode AOT and mandatory revocation
// leases, including cached/free bootstraps and execution of saved builds.
// Version 18 replaces all legacy engines with Obf Kingmor/KMR1; saved builds
// are transactionally rebuilt from their encrypted original, never downgraded.
// Version 19 diversifies KMR2 code lanes/native layouts; explicit No Obfuscate
// uses the same outer authorization/revocation path without a source compiler.
// Version 22 rebuilds stored heterogeneous libraries without the 1,024-native-
// template count cliff. The byte budget and policy-20 access revisions stay strict.
// Version 23 rebuilds stored payloads with immutable value captures, scalar
// native capture arguments and allocation-free common VM iterator results.
// Version 24 replaces broken post-3.5.4 generated syntax and unsafe native
// hoists. Rebuild saved policy-23 payloads too; embedded runtimes do not update
// when only this server's compiler changes.
// Version 25 rebuilds stored payloads past the arbitrary 150-register native
// admission cliff. Authorization, revocation and lowerer budgets are unchanged.
const GUARD_POLICY_VERSION = 25;
const COMPATIBILITY_POLICY_VERSION = 6;
const KM_GUARD_LUA = String.raw`(function(CFG)
  local function chooseAndCompile(fn, source, ...)
    if type(fn) ~= "function" then return nil, "no loader" end
    local ok, result, err = pcall(fn, source, ...)
    if not ok then return nil, result end
    return result, err
  end
  local function run(fn, legacy, ...)
    if type(fn) ~= "function" then return false, "no chunk" end
    return pcall(fn, ...)
  end
  return { chooseAndCompile, run }
end)
`;
// Compiled into the loader VM; the raw user key is never a URL parameter.
const KM_AUTH_PROOF_LUA = String.raw`-- Standard HMAC-SHA256. Only a challenge-scoped proof goes over the network.
local function kmProof(key, message)
  local MOD = 2 ^ 32
  local band, bxor, bnot, rshift, rrotate
  if type(bit32) == "table" and type(bit32.band) == "function" and type(bit32.bxor) == "function" and
     type(bit32.bnot) == "function" and type(bit32.rshift) == "function" and type(bit32.rrotate) == "function" then
    band, bxor, bnot, rshift, rrotate = bit32.band, bit32.bxor, bit32.bnot, bit32.rshift, bit32.rrotate
  else
    -- Lua 5.1 executors without bit32: avoid syntax extensions / integer overflow.
    local and4, xor4 = {}, {}
    for a = 0, 15 do
      for b = 0, 15 do
        local x, y, p, av, xv = a, b, 1, 0, 0
        for _ = 1, 4 do
          local aa, bb = x % 2, y % 2
          if aa == 1 and bb == 1 then av = av + p end
          if aa ~= bb then xv = xv + p end
          x, y, p = math.floor(x / 2), math.floor(y / 2), p * 2
        end
        local k = a * 16 + b + 1
        and4[k], xor4[k] = av, xv
      end
    end
    local function bits(a, b, lookup)
      a, b = a % MOD, b % MOD
      local p, v = 1, 0
      for _ = 1, 8 do
        v = v + lookup[(a % 16) * 16 + (b % 16) + 1] * p
        a, b, p = math.floor(a / 16), math.floor(b / 16), p * 16
      end
      return v
    end
    band = function(a, b) return bits(a, b, and4) end
    bxor = function(a, b, c)
      local v = bits(a, b, xor4)
      if c ~= nil then return bits(v, c, xor4) end
      return v
    end
    bnot = function(a) return (MOD - 1) - (a % MOD) end
    rshift = function(a, n) return math.floor((a % MOD) / 2 ^ n) end
    rrotate = function(a, n)
      a = a % MOD
      return ((a % 2 ^ n) * 2 ^ (32 - n) + math.floor(a / 2 ^ n)) % MOD
    end
  end
  local K = {
    (17034 * 65536.0 + 12184),(28983 * 65536.0 + 17553),(46528 * 65536.0 + 64463),(59829 * 65536.0 + 56229),961987163,(23025 * 65536.0 + 4593),(37439 * 65536.0 + 33444),(43804 * 65536.0 + 24277),
    (55303 * 65536.0 + 43672),310598401,607225278,(21772 * 65536.0 + 32195),(29374 * 65536.0 + 23924),(32990 * 65536.0 + 45566),(39900 * 65536.0 + 1703),(49563 * 65536.0 + 61812),
    (58523 * 65536.0 + 27073),(61374 * 65536.0 + 18310),264347078,604807628,770255983,(19060 * 65536.0 + 33962),(23728 * 65536.0 + 43484),(30457 * 65536.0 + 35034),
    (38974 * 65536.0 + 20818),(43057 * 65536.0 + 50797),(45059 * 65536.0 + 10184),(48985 * 65536.0 + 32711),(50912 * 65536.0 + 3059),(54695 * 65536.0 + 37191),113926993,338241895,
    666307205,773529912,(19756 * 65536.0 + 28156),(21304 * 65536.0 + 3347),(25866 * 65536.0 + 29524),(30314 * 65536.0 + 2747),(33218 * 65536.0 + 51502),(37490 * 65536.0 + 11397),
    (41663 * 65536.0 + 59553),(43034 * 65536.0 + 26187),(49739 * 65536.0 + 35696),(51052 * 65536.0 + 20899),(53650 * 65536.0 + 59417),(54937 * 65536.0 + 1572),(62478 * 65536.0 + 13701),275423344,
    430227734,506948616,659060556,883997877,958139571,(20184 * 65536.0 + 43594),(23452 * 65536.0 + 51791),(26670 * 65536.0 + 28659),
    (29839 * 65536.0 + 33518),(30885 * 65536.0 + 25455),(33992 * 65536.0 + 30740),(36039 * 65536.0 + 520),(37054 * 65536.0 + 65530),(42064 * 65536.0 + 27883),(48889 * 65536.0 + 41975),(50801 * 65536.0 + 30962)
  }
  local function sha256(msg)
    local bitlen = #msg * 8
    local pad = (56 - ((#msg + 1) % 64)) % 64
    local high, low = math.floor(bitlen / MOD), bitlen % MOD
    local function word(v)
      return string.char(math.floor(v / 16777216) % 256, math.floor(v / 65536) % 256,
        math.floor(v / 256) % 256, v % 256)
    end
    msg = msg .. string.char(128) .. string.rep(string.char(0), pad) .. word(high) .. word(low)
    local H = {(27145 * 65536.0 + 58983),(47975 * 65536.0 + 44677),(15470 * 65536.0 + 62322),(42319 * 65536.0 + 62778),(20750 * 65536.0 + 21119),(39685 * 65536.0 + 26764),528734635,(23520 * 65536.0 + 52505)}
    for offset = 1, #msg, 64 do
      local w = {}
      for i = 1, 16 do
        local j = offset + (i - 1) * 4
        local a, b, c, d = string.byte(msg, j, j + 3)
        w[i] = ((a * 256.0 + b) * 256 + c) * 256 + d
      end
      for i = 17, 64 do
        local x, y = w[i - 15], w[i - 2]
        local s0 = bxor(rrotate(x, 7), rrotate(x, 18), rshift(x, 3))
        local s1 = bxor(rrotate(y, 17), rrotate(y, 19), rshift(y, 10))
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) % MOD
      end
      local a,b,c,d,e,f,g,h = H[1],H[2],H[3],H[4],H[5],H[6],H[7],H[8]
      for i = 1, 64 do
        local s1 = bxor(rrotate(e, 6), rrotate(e, 11), rrotate(e, 25))
        local ch = bxor(band(e, f), band(bnot(e), g))
        local t1 = (h + s1 + ch + K[i] + w[i]) % MOD
        local s0 = bxor(rrotate(a, 2), rrotate(a, 13), rrotate(a, 22))
        local maj = bxor(band(a, b), band(a, c), band(b, c))
        local t2 = (s0 + maj) % MOD
        h,g,f,e,d,c,b,a = g,f,e,(d + t1) % MOD,c,b,a,(t1 + t2) % MOD
      end
      H[1],H[2],H[3],H[4] = (H[1]+a)%MOD,(H[2]+b)%MOD,(H[3]+c)%MOD,(H[4]+d)%MOD
      H[5],H[6],H[7],H[8] = (H[5]+e)%MOD,(H[6]+f)%MOD,(H[7]+g)%MOD,(H[8]+h)%MOD
    end
    local out = {}
    for i = 1, 8 do out[i] = word(H[i]) end
    return table.concat(out)
  end
  if #key > 64 then key = sha256(key) end
  key = key .. string.rep(string.char(0), 64 - #key)
  local inner, outer = {}, {}
  for i = 1, 64 do
    local b = string.byte(key, i)
    inner[i], outer[i] = string.char(bxor(b, 54)), string.char(bxor(b, 92))
  end
  local raw = sha256(table.concat(outer) .. sha256(table.concat(inner) .. message))
  return (raw:gsub(".", function(c) return string.format("%02x", string.byte(c)) end))
end`;

const KMX = (function () {
  const C = (function () {

// ============================================================
// KMX cipher toolkit (JS side must match the Lua decryptor)
//  - additive+sbox stream cipher with ciphertext chaining
//  - custom base64 alphabet (per build, shuffled)
//  - all Lua code portable: Lua 5.1 / Luau, no bit32 required
// ============================================================

function makeRng(seedBuf) {
  let ctr = 0;
  let buf = Buffer.alloc(0);
  let pos = 0;
  return function nextBytes(n) {
    if (!seedBuf) return crypto.randomBytes(n);
    const out = Buffer.allocUnsafe(n);
    for (let i = 0; i < n; i++) {
      if (pos >= buf.length) {
        const c = Buffer.alloc(4);
        c.writeUInt32BE(ctr++, 0);
        buf = crypto.createHash('sha256').update(seedBuf).update(c).digest();
        pos = 0;
      }
      out[i] = buf[pos++];
    }
    return out;
  };
}

function u32(nextBytes) { return nextBytes(4).readUInt32BE(0) >>> 0; }

function shuffled(arr, nextBytes) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = u32(nextBytes) % (i + 1);
    const t = a[i]; a[i] = a[j]; a[j] = t;
  }
  return a;
}

const B64_SAFE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** Build one cipher keyset. Every build gets its own tables. */
function makeCipher(nextBytes) {
  const key = Array.from(nextBytes(32));
  const sbox = shuffled(Array.from({ length: 256 }, (_, i) => i), nextBytes);
  const alpha = shuffled(B64_SAFE.split(''), nextBytes).join('');
  // MUL < 2^20 keeps MUL*state exact in IEEE doubles (2^52) on the Lua side.
  let mul = (u32(nextBytes) % (1 << 20)) | 1;
  if (mul < 3) mul = 3;
  let add = u32(nextBytes) | 1;
  const seed = u32(nextBytes);
  const salt = u32(nextBytes) % (1 << 24);
  const ch0 = nextBytes(1)[0];
  return { key, sbox, alpha, mul, add, seed, salt, ch0 };
}

/** Encrypt bytes: out[i] = SBOX[(p + ks) % 256], ks chained on previous ciphertext. */
function encrypt(plain, cfg) {
  const out = Buffer.allocUnsafe(plain.length);
  let st = cfg.seed >>> 0;
  let prev = cfg.ch0 & 255;
  for (let i = 0; i < plain.length; i++) {
    st = (Math.imul(cfg.mul, st) + cfg.add) >>> 0;
    const dr = (((i + 1) * 113 + cfg.salt) % 256);
    const ks = ((st % 256) + cfg.key[i % 32] + dr + prev) % 256;
    const c = cfg.sbox[(plain[i] + ks) % 256];
    out[i] = c;
    prev = c;
  }
  return out;
}

/** Reference decryptor used by the tests (same maths as the Lua code). */
function decrypt(enc, cfg) {
  const inv = new Array(256);
  for (let i = 0; i < 256; i++) inv[cfg.sbox[i]] = i;
  const out = Buffer.allocUnsafe(enc.length);
  let st = cfg.seed >>> 0;
  let prev = cfg.ch0 & 255;
  let h = 0;
  for (let i = 0; i < enc.length; i++) {
    st = (Math.imul(cfg.mul, st) + cfg.add) >>> 0;
    const dr = (((i + 1) * 113 + cfg.salt) % 256);
    const c = enc[i];
    const ks = ((st % 256) + cfg.key[i % 32] + dr + prev) % 256;
    prev = c;
    const p = ((inv[c] - ks) % 256 + 256) % 256;
    out[i] = p;
    h = (h * 33 + p) % 4294967296;
  }
  return { bytes: out, hash: h };
}

/** Rolling hash (must match the Lua `hh` accumulator). */
function rollingHash(bytes) {
  let h = 0;
  for (let i = 0; i < bytes.length; i++) h = (h * 33 + bytes[i]) % 4294967296;
  return h;
}

function b64encode(buf, alpha) {
  // Generated alphabets are ASCII. Writing directly into a byte buffer avoids
  // retaining a large tree of concatenated strings for multi-megabyte builds.
  // Keep the legacy behavior for unusual externally supplied alphabets.
  if (typeof alpha !== 'string' || alpha.length !== 64 || /[^\x00-\x7f]/.test(alpha)) {
    let out = '', i = 0;
    for (; i + 2 < buf.length; i += 3) {
      const n = (buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2];
      out += alpha[(n >>> 18) & 63] + alpha[(n >>> 12) & 63] + alpha[(n >>> 6) & 63] + alpha[n & 63];
    }
    const rest = buf.length - i;
    if (rest === 1) {
      const n = buf[i] << 16;
      out += alpha[(n >>> 18) & 63] + alpha[(n >>> 12) & 63];
    } else if (rest === 2) {
      const n = (buf[i] << 16) | (buf[i + 1] << 8);
      out += alpha[(n >>> 18) & 63] + alpha[(n >>> 12) & 63] + alpha[(n >>> 6) & 63];
    }
    return out;
  }
  const rest = buf.length % 3;
  const out = Buffer.allocUnsafe(Math.floor(buf.length / 3) * 4 + (rest ? rest + 1 : 0));
  let i = 0, j = 0;
  for (; i + 2 < buf.length; i += 3) {
    const n = (buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2];
    out[j++] = alpha.charCodeAt((n >>> 18) & 63);
    out[j++] = alpha.charCodeAt((n >>> 12) & 63);
    out[j++] = alpha.charCodeAt((n >>> 6) & 63);
    out[j++] = alpha.charCodeAt(n & 63);
  }
  if (rest) {
    const n = (buf[i] << 16) | (rest === 2 ? buf[i + 1] << 8 : 0);
    out[j++] = alpha.charCodeAt((n >>> 18) & 63);
    out[j++] = alpha.charCodeAt((n >>> 12) & 63);
    if (rest === 2) out[j++] = alpha.charCodeAt((n >>> 6) & 63);
  }
  return out.toString('ascii');
}

function b64decode(str, alpha) {
  const map = new Map();
  for (let i = 0; i < alpha.length; i++) map.set(alpha[i], i);
  const out = [];
  let acc = 0, bits = 0;
  for (const ch of str) {
    const v = map.get(ch);
    if (v === undefined) continue;
    acc = acc * 64 + v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      const d = Math.pow(2, bits);
      out.push(Math.floor(acc / d) % 256);
      acc = acc % d;
    }
  }
  return Buffer.from(out);
}

// ---------------- Lua source helpers ----------------

/** Escape a JS string as a Lua double-quoted literal (byte safe). */
function luaStr(s) {
  const text = String(s);
  // Cipher alphabets need no escaping. Avoid a byte-by-byte string rope for
  // large payloads while retaining the old UTF-8 escaping for all other text.
  if (!/["\\\x00-\x1f\x7f-\uffff]/.test(text)) return '"' + text + '"';
  let out = '"';
  for (const ch of Buffer.from(text, 'utf8')) {
    if (ch === 0x22) out += '\\"';
    else if (ch === 0x5c) out += '\\\\';
    else if (ch === 0x0a) out += '\\n';
    else if (ch === 0x0d) out += '\\r';
    else if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
    else out += '\\' + String(ch).padStart(3, '0');
  }
  return out + '"';
}

/** Same but built from raw bytes (no UTF-8 re-encoding). */
function luaByteStr(bytes) {
  let out = '"';
  for (const ch of bytes) {
    if (ch === 0x22) out += '\\"';
    else if (ch === 0x5c) out += '\\\\';
    else if (ch === 0x0a) out += '\\n';
    else if (ch === 0x0d) out += '\\r';
    else if (ch >= 32 && ch <= 126) out += String.fromCharCode(ch);
    else out += '\\' + String(ch).padStart(3, '0');
  }
  return out + '"';
}

/** Obfuscate an integer as an arithmetic expression (always IEEE-exact). */
function numExpr(v, nextBytes) {
  v = Number(v) >>> 0;
  const r = nextBytes ? nextBytes(4).readUInt32BE(0) >>> 0 : 12345;
  const pick = r % 4;
  if (pick === 0) {
    const a = (r >>> 3) % 100000;
    return `(${a}+${(v - a + 0x100000000) % 0x100000000})%4294967296`;
  }
  if (pick === 1) {
    const hi = Math.floor(v / 65536);
    const lo = v % 65536;
    return `(${lo}+${hi}*65536)`;
  }
  if (pick === 2) {
    const a = (r >>> 7) % 65536;
    return `(${a}+${(v - a + 0x100000000) % 0x100000000})%4294967296`;
  }
  return String(v);
}

function invMod(a, m) {
  // modular inverse mod 2^32 for odd a (extended euclid)
  let [old_r, r] = [a % m, m];
  let [old_s, s] = [1, 0];
  while (r !== 0) {
    const q = Math.floor(old_r / r);
    [old_r, r] = [r, old_r - q * r];
    [old_s, s] = [s, old_s - q * s];
  }
  if (old_r !== 1) return null;
  return ((old_s % m) + m) % m;
}

/** Split a literal into concatenated pieces so no full string is visible statically. */
function splitStr(lit, parts) {
  if (parts <= 1 || lit.length < 8) return luaStr(lit);
  const chunk = Math.ceil(lit.length / parts);
  const pieces = [];
  for (let i = 0; i < lit.length; i += chunk) pieces.push(lit.slice(i, i + chunk));
  return pieces.map((p) => luaStr(p)).join(' .. ');
}

/** Per-cipher inverse S-box table (each cipher has its own S-box). */
function luaInvSbox(cfg, name) {
  return `
local ${name}={}
do
  local t=${luaByteStr(cfg.sbox)}
  for i=1,256 do ${name}[string.byte(t,i)]=i-1 end
end`;
}

/** Generate a specialised, fast Lua decryptor function. */
function localNames(seed, list) {
  // deterministic per build (seed = chunk ids) but different in every output
  let h = 0;
  for (const ch of String(seed || 'x')) h = (h * 31 + ch.charCodeAt(0)) & 0xffffff;
  const out = {};
  const used = new Set();
  for (const k of list) {
    let n;
    let guard = 0;
    do {
      h = (h * 1103515245 + 12345) & 0xffffff;
      n = '_' + (h % 46656).toString(36) + (guard++ % 3 === 0 ? '' : (h % 7).toString(36));
    } while (used.has(n));
    used.add(n);
    out[k] = n;
  }
  return out;
}

function applyLocals(text, map) {
  if (!map) return text;
  const keys = Object.keys(map);
  if (!keys.length) return text;
  const re = new RegExp('\\b(' + keys.join('|') + ')\\b', 'g');
  return text.replace(re, (m) => map[m] || m);
}

function luaDecryptFn(name, cfg, names) {
  const keyTbl = cfg.key.map((v) => String(v)).join(',');
  // Only the low byte of the 32-bit LCG contributes to the keystream. Its
  // recurrence is identical modulo 256, so keep the existing wire format but
  // avoid large-number remainder operations for every decrypted byte.
  return `
local function ${name}(S)
  local st,prev=${cfg.seed % 256},${cfg.ch0}
  local out,hh={},0
  local P,A,d=${cfg.mul % 256},${((cfg.add % 256) + 256) % 256},${cfg.salt % 256}
  local K={${keyTbl}}
  local byte,inv,chr=string.byte,${names.INV},${names.CHR}
  for i=1,#S do
    st=(P*st+A)%256
    d=(d+113)%256
    local c=byte(S,i)
    local p=(inv[c]-st-K[((i-1)%32)+1]-d-prev)%256
    prev=c
    hh=(hh*33+p)%4294967296
    out[i]=chr[p]
  end
  return table.concat(out),hh
end`;
}

/** Shared Lua tables: char table + custom base64 alphabet/decoder. */
function luaTables(cfg, names) {
  return `
local ${names.CHR}={}
for i=0,255 do ${names.CHR}[i]=string.char(i) end
local ${names.AL}={}
do
  local a=${splitStr(cfg.alpha, 2)}
  for i=1,#a do ${names.AL}[string.byte(a,i)]=i-1 end
end
local function ${names.B64}(s)
  local out,n={},0
  local byte,floor=string.byte,math.floor
  local len=#s
  local i=1
  while i+3<=len do
    local c1,c2,c3,c4=byte(s,i,i+3)
    local a,b,c,d=${names.AL}[c1],${names.AL}[c2],${names.AL}[c3],${names.AL}[c4]
    if a==nil or b==nil or c==nil or d==nil then break end
    local v=a*262144+b*4096+c*64+d
    out[n+1]=${names.CHR}[floor(v/65536)]
    out[n+2]=${names.CHR}[floor(v/256)%256]
    out[n+3]=${names.CHR}[v%256]
    n=n+3
    i=i+4
  end
  if i+3<=len then
    out,n={},0
    local acc,bits=0,0
    for j=1,len do
      local v=${names.AL}[byte(s,j)]
      if v then
        acc=acc*64+v
        bits=bits+6
        if bits>=8 then
          bits=bits-8
          local d={1,2,4,8,16,32,64,128}[bits+1]
          n=n+1
          out[n]=${names.CHR}[floor(acc/d)%256]
          acc=acc%d
        end
      end
    end
    return table.concat(out)
  end
  local acc,bits=0,0
  for j=i,len do
    local v=${names.AL}[byte(s,j)]
    if v then
      acc=acc*64+v
      bits=bits+6
      if bits>=8 then
        bits=bits-8
        local d={1,2,4,8,16,32,64,128}[bits+1]
        n=n+1
        out[n]=${names.CHR}[floor(acc/d)%256]
        acc=acc%d
      end
    end
  end
  return table.concat(out)
end`;
}


/** Single-pass double-layer decryptor: undoes B then A in one loop (2x faster). */
function luaDecrypt2(name, cfgA, cfgB, names) {
  const ka = cfgA.key.join(',');
  const kb = cfgB.key.join(',');
  const low = (n) => ((n % 256) + 256) % 256;
  return `
local function ${name}(S)
  local sa,pa=${low(cfgA.seed)},${cfgA.ch0}
  local sb,pb=${low(cfgB.seed)},${cfgB.ch0}
  local MA,AA,da=${low(cfgA.mul)},${low(cfgA.add)},${low(cfgA.salt)}
  local MB,AB,db=${low(cfgB.mul)},${low(cfgB.add)},${low(cfgB.salt)}
  local KA={${ka}}
  local KB={${kb}}
  local out,hh={},0
  local byte,inva,invb,chr=string.byte,${names.INVA},${names.INVB},${names.CHR}
  for i=1,#S do
    local c=byte(S,i)
    local k=((i-1)%32)+1
    da=(da+113)%256
    db=(db+113)%256
    sb=(MB*sb+AB)%256
    local mid=(invb[c]-sb-KB[k]-db-pb)%256
    pb=c
    sa=(MA*sa+AA)%256
    local p=(inva[mid]-sa-KA[k]-da-pa)%256
    pa=mid
    hh=(hh*33+p)%4294967296
    out[i]=chr[p]
  end
  return table.concat(out),hh
end`;
}


  return { makeRng, makeCipher, encrypt, decrypt, rollingHash, b64encode, b64decode,
    luaStr, luaByteStr, numExpr, splitStr, luaDecryptFn, luaDecrypt2, luaTables,
    luaInvSbox, shuffled, u32 };
  })();

  const DELIVERY = (function (C) {

// Compact secure delivery. Authorisation and payload encryption are independent
// of cosmetic string splitting; do not add legacy obfuscator wrappers here.
const deBrand = text => require('./kingmor-lua').compact(text);

const PART_CHARS = 160 * 1024;   // base64 chars per part (~120KB raw)
const INLINE_MAX = 0; // No bootstrap, including Free Mode, may contain user payload bytes.

function deriveDelivery(secret, seedHex) {
  const seedBuf = crypto.createHmac('sha256', String(secret || 'kingmor'))
    .update('kmx-delivery:' + String(seedHex)).digest();
  const nextBytes = C.makeRng(seedBuf);
  const A = C.makeCipher(nextBytes);
  const B = C.makeCipher(nextBytes);
  return { A, B, alpha: A.alpha };
}

function encodePayload(plainBuf, det) {
  return C.b64encode(C.encrypt(C.encrypt(plainBuf, det.A), det.B), det.alpha);
}

/** rolling checksum shared with Lua fnv33() */
function checksum(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 33 + str.charCodeAt(i)) % 4294967296;
  return h;
}
function checkHex(str) { return checksum(str).toString(16).padStart(8, '0'); }

// ---------- stateless, authenticated-encrypted delivery tickets ----------
// A public bootstrap gets a *challenge*, not a paid delivery grant. Only the
// server can exchange it for a paid grant after validating the key and HWID.
// Tokens contain scoped references, never a raw key or HWID.
function newSession(secret, meta, ttlMs = 15 * 60 * 1000) {
  const body = {
    t: String(meta.kind || 'challenge'),
    m: meta.kind === 'runtime' ? String(meta.mode || '') : '',
    s: String(meta.scriptId || ''),
    sd: String(meta.seedHex || ''),
    p: Number(meta.psz || PART_CHARS),
    n: Number(meta.np || 1),
    v: String(meta.sourceVersion || ''),
    a: String(meta.accessRevision || ''),
    k: String(meta.keyRef || ''),
    h: String(meta.hwidRef || ''),
    r: String(meta.resetEpoch || ''),
    b: String(meta.payloadHash || ''),
    c: String(meta.plainHash || ''),
    e: Number(meta.expiresAt) || Date.now() + ttlMs,
  };
  const key = crypto.createHmac('sha256', String(secret)).update('kmx-delivery-ticket-v2').digest();
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  cipher.setAAD(Buffer.from('kmx-delivery-v2'));
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(body), 'utf8'), cipher.final()]);
  return 'v2.' + Buffer.concat([nonce, cipher.getAuthTag(), encrypted]).toString('base64url');
}

function readSession(secret, tok) {
  if (typeof tok !== 'string' || tok.length > 4096 || !/^v2\.[A-Za-z0-9_-]+$/.test(tok)) return null;
  try {
    const encoded = tok.slice(3);
    const raw = Buffer.from(encoded, 'base64url');
    if (raw.length < 29 || raw.toString('base64url') !== encoded) return null;
    const key = crypto.createHmac('sha256', String(secret)).update('kmx-delivery-ticket-v2').digest();
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
    decipher.setAAD(Buffer.from('kmx-delivery-v2'));
    decipher.setAuthTag(raw.subarray(12, 28));
    const body = JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'));
    if (!body || !['challenge', 'paid', 'free', 'runtime'].includes(body.t) ||
        !body.s || (body.t === 'runtime'
          ? (!['paid', 'free'].includes(body.m) || body.sd !== '' || !body.v)
          : !/^[0-9a-f]{12}$/.test(body.sd)) || body.p !== PART_CHARS ||
        !Number.isSafeInteger(body.n) || body.n < 1 || body.n > 10000 ||
        !Number.isFinite(body.e) || body.e <= Date.now() ||
        (body.a !== undefined && typeof body.a !== 'string') ||
        (body.a && !/^[0-9a-f]{32}$/.test(body.a)) ||
        (body.k && !/^[0-9a-f]{64}$/.test(body.k)) ||
        (body.h && !/^[0-9a-f]{64}$/.test(body.h)) ||
        (body.b && !/^[0-9a-f]{8}$/.test(body.b)) ||
        (body.c && !/^[0-9a-f]{8}$/.test(body.c))) return null;
    return {
      kind: body.t, ...(body.t === 'runtime' ? { mode: body.m } : {}),
      scriptId: String(body.s), seedHex: body.sd, psz: body.p, np: body.n,
      sourceVersion: String(body.v || ''), accessRevision: String(body.a || ''), keyRef: String(body.k || ''),
      hwidRef: String(body.h || ''), resetEpoch: String(body.r || ''), payloadHash: String(body.b || ''),
      plainHash: String(body.c || ''), expiresAt: body.e,
    };
  } catch { return null; }
}

/** Build one part (or the whole payload) as `hex8 + base64chunk`. */
function partResponse(b64, partNum, psz) {
  const start = (Math.max(1, partNum) - 1) * psz;
  if (start >= b64.length) return '';
  const slice = b64.slice(start, start + psz);
  return checkHex(slice) + slice;
}
function singleResponse(b64) {
  return checkHex(b64) + b64;
}

function uniqName(used) {
  for (;;) {
    const s = '_' + crypto.randomBytes(3).toString('hex');
    if (!used.has(s)) { used.add(s); return s; }
  }
}

/** Lua: char table, inverse s-boxes, custom base64, double-layer decryptor */
function luaCryptoBlock(det, N) {
  const { A, B } = det;
  const names = { CHR: N.CHR, AL: N.ALPHA, B64: N.B64 };
  // Share the exact decoder and cipher implementations with standalone OBF.
  // The output format, two independent cipher layers and checks stay the same.
  return C.luaTables(A, names) + C.luaInvSbox(A, N.INVA) + C.luaInvSbox(B, N.INVB) + `
local function ${N.UNHX}(s)
  local v=0.0
  for i=1,#s do v=v*16+tonumber(string.sub(s,i,i),16) end
  return v
end
local function ${N.FNV}(s)
  local h=0
  local byte=string.byte
  for i=1,#s do h=(h*33+byte(s,i))%4294967296 end
  return h
end` + C.luaDecrypt2(N.DEC, A, B, { CHR: N.CHR, INVA: N.INVA, INVB: N.INVB });
}

/**
 * Build the bootstrap served from /api/loader/:id.lua
 */
function tagForLoader(o) {
  // opaque build tag: a readable "-- Kingmor loader" line is a fingerprint
  const raw = 'L|' + String((o && o.sid) || '') + '|' + String((o && o.seedHex) || '') + '|' + Date.now();
  const key = 'kmv|ld|2026';
  const buf = Buffer.from(raw, 'utf8');
  // random salt in the stream: no two loaders start with the same characters
  const salt = crypto.randomBytes(5);
  const out = Buffer.allocUnsafe(buf.length);
  for (let i = 0; i < buf.length; i++) {
    out[i] = buf[i] ^ key.charCodeAt((i + salt[0]) % key.length) ^ (((i + salt[1]) * 29) & 127);
  }
  return Buffer.concat([out, salt]).toString('base64')
    .replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

// Three public auth-code factories (free / global-key / URL-key). Fresh signed
// tickets and policy state are always supplied per request, never cached.
const authorizationFactories = new Map();
function buildSecureLoader(o) {
  if (!o || !o.guardLua || !String(o.guardLua).trim()) throw new Error('Compiled guard unavailable');
  const secret = String(o.secret || 'kingmor');
  const plainBuf = Buffer.from(String(o.plain || ''), 'utf8');
  const seedHex = crypto.randomBytes(6).toString('hex');
  const det = deriveDelivery(secret, seedHex);
  const b64 = encodePayload(plainBuf, det);
  const np = Math.max(1, Math.ceil(b64.length / PART_CHARS));
  // Free bootstraps must not become permanent offline copies after disable.
  // Every payload is fetched separately under the current committed policy.
  const inline = false;
  const payloadHash = checkHex(b64);
  const plainHash = C.rollingHash(plainBuf).toString(16).padStart(8, '0');

  const used = new Set();
  const N = {
    CHR: uniqName(used), INVA: uniqName(used), INVB: uniqName(used), ALPHA: uniqName(used),
    B64: uniqName(used), DEC: uniqName(used), FNV: uniqName(used), UNHX: uniqName(used), SH: uniqName(used),
    GET: uniqName(used), DIE: uniqName(used), LP: uniqName(used), LP2: uniqName(used),
    GUARD: uniqName(used), CORE: uniqName(used), URL: uniqName(used), TICKET: uniqName(used), KICK: uniqName(used),
    PARTS: uniqName(used), PAYHASH: uniqName(used), PLAINHASH: uniqName(used),
    PACK: uniqName(used), RESULT: uniqName(used), LEASE: uniqName(used),
  };

  const uk = normalizeKey(o.userKey);
  const useGlobalKey = !o.freeMode && !uk;
  const dtok = newSession(secret, {
    kind: o.freeMode ? 'free' : 'challenge', scriptId: o.scriptId, seedHex,
    psz: PART_CHARS, np, sourceVersion: o.sourceVersion || '', accessRevision: o.accessRevision || '', payloadHash, plainHash,
    keyRef: uk ? keyReference(secret, o.scriptId, uk) : '',
  }, o.freeMode ? 15 * 60 * 1000 : 5 * 60 * 1000);

  const keyResolve = o.freeMode ? 'local uk = ""' : useGlobalKey ? `
local uk = nil
do
  local names = {${luaByteString('script_key')}, ${luaByteString('ScriptKey')}, ${luaByteString('KINGMOR_KEY')}}
  local envs = {}
  pcall(function() if type(getgenv) == "function" then local g = getgenv() if type(g) == "table" then envs[#envs+1] = g end end end)
  pcall(function() if type(getfenv) == "function" then local f = getfenv(0) if type(f) == "table" then envs[#envs+1] = f end end end)
  if type(_G) == "table" then envs[#envs+1] = _G end
  pcall(function() if type(shared) == "table" then envs[#envs+1] = shared end end)
  for i = 1, #envs do
    for j = 1, #names do
      local v = envs[i][names[j]]
      if type(v) == "string" and #v >= 4 then uk = v break end
    end
    if uk then break end
  end
end
if type(uk) ~= "string" or #uk < 4 or #uk > 256 then
  -- No key is an auth refusal, not a transport hiccup: the player must be
  -- kicked (LuaArmor-style), not left with a console warn and a dead loader.
  return tostring(${luaByteString(KICK.NO_KEY)})
end
uk = string.lower((tostring(uk):gsub("^%s+", ""):gsub("%s+$", "")))` : 'local uk = ""';

  const hwidBlock = `
local hwid = ""
do
  local svc = nil
  pcall(function() svc = game:GetService("RbxAnalyticsService") end)
  if svc then pcall(function() local v = svc:GetClientId() if v ~= nil then hwid = tostring(v) end end) end
  if hwid == "" and svc then pcall(function() local v = svc:GetSessionId() if v ~= nil then hwid = tostring(v) end end) end
  if hwid == "" then pcall(function() if type(gethwid) == "function" then hwid = tostring(gethwid()) end end) end
  if hwid == "" then pcall(function() if type(get_hwid) == "function" then hwid = tostring(get_hwid()) end end) end
  if hwid == "" then pcall(function() local u = game:GetService("UserInputService") if u then hwid = "u" .. tostring(u.TouchEnabled) end end) end
  if hwid == "" then hwid = "unknown" end
end
local function nap(t)
  pcall(function()
    if type(task) == "table" and type(task.wait) == "function" then task.wait(t)
    elseif type(wait) == "function" then wait(t) end
  end)
end`;

  const httpBlock = `
local ${N.GET}
do
  local list = {}
  local function add(f) if type(f) == "function" then list[#list+1] = f end end
  add(function(u) return game:HttpGet(u, true) end)
  add(function(u) return game:HttpGetAsync(u) end)
  add(function(u)
    local ok, h = pcall(function() return game:GetService("HttpService") end)
    if ok and h and type(h.GetAsync) == "function" then return h:GetAsync(u, true) end
  end)
  if type(request) == "function" then
    add(function(u)
      local r = request({Url = u, Method = "GET", Headers = {["User-Agent"] = "Roblox/WinInet"}})
      if type(r) == "table" then return r.Body or r.body end
      if type(r) == "string" then return r end
    end)
  end
  if type(http_request) == "function" then
    add(function(u)
      local r = http_request({Url = u, Method = "GET"})
      if type(r) == "table" then return r.Body or r.body end
      if type(r) == "string" then return r end
    end)
  end
  if type(syn) == "table" and type(syn.request) == "function" then
    add(function(u)
      local r = syn.request({Url = u, Method = "GET"})
      if type(r) == "table" then return r.Body or r.body end
    end)
  end
  if type(http) == "table" and type(http.request) == "function" then
    add(function(u)
      local r = http.request({Url = u, Method = "GET"})
      if type(r) == "table" then return r.Body or r.body end
    end)
  end
  if type(httpget) == "function" then add(function(u) return httpget(u) end) end
  ${N.GET} = function(url)
    local last = ${luaByteString('no http transport')}
    for i = 1, #list do
      local ok, res = pcall(list[i], url)
      if ok and type(res) == "string" and #res > 0 then return res end
      if ok then last = ${luaByteString('empty response')} else last = tostring(res) end
    end
    return nil, last
  end
end`;

  const ticketInit = o.freeMode
    ? `local ${N.TICKET},${N.PARTS},${N.PAYHASH},${N.PLAINHASH}=kmAuthConfig.token,kmAuthConfig.parts,kmAuthConfig.payloadHash,kmAuthConfig.plainHash`
    : `local ${N.TICKET},${N.PARTS},${N.PAYHASH},${N.PLAINHASH}`;
  const urlBlock = `local function ${N.URL}(s)
  return (tostring(s or ""):gsub("([^%w%-_%.~])", function(c) return string.format("%%%02X", string.byte(c)) end))
end`;
  // Proof is bound to this short-lived challenge and HWID. Unlike a raw key,
  // it cannot authorize a different challenge; legacy loaders remain accepted.
  const proofBlock = useGlobalKey ? `${KM_AUTH_PROOF_LUA}
local kp = kmProof(uk, ${luaByteString('kingmor-proof-v1\n')} .. kmAuthConfig.token .. ${luaByteString('\n')} .. hwid)
uk = nil` : 'local kp = ""';
  const keyQuery = useGlobalKey ? ` .. ${luaByteString('&proof=')} .. ${N.URL}(kp)` : '';
  const postKey = useGlobalKey ? `fields[${luaByteString('proof')}]=kp` : '';
  const hwidCheck = o.freeMode ? '' : `
do
  ${proofBlock}
  local body, err
  local fields = {}
  fields[${luaByteString('scriptId')}]=kmAuthConfig.sid
  fields[${luaByteString('hwid')}]=hwid
  fields[${luaByteString('challenge')}]=kmAuthConfig.token
  ${postKey}
  local json = nil
  pcall(function() json=game:GetService("HttpService"):JSONEncode(fields) end)
  if type(json)=="string" and #json>0 then
    local senders={}
    local function add(f) if type(f)=="function" then senders[#senders+1]=f end end
    add(request) add(http_request)
    if type(syn)=="table" then add(syn.request) end
    if type(http)=="table" then add(http.request) end
    for attempt=1,3 do
      for i=1,#senders do
        local ok, response=pcall(senders[i], {Url=kmAuthConfig.hwidUrl, Method="POST",
          Headers={["Content-Type"]="application/json"}, Body=json})
        if ok and type(response)=="table" then
          local status=tonumber(response.StatusCode or response.Status or response.status_code)
          if status~=404 and status~=405 and status~=501 then body=response.Body or response.body end
        elseif ok and type(response)=="string" then body=response end
        if type(body)=="string" and #body>0 then break end
      end
      if type(body)=="string" and #body>0 then break end
      if #senders>0 then nap(0.4*attempt) end
    end
  end
  if type(body)~="string" or #body==0 then
    local url = kmAuthConfig.hwidUrl .. ${luaByteString('?scriptId=')} .. ${N.URL}(kmAuthConfig.sid) .. ${luaByteString('&challenge=')} .. kmAuthConfig.token${keyQuery} .. ${luaByteString('&hwid=')} .. ${N.URL}(hwid)
    for attempt = 1, 3 do
      body, err = ${N.GET}(url)
      if type(body) == "string" and #body > 0 then break end
      nap(0.4 * attempt)
    end
  end
  if type(body) ~= "string" or #body == 0 then
    @@DIE@@(${luaByteString('HWID Check Failed (network)')})
    return
  end
  local data = nil
  pcall(function() data = game:GetService("HttpService"):JSONDecode(body) end)
  if type(data) ~= "table" or not data[${luaByteString('valid')}] then
    local reason = (type(data) == "table" and data[${luaByteString('reason')}]) or ${luaByteString('Invalid Key')}
    -- Auth refusals must reach the player as a kick (key/HWID/blacklist/
    -- maintenance), not a console warn. Hand the reason to the loader head,
    -- which kicks outside the VM. Other failures keep the warn-only DIE.
    return tostring(reason)
  end
  ${N.TICKET}=data[${luaByteString('deliveryToken')}]
  ${N.PARTS}=tonumber(data[${luaByteString('parts')}])
  ${N.PAYHASH}=data[${luaByteString('payloadHash')}]
  ${N.PLAINHASH}=data[${luaByteString('plainHash')}]
  if type(${N.TICKET}) ~= "string" or type(${N.PARTS}) ~= "number" or ${N.PARTS} < 1 or
     type(${N.PAYHASH}) ~= "string" or type(${N.PLAINHASH}) ~= "string" then
    @@DIE@@(${luaByteString('Authorization unavailable')})
    return
  end
end`;

  const preflightLp = `local ${N.LP}
do
  local envs = {}
  pcall(function() if type(getgenv) == "function" then envs[#envs+1] = getgenv() end end)
  pcall(function() if type(getfenv) == "function" then envs[#envs+1] = getfenv(0) end end)
  if type(_G) == "table" then envs[#envs+1] = _G end
  local n1, n2 = "load" .. "string", "lo" .. "ad"
  for i = 1, #envs do
    local e = envs[i]
    if type(e) == "table" then
      local f = e[n1] or e[n2]
      if type(f) == "function" then ${N.LP} = f break end
    end
  end
end`;

  const partBase = o.base + '/api/loader/' + encodeURIComponent(o.scriptId) + '.lua?pack=1&part=';
  const singleUrl = o.base + '/api/loader/' + encodeURIComponent(o.scriptId) + '.lua?single=1&dtok=';

  // Prefer the already-authorized single endpoint for moderately large builds.
  // Very large replies can exceed executor limits, so keep parts-first above
  // 32 parts; failed/truncated single replies still use the original retry path.
  const acquirePack = `local ${N.SH}
do
  local np = ${N.PARTS}
  local base = ${luaByteString(partBase)} .. "@@PARTNUM@@" .. ${luaByteString('&dtok=')} .. ${N.TICKET}
  local single = ${luaByteString(singleUrl)} .. ${N.TICKET}
  local function take(res, err)
    if type(res) ~= "string" or #res < 9 then return nil, tostring(err or res or "empty") end
    local hx = string.sub(res, 1, 8)
    local okNum = true
    pcall(function() if tonumber(hx, 16) == nil then okNum = false end end)
    if not okNum then return nil, "message" end
    local want = ${N.UNHX}(hx)
    local body = string.sub(res, 9)
    local actual = ${N.FNV}(body) % 4294967296
    if actual ~= want then return nil, "checksum" end
    return body, nil, actual
  end
  local function fetchAll()
    if ${N.LP} == nil then return nil, ${luaByteString('no loader')} end
    local res, err = ${N.GET}(single)
    local body, why, actual = take(res, err)
    if body == nil then return nil, why end
    if body ~= "" and actual ~= ${N.UNHX}(${N.PAYHASH}) then
      return nil, ${luaByteString('payload hash')}
    end
    return { body, h = actual }
  end
  local all = nil
  if np > 1 and np <= 32 then all = fetchAll() end
  local got = {}
  local missing = nil
  if all == nil then for i = 1, np do
    local body, lastErr, actual = nil, nil, nil
    local refused = nil
    for attempt = 1, 6 do
      local res, err = ${N.GET}(string.gsub(base, "@@PARTNUM@@", tostring(i)))
      if type(res) == "string" and #res == 0 then
        body = ""
        break
      end
      body, lastErr, actual = take(res, err)
      if body ~= nil then break end
      if lastErr == "message" then refused = res break end
      nap(0.25 * attempt)
    end
    if refused ~= nil then
      ${N.LEASE}.cancel()
      -- A refused part is answered with the server's own kick/warn snippet. Run
      -- it so the player sees the real reason (expired key, blacklist, ...) and
      -- not a generic delivery error. Anything that is not runnable Lua is
      -- still reported as a rejected delivery.
      local ran = false
      pcall(function()
        local f = ${N.LP}(refused)
        if type(f) == "function" then f() ran = true end
      end)
      if not ran then @@DIE@@(${luaByteString('Delivery rejected')}) end
      return
    end
    if body == nil then
      missing = tostring(i)
      break
    end
    got[i] = body
    if np == 1 then got.h = actual end
  end end
  if all ~= nil then
    ${N.SH} = all
  elseif missing == nil then
    ${N.SH} = got
  else
    local all, why = fetchAll()
    if all == nil then
      @@DIE@@(${luaByteString('Download failed part ')} .. missing)
      return
    end
    ${N.SH} = all
  end
end`;

  const assemble = `
local ok, plain, why = (function()
  local sh = ${N.SH}
  if type(sh) ~= "table" then return false, nil, ${luaByteString('no payload')} end
  local joined = #sh == 1 and (sh[1] or "") or table.concat(sh)
  local shHash = #sh == 1 and sh.h or nil
  sh = nil
  ${N.SH} = nil
  if #joined == 0 then return false, nil, ${luaByteString('empty payload')} end
  local expect = ${N.UNHX}(${N.PAYHASH})
  local actualHash = shHash or (${N.FNV}(joined) % 4294967296)
  if expect ~= nil and actualHash ~= expect then
    return false, nil, ${luaByteString('payload checksum mismatch')}
  end
  local raw = ${N.B64}(joined)
  joined = nil
  local out, outHash = (${N.DEC})(raw)
  raw = nil
  if type(out) ~= "string" or #out == 0 then return false, nil, ${luaByteString('decrypt failed')} end
  local ph = ${N.UNHX}(${N.PLAINHASH})
  if ph ~= nil and outHash ~= ph then
    return false, nil, ${luaByteString('integrity mismatch')}
  end
  return true, out, nil
end)()
if not ok then
  @@DIE@@(${luaByteString('Payload error: ')} .. tostring(why))
  return
end
do
  local sess = {ok = true, policy = ${GUARD_POLICY_VERSION}, check = ${N.LEASE}.check, sid = ${luaByteString(String(o.scriptId || ''))}, scriptId = ${luaByteString(String(o.scriptId || ''))}, t = 0}
  ${N.LEASE}.attach(sess)
  pcall(function() if type(os) == "table" and type(os.clock) == "function" then sess.t = os.clock() end end)
  local function setg(name, value)
    pcall(function() if type(getgenv) == "function" then local g = getgenv() if type(g) == "table" then g[name] = value end end end)
    pcall(function() if type(_G) == "table" then _G[name] = value end end)
  end
  setg(${luaByteString('_KM_AUTH')}, sess)
  setg(${luaByteString('_KM_SID')}, sess.sid)
  setg(${luaByteString('_KM_BASE')}, ${luaByteString(String(o.base || ''))})
  setg(${luaByteString('_KM_HWID')}, hwid)
end
local fn, cerr = ${N.GUARD}[1](${N.LP}, plain)
plain = nil
if type(fn) ~= "function" then
  warn(${luaByteString('[Kingmor] compile: ')} .. tostring(cerr))
  @@DIE@@(${luaByteString('Script compile error')})
  return
end
local function ${N.PACK}(...) return {n=select('#', ...), ...} end
local ${N.RESULT} = ${N.PACK}(${N.GUARD}[2](fn, ${o.legacyGuard === true ? 'true' : 'false'}, ...))
fn = nil
if not ${N.RESULT}[1] then
  if ${N.RESULT}[3] then warn(${luaByteString('[Kingmor] runtime: ')} .. tostring(${N.RESULT}[2])) return end
  error(${N.RESULT}[2], 0)
end
return (table.unpack or unpack)(${N.RESULT}, 2, ${N.RESULT}.n)`;

  // Only the compiled VM chunk is delivered. No readable-policy fallback.
  // buildChunk(ret) emits a *call expression* `(function() ... end)()`.
  // Dropping it into an IIFE as a bare statement discards its values, so the
  // guard table was always nil ("Protection unavailable"). Forward the result.
  const guardBoot = `${N.GUARD}=(function()\nreturn ${String(o.guardLua).replace(/\s+$/, '')}\nend)()\nif type(${N.GUARD}) ~= "table" or type(${N.GUARD}[1]) ~= "function" or type(${N.GUARD}[2]) ~= "function" then\n  ${N.DIE}(${luaByteString('Protection unavailable')})\n  return\nend`;

  // Network, compile, and integrity errors are not evidence of dumping.
  const dieDef = `local function ${N.DIE}(msg)
  warn(${luaByteString('[Kingmor] ')} .. tostring(msg))
  return false
end`;
  // Plain-Lua kick (not VM-compiled) used when the server refuses the key:
  // invalid/expired/revoked key, HWID mismatch or limit, blacklist, maintenance,
  // disabled script. Player:Kick shows the reason in the disconnect dialog; the
  // warn covers executors that block Kick. Instances are userdata, so never
  // type-check them as tables.
  const kickDef = `local function ${N.KICK}(msg)
  if ${N.LEASE} then ${N.LEASE}.cancel() end
  local reason = ${luaByteString('[Kingmor] ')} .. tostring(msg)
  local ok, players = pcall(game.GetService, game, ${luaByteString('Players')})
  if ok and players ~= nil then
    local okP, player = pcall(function() return players[${luaByteString('LocalPlayer')}] end)
    if okP and player ~= nil then
      local okK, kick = pcall(function() return player[${luaByteString('Kick')}] end)
      if okK and type(kick) == "function" then pcall(kick, player, reason) end
    end
  end
  warn(reason)
  return false
end`;
  // Compile the key resolution, HWID check, and transport policy into the VM;
  // never fall back to shipping this auth source when compilation fails.
  const authSource = `${dieDef}\n${hwidBlock}\n${keyResolve}\n${httpBlock}\n${urlBlock}\n${ticketInit}\n${hwidCheck}\n${preflightLp}
return {hwid,${N.GET},${N.TICKET},${N.PARTS},${N.PAYHASH},${N.PLAINHASH},${N.LP},nap}`.replace(/@@DIE@@/g, N.DIE);
  const authMode=o.freeMode?'free':useGlobalKey?'global-key':'url-key';
  let authFactory=authorizationFactories.get(authMode);
  if (!authFactory) {
    authFactory=KINGMOR.buildChunk({source:'return function(kmAuthConfig)\n'+authSource+'\nend',expression:true}).lua.trim();
    if (!authFactory) throw new Error('Compiled authorization unavailable');
    authorizationFactories.set(authMode,authFactory);
  }
  const authLua='('+authFactory+')({sid='+luaByteString(o.scriptId)+',token='+JSON.stringify(dtok)+
    ',parts='+np+',payloadHash='+JSON.stringify(payloadHash)+',plainHash='+JSON.stringify(plainHash)+
    ',hwidUrl='+luaByteString(o.base+'/api/hwid/check')+'})';
  // Same rule as guardBoot: the compiled auth chunk is a call expression.
  // Without `return` the outer IIFE yielded nil and the loader exited silently
  // at the type check below (no kick, no warn, nothing ran).
  // Failed downloads/integrity/compilation must not leave an unused monitor
  // renewing forever. Auth runs before a lease exists; only the outer DIE
  // cancels it. Keep the lease if user code has already registered callbacks.
  const head = `local ${N.GUARD},${N.LEASE}
${dieDef.replace('  warn(', `  if ${N.LEASE} then ${N.LEASE}.cancel() end\n  warn(`)}
${kickDef}
local ${N.CORE}=(function()\nreturn ${authLua}\nend)()
if type(${N.CORE})~="table" then
  if type(${N.CORE})=="string" then ${N.KICK}(${N.CORE}) else ${N.DIE}(${luaByteString('Authorization unavailable')}) end
  return
end
local hwid,${N.GET},${N.TICKET},${N.PARTS},${N.PAYHASH},${N.PLAINHASH},${N.LP},nap =
  ${N.CORE}[1],${N.CORE}[2],${N.CORE}[3],${N.CORE}[4],${N.CORE}[5],${N.CORE}[6],${N.CORE}[7],${N.CORE}[8]
${N.CORE}=nil
`;
  const leaseBoot = `${N.LEASE}=${require('./runtime-lease-client')}({
    sid=${luaByteString(String(o.scriptId || ''))}, url=${luaByteString(o.base + '/api/runtime/lease')},
    token=${N.TICKET}, hwid=hwid, http=${N.GET}, kick=${N.KICK}, addition=${o.platformAddition === true ? 'true' : 'false'},
    decode=function(body) return game:GetService("HttpService"):JSONDecode(body) end,
  })
if not ${N.LEASE}.start() then return end
`;
  let lua = `${head}${leaseBoot}${guardBoot}
${luaCryptoBlock(det, N)}
${acquirePack}
${assemble}
`;

  lua = lua.replace(/@@DIE@@/g, N.DIE);
  // Standard Lua cannot index a table constructor (Luau can); the crypto
  // block's bit lookup is the last such spot. Parenthesize so the whole loader
  // parses outside Roblox as well.
  lua = lua.replace(/\{1,2,4,8,16,32,64,128\}\[/g, '({1,2,4,8,16,32,64,128})[');
  lua = deBrand(lua);
  return {
    lua, seedHex, b64, np, inline, payloadHash, plainHash, det,
    session: dtok, partChars: PART_CHARS,
  };
}


  return { deriveDelivery, encodePayload, buildSecureLoader, checksum, checkHex,
    newSession, readSession, partResponse, singleResponse, PART_CHARS, INLINE_MAX };
  })(C);

  return Object.assign({}, DELIVERY, { cipher: C });
})();
// ==================== END KINGMOR DELIVERY CIPHER ====================



// Shared Dashboard Protect gate; standalone Obf Kingmor never compiles it.
function kingmorGateSource(scriptId, returnsBoolean, platformAddition = false) {
  const sid = scriptId != null ? String(scriptId).trim() : "";
  const reject = returnsBoolean ? 'return false' : 'return';
  return `do
  local function __km_kick(msg)
    pcall(function()
      local lp = game:GetService("Players").LocalPlayer
      if lp then lp:Kick(${luaByteString('[Kingmor] ')} .. tostring(msg)) end
    end)
  end
  local auth = nil
  pcall(function()
    if type(getgenv) == "function" then
      local g = getgenv()
      if type(g) == "table" then auth = g[${luaByteString('_KM_AUTH')}] end
    end
  end)
  if type(auth) ~= "table" then
    pcall(function()
      if type(_G) == "table" then auth = _G[${luaByteString('_KM_AUTH')}] end
    end)
  end
  if type(auth) ~= "table" or auth.ok ~= true then
    __km_kick(${luaByteString('Unauthorized execution — use the official Kingmor loader')})
    ${reject}
  end
  local expect = ${luaByteString(sid)}
  if expect ~= "" then
    local got = tostring(auth.sid or auth.scriptId or "")
    if got ~= expect then
      __km_kick(${luaByteString('Loader script mismatch — this build is bound to another script id')})
      ${reject}
    end
  end
  if type(auth.t) ~= "number" or type(auth.policy) ~= "number" or auth.policy < ${GUARD_POLICY_VERSION} or type(auth.check) ~= "function" then
    __km_kick(${luaByteString('Loader out of date — copy the current loader and rejoin')})
    ${reject}
  end
  local checked, allowed, reason = pcall(auth.check${platformAddition ? ',true' : ''})
  if not checked or allowed ~= true then
    __km_kick(tostring(reason or ${luaByteString('Authorization required — use the official Kingmor loader')}))
    ${reject}
  end
end
${returnsBoolean ? 'return true' : ''}`;
}
function kingmorCompileResponse(error, consequence) {
  const line = Number(error.sourceLine);
  const valid = Number.isSafeInteger(line) && line > 0 && line <= 10000000;
  return {error: `Obf Kingmor could not compile this syntax${valid ? ` (near line ${line})` : ''}; ${consequence}.`, ...(valid ? {line} : {})};
}

const KINGMOR = require('./kingmor-engine')({cipher:KMX.cipher,guardSource:KM_GUARD_LUA,gateSource:kingmorGateSource});

function protectScript(source, mode, scriptId, macroId, extra = {}) {
  if (!normObfMode(mode)) {
    const error = new Error('Only Obf Kingmor is available; legacy engines have been removed');
    error.code = 'KM_ENGINE_RETIRED';
    throw error;
  }
  return KINGMOR.protect(source, {sid:String(scriptId || '').trim(), native:extra.native, requireSession:extra.requireSession === true});
}

function protectionWorkerError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

// Each build runs in a short-lived process. This keeps VM compiler allocations
// out of the long-lived web heap and returns the child heap to the OS on exit.
// A heap limit is not a total RSS limit (Buffers/native memory also count), so
// the input/output caps and one-build admission are still necessary.
function protectScriptIsolated(source, mode, scriptId, macroId, response, extra) {
  if (activeProtectionChild) return Promise.reject(protectionWorkerError("KM_BUILD_BUSY"));
  if (typeof source !== "string" || Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    return Promise.reject(protectionWorkerError("KM_BUILD_TOO_LARGE"));
  }
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = fork(__filename, ["--panelmor-protection-worker"], {
        execArgv: [`--max-old-space-size=${BUILD_HEAP_MB}`, `--max-semi-space-size=${BUILD_SEMISPACE_MB}`],
        // Compilation needs no production DB, bot, OAuth or API credentials.
        env: { PATH: process.env.PATH || "", DATA_DIR, API_SECRET: "isolated-compiler",
          DATABASE_URL: "postgres://127.0.0.1/panelmor-unused",
          PANELMOR_MAX_SOURCE_MB: String(MAX_SOURCE_BYTES / (1024 * 1024)),
          PANELMOR_BUILD_OUTPUT_MB: String(MAX_BUILD_OUTPUT_BYTES / (1024 * 1024)) },
        stdio: ["ignore", "ignore", "ignore", "ipc"],
      });
    } catch {
      reject(protectionWorkerError("KM_BUILD_UNAVAILABLE"));
      return;
    }
    activeProtectionChild = child;
    let message = null, ended = false, timedOut = false, cancelled = false, forcedError = null;
    const timeout = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, BUILD_TIMEOUT_MS);
    timeout.unref?.();
    const onClose = () => {
      if (!response.writableEnded) { cancelled = true; child.kill("SIGKILL"); }
    };
    if (response) response.once("close", onClose);
    const finish = (error, result) => {
      if (ended) return;
      ended = true;
      clearTimeout(timeout);
      if (response) response.removeListener("close", onClose);
      if (activeProtectionChild === child) activeProtectionChild = null;
      if (error) reject(error); else resolve(result);
    };
    const abort = () => {
      forcedError = protectionWorkerError("KM_BUILD_UNAVAILABLE");
      if (child.pid) child.kill("SIGKILL"); else finish(forcedError);
    };
    child.once("message", value => { message = value; });
    child.once("error", abort);
    child.once("exit", code => {
      if (forcedError) return finish(forcedError);
      if (cancelled) return finish(protectionWorkerError("KM_BUILD_CANCELLED"));
      if (timedOut) return finish(protectionWorkerError("KM_BUILD_TIMEOUT"));
      if (code !== 0 || !message || typeof message !== "object") {
        return finish(protectionWorkerError("KM_BUILD_UNAVAILABLE"));
      }
      if (!message.ok) {
        const error = protectionWorkerError(message.code === "KM_KINGMOR_COMPILE" ? "KM_KINGMOR_COMPILE" :
          message.code === "KM_ENGINE_RETIRED" ? "KM_ENGINE_RETIRED" :
          message.code === "KM_BUILD_TOO_LARGE" ? "KM_BUILD_TOO_LARGE" : "KM_BUILD_COMPILE");
        if (Number.isSafeInteger(message.line)) error.sourceLine = message.line;
        return finish(error);
      }
      if (typeof message.lua !== "string" || !message.lua.trim() ||
          Buffer.byteLength(message.lua, "utf8") > MAX_BUILD_OUTPUT_BYTES) {
        return finish(protectionWorkerError("KM_BUILD_TOO_LARGE"));
      }
      finish(null, { lua: message.lua, meta: message.meta });
    });
    try {
      child.send({ source, mode, scriptId, macroId, extra }, error => { if (error) abort(); });
    } catch {
      abort();
    }
  });
}

function replyProtectionResourceError(res, error) {
  if (error.code === "KM_BUILD_BUSY") {
    res.set("Retry-After", "5");
    res.status(429).json({ error: "A protection build is already running. Please retry shortly." });
  } else if (error.code === "KM_BUILD_TOO_LARGE") {
    res.status(413).json({ error: `Source or protected output is too large. Limits: ${MAX_SOURCE_BYTES / (1024 * 1024)} MB source, ${MAX_BUILD_OUTPUT_BYTES / (1024 * 1024)} MB output.` });
  } else if (["KM_BUILD_UNAVAILABLE", "KM_BUILD_TIMEOUT", "KM_BUILD_CANCELLED"].includes(error.code)) {
    res.set("Retry-After", "5");
    res.status(503).json({ error: "Protection exceeded available resources or timed out. No build was saved; retry or use a larger deployment." });
  } else return false;
  return true;
}

function obfuscateByMode(source, mode, scriptId, macroId) {
  return protectScript(source, mode, scriptId, macroId).lua;
}

function createDeliverySession(meta) {
  const exp = Date.now() + 150_000;
  const body = {
    sid: String(meta.scriptId || ""),
    kh: String(meta.keyHex || ""),
    seed: Number(meta.seed) >>> 0,
    psz: Number(meta.psz) || 150 * 1024,
    exp,
  };
  const payload = Buffer.from(JSON.stringify(body)).toString("base64url");
  const sig = crypto.createHmac("sha256", String(API_SECRET)).update(payload).digest("base64url");
  return payload + "." + sig;
}
function getDeliverySession(tok) {
  if (!tok || typeof tok !== "string" || !tok.includes(".")) return null;
  const [payload, sig] = tok.split(".");
  if (!payload || !sig) return null;
  const expect = crypto.createHmac("sha256", String(API_SECRET)).update(payload).digest("base64url");
  // timing-safe compare
  try {
    const a = Buffer.from(expect);
    const b = Buffer.from(sig);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  } catch {
    return null;
  }
  let body;
  try {
    body = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!body || body.exp < Date.now()) return null;
  return {
    scriptId: body.sid,
    keyHex: body.kh,
    seed: body.seed >>> 0,
    psz: body.psz,
    exp: body.exp,
  };
}

function scrambleSlice(plainBuf, key, seed, start, length) {
  let s = seed >>> 0;
  for (let i = 0; i < start; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
  }
  const end = Math.min(start + length, plainBuf.length);
  const out = Buffer.allocUnsafe(Math.max(0, end - start));
  for (let i = 0; i < out.length; i++) {
    const gi = start + i;
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const k = key[gi & 31];
    const drift = ((s & 255) ^ ((gi * 131) & 255)) & 255;
    out[i] = plainBuf[gi] ^ k ^ drift;
  }
  return out;
}
/** Full-buffer scramble — must match decrypt() in the loader bootstrap */
function scrambleBuffer(plainBuf, key, seed) {
  if (!Buffer.isBuffer(plainBuf)) plainBuf = Buffer.from(String(plainBuf || ""), "utf8");
  if (!Buffer.isBuffer(key)) key = Buffer.from(key);
  return scrambleSlice(plainBuf, key, seed, 0, plainBuf.length);
}


/**
 * Reliable multi-instance loader:
 * - Key/seed embedded in tiny bootstrap (no shared /tmp cache)
 * - Each part request re-reads source + scrambleSlice (any Railway replica works)
 * - Small chunks + retries + multi transport
 */
/**
 * Loader bootstrap builder (KMX delivery v7).
 * Fixes the old "Download failed part N" / "Decode failed" / "Delivery expired"
 * chain: parts are checksum-verified, retried with backoff, and fall back to a
 * single request; the whole payload is hash-verified before it is compiled.
 */
function buildSecureLoader(plain, userKey, freeModeFlag, base, scriptId, doObfuscate) {
  const guardLua = KINGMOR.buildGuardChunk({ sid: String(scriptId || ""), base: String(base || ""), hwid: "", arm: 180 }, { header: "" });
  const built = KMX.buildSecureLoader({
    guardLua,
    plain: String(plain || ""),
    userKey: String(userKey || ""),
    freeMode: !!freeModeFlag,
    base: String(base || ""),
    scriptId: String(scriptId || ""),
    secret: API_SECRET,
    // This legacy helper has no build-version metadata.
    legacyGuard: true,
  });
  if (!built || !built.lua || !String(built.lua).trim()) {
    throw new Error("Protect Error");
  }
  return KINGMOR.deBrand(built.lua);
}

// Per-replica cache of the encoded payload so a 40-part download only pays the
// encryption cost once (parts stay identical across requests / replicas).
const deliveryB64Cache = new Map();
function invalidateScriptDelivery(scriptId) {
  const id = String(scriptId);
  deliverySourceCache.delete(id);
  deliveryKeyCache.delete(id);
  for (const key of deliveryB64Cache.keys()) if (key.startsWith(id + '|')) deliveryB64Cache.delete(key);
  for (const key of protectedRebuildSkips.keys()) if (key.startsWith(JSON.stringify([id]).slice(0, -1) + ',')) protectedRebuildSkips.delete(key);
}
function deliveryB64For(scriptId, seedHex, psz, plainSource, version) {
  const key = scriptId + "|" + seedHex + "|" + (version || "");
  const hit = deliveryB64Cache.get(key);
  if (hit) return hit;
  const det = KMX.deriveDelivery(API_SECRET, seedHex);
  const b64 = KMX.encodePayload(Buffer.from(String(plainSource || ""), "utf8"), det);
  cacheBounded(deliveryB64Cache, key, b64, value => Buffer.byteLength(value, "utf8"), DELIVERY_ENCODED_CACHE_BYTES);
  return b64;
}


function generatePremiumKey() {
  const part = () => crypto.randomBytes(3).toString("hex").toUpperCase();
  return `KINGMOR-${part()}-${part()}-${part()}`;
}
function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
function fmtDate(d) {
  return new Date(d).toISOString().slice(0, 10);
}
function getBaseUrl(req) {
  if (PUBLIC_BASE_URL) return PUBLIC_BASE_URL;
  const protocol = req.protocol;
  const host = String(req.get("host") || "");
  if (!["http", "https"].includes(protocol) || !host || /[\/\\?#@<>\s]/.test(host)) return "";
  try {
    const origin = new URL(`${protocol}://${host}`);
    if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) return "";
    // Roblox executors refuse plain HTTP for HttpGet, so a build minted against
    // an http origin (or a LAN/localhost host) will always fail its auth check.
    // Surface it here instead of letting the loader kick the player.
    if (origin.protocol !== "https:" || /^(localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(origin.hostname)) {
      console.warn(
        `[obf] PUBLIC_BASE_URL is not a public HTTPS origin (${origin.origin}); `,
        "the compiled auth gate will not be reachable from Roblox."
      );
    }
    return origin.origin;
  } catch { return ""; }
}
function checkApiSecret(req) {
  const provided = req.headers["x-api-secret"];
  if (!provided || typeof provided !== "string") return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(API_SECRET);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
function requireAuth(req, res, next) {
  if (!req.session || !req.session.user) return res.redirect("/login");
  restoreSessionBotSelection(req.session);
  if (isAdminId(req.session.user.id)) {
    if (!req.session.selectedBot) req.session.selectedBot = req.session.user.selectedBot || PRIMARY_BOT_ID;
    req.session.discordJoined = true;
    req.session.discordJoinedGuildId = KINGMOR_GUILD_ID;
    return next();
  }
  // After login, user must select a bot first
  if (!req.session.selectedBot && req.path !== "/select-bot" && !req.path.startsWith("/api/")) {
    return res.redirect("/select-bot");
  }
  // After bot selection, user must join the official Discord server
  // (the /discord-join page itself is exempt to avoid a redirect loop)
  if (
    (!req.session.discordJoined || req.session.discordJoinedGuildId !== KINGMOR_GUILD_ID)
    && req.path !== "/discord-join"
    && !req.path.startsWith("/api/discord-join")
    && !req.path.startsWith("/api/")
    && !req.path.startsWith("/auth/")
    && !req.path.startsWith("/static/")
    && !req.path.startsWith("/health")
  ) {
    return res.redirect("/discord-join");
  }
  next();
}
function isAdmin(req, res, next) {
  if (!req.session || !req.session.user || !isAdminId(req.session.user.id)) {
    return res.status(403).send("Forbidden");
  }
  next();
}
function requireInternalSecret(req, res, next) {
  if (!checkApiSecret(req)) {
    console.warn(`Internal API rejected: bad/missing x-api-secret on ${req.method} ${req.path} from ${req.ip}`);
    return res.status(403).json({ error: "Forbidden" });
  }
  next();
}



// ==================== MAINTENANCE GATE ====================
async function maintenanceGate(req, res, next) {
  if (isAdminId(req.session?.user?.id)) return next();
  const route = String(req.path || '').toLowerCase().replace(/\/+$/, '') || '/';
  // Recovery/legal access is always reachable. These admin routes still apply
  // their own session-only authority; knowing the URL/secret grants no access.
  if (['/health','/ready','/login','/logout','/maintenance','/api/maintenance/status','/admin/maintenance','/api/admin/settings'].includes(route) ||
      route.startsWith('/auth/') || isPublicLegalPath(route)) return next();
  // Lua and lease protocols enforce committed maintenance themselves, using
  // HTTP 200 denials so HttpGet actually executes the safe kick/reason.
  if (/^\/(?:api\/loader|files\/loaders)\/[^/]+\.lua$/.test(route) ||
      ['/api/hwid/check','/api/runtime/lease','/api/guard/report'].includes(route)) return next();
  // Keep authenticated bot discovery, hydration, pending store flushes and
  // heartbeats alive. Maintenance pauses user operations, not database sync.
  // There is deliberately no extension-based or blanket internal-write bypass.
  if (route.startsWith('/api/') && checkApiSecret(req) &&
      (['GET','HEAD'].includes(req.method) || route === '/api/admin/guilds/update' || /^\/api\/internal\/store\/[^/]+$/.test(route))) return next();
  let settings;
  try { settings = await readMaintenanceSettings(); }
  catch {
    res.set({'Cache-Control':'no-store', 'Retry-After':'30'});
    if (route.startsWith('/api/')) return res.status(503).json({error:'Service temporarily unavailable. Please retry shortly.'});
    return res.status(503).type('html').send('<!doctype html><html lang="en"><title>Temporarily unavailable</title><h1>Temporarily unavailable</h1><p>Please retry shortly. <a href="/auth/discord">Admin sign-in</a></p></html>');
  }
  if (!MAINTENANCE.normalize(settings).maintenance) return next();
  res.set({'Cache-Control':'no-store', 'Retry-After':'30', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff', 'X-Robots-Tag':'noindex'});
  if (route.startsWith('/api/')) return res.status(503).json({error:'maintenance', code:'MAINTENANCE', message:MAINTENANCE.publicView(settings).message});
  return res.status(503).type('html').send(renderMaintenancePage(req, settings));
}
app.use(maintenanceGate);

// ==================== UI KIT ====================
const FONTS = '<link rel="preload" href="/fonts/kingmor-sans-latin.woff2" as="font" type="font/woff2" crossorigin>';


const FAVICON = `<link rel="icon" type="image/svg+xml" href="/kingmor-mark.svg">`;
const BRAND_MARK = `<span class="brand-mark" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v5c0 4.6 3 8.1 7.5 10 4.5-1.9 7.5-5.4 7.5-10V6L12 3Z"/><path d="m9.2 12 1.8 1.8 3.9-4"/></svg></span>`;
const UI_ICONS = {
  shield: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 4.5 6v5c0 4.6 3 8.1 7.5 10 4.5-1.9 7.5-5.4 7.5-10V6L12 3Z"/><path d="m9.2 12 1.8 1.8 3.9-4"/></svg>`,
  key: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="15" r="4"/><path d="m11 12 8-8 2 2-2 2 1.5 1.5-2.5 2.5-1.5-1.5-3 3"/></svg>`,
  layers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 9 5-9 5-9-5 9-5ZM3 12l9 5 9-5M3 16l9 5 9-5"/></svg>`,
  spark: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m12 3 1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3ZM19 15l.7 2.3L22 18l-2.3.7L19 21l-.7-2.3L16 18l2.3-.7L19 15Z"/></svg>`,
  monitor: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="13" rx="2"/><path d="M8 21h8M12 17v4"/></svg>`,
  bolt: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m13 2-8 11h6l-1 9 9-12h-6l0-8Z"/></svg>`,
  crown: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="m3 7 4 3 5-6 5 6 4-3-2 11H5L3 7ZM5.5 21h13"/></svg>`,
  person: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="8" r="3.3"/><path d="M5 20c.5-4 3.1-6 7-6s6.5 2 7 6"/></svg>`,
  calendar: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-12 4h.01m4 0h.01m-4 3h.01"/></svg>`,
  identity: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.7"/><path d="M6 15c.4-1.4 1.2-2 2.5-2s2.1.6 2.5 2m3-5h4m-4 4h4"/></svg>`,
  menu: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M4 7h16M4 12h16M4 17h16"/></svg>`,
  more: `<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>`,
  external: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17 17 7M8 7h9v9"/></svg>`,
  down: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v16m-6-6 6 6 6-6"/></svg>`,
  check: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12 4 4L19 6"/></svg>`,
  profile: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="3" width="16" height="18" rx="5"/><circle cx="12" cy="10" r="2.6"/><path d="M7.6 18c.6-2.4 2.3-3.6 4.4-3.6s3.8 1.2 4.4 3.6"/></svg>`,
};
function uiIcon(name) { return `<span class="km-icon" aria-hidden="true">${UI_ICONS[name]}</span>`; }

// Inline styles resolve URLs against the current page (including nested key
// routes); the standalone stylesheet resolves against itself on Pages too.
const CSS = fs.readFileSync(path.join(__dirname, 'web-theme.css'), 'utf8').replaceAll("url('fonts/", "url('/fonts/");

const SHARED_JS = `
function $(i){return document.getElementById(i);}
function toast(msg,type){try{var t=document.createElement('div');t.className='toast '+(type||'');t.setAttribute('role','status');t.textContent=msg;document.body.appendChild(t);setTimeout(function(){t.classList.add('show');},10);setTimeout(function(){t.classList.remove('show');setTimeout(function(){try{t.remove();}catch(e){}},300);},3400);}catch(e){}}
function toggleNav(){var n=$('navLinks'),b=$('navToggle');if(n){var open=n.classList.toggle('open');if(b)b.setAttribute('aria-expanded',String(open));}}
async function copyText(txt){try{await navigator.clipboard.writeText(txt);toast('Copied to clipboard','ok');}catch(e){toast('Copy failed','err');}}
document.addEventListener('click',function(e){
  var nav=$('navLinks'),button=$('navToggle');
  if(nav&&nav.classList.contains('open')&&e.target.closest&&!e.target.closest('.nav-links')&&!e.target.closest('.burger')){nav.classList.remove('open');if(button)button.setAttribute('aria-expanded','false');}
});
document.addEventListener('keydown',function(e){if(e.key==='Escape'){var nav=$('navLinks'),button=$('navToggle');if(nav)nav.classList.remove('open');if(button)button.setAttribute('aria-expanded','false');document.querySelectorAll('.nav-more[open],.account-menu[open]').forEach(function(x){x.open=false;});}});
`;

function activeLabel(active) {
  return ({ dashboard: "Dashboard", obf: "Obfuscator", mykeys: "My keys", team: "Team",
    analytics: "Activity", projects: "Projects", setup: "Bot setup", developer: "API tokens",
    guide: "Guide", pricing: "Pricing", privacy: "Privacy Policy", terms: "Terms of Service",
    admin: "Admin", redeem: "Redeem", profile: "Profile", changelog: "Changelog", backup: "Backup" })[active] || "Workspace";
}

// Custom dock glyphs. These are drawn here on purpose: phone emoji look
// different on every device, so the workspace ships its own artwork instead.
// Each glyph is a duotone SVG that picks up the violet palette.
function kmGlyph(id, body) {
  // Multiple notifications/events can use the same glyph. currentColor keeps
  // those repeats accessible without duplicate document-wide gradient IDs.
  return `<svg viewBox="0 0 24 24" role="presentation" focusable="false">${body.replaceAll('url(#kmg-' + id + ')', 'currentColor')}</svg>`;
}
const DOCK_GLYPHS = {
  dashboard: kmGlyph("dashboard",
    `<rect x="3.2" y="4" width="17.6" height="16" rx="5" fill="url(#kmg-dashboard)" opacity=".18"/>` +
    `<rect x="3.2" y="4" width="17.6" height="16" rx="5" fill="none" stroke="url(#kmg-dashboard)" stroke-width="1.7"/>` +
    `<path d="M7 9h4M7 12.4h10M7 15.8h6" stroke="url(#kmg-dashboard)" stroke-width="1.7" stroke-linecap="round"/>`),
  obf: kmGlyph("obf",
    `<circle cx="12" cy="12" r="4.1" fill="url(#kmg-obf)"/>` +
    `<ellipse cx="12" cy="12" rx="8.8" ry="5" fill="none" stroke="url(#kmg-obf)" stroke-width="1.6" opacity=".85" transform="rotate(-24 12 12)"/>` +
    `<circle cx="19.6" cy="7.4" r="1.5" fill="#f6f2ff"/>`),
  mykeys: kmGlyph("mykeys",
    `<path d="M12 3.2 5.6 6.9v6.3l6.4 3.7 6.4-3.7V6.9L12 3.2Z" fill="url(#kmg-mykeys)" opacity=".18" stroke="url(#kmg-mykeys)" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<circle cx="12" cy="9.7" r="2.1" fill="url(#kmg-mykeys)"/>` +
    `<path d="M12 11.9v4.9M12 14.8h2.3" stroke="url(#kmg-mykeys)" stroke-width="1.7" stroke-linecap="round"/>`),
  analytics: kmGlyph("analytics",
    `<rect x="4" y="12.4" width="3.4" height="7.6" rx="1.7" fill="url(#kmg-analytics)" opacity=".5"/>` +
    `<rect x="10.3" y="8.2" width="3.4" height="11.8" rx="1.7" fill="url(#kmg-analytics)" opacity=".78"/>` +
    `<rect x="16.6" y="4" width="3.4" height="16" rx="1.7" fill="url(#kmg-analytics)"/>`),
  profile: kmGlyph("profile",
    `<path d="M12 2.8 4.4 6v5.3c0 4.9 3.2 8.6 7.6 10.6 4.4-2 7.6-5.7 7.6-10.6V6L12 2.8Z" fill="url(#kmg-profile)" opacity=".18"/>` +
    `<path d="M12 2.8 4.4 6v5.3c0 4.9 3.2 8.6 7.6 10.6 4.4-2 7.6-5.7 7.6-10.6V6L12 2.8Z" fill="none" stroke="url(#kmg-profile)" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M9.5 8.3v7.4M9.5 12.4l3.2-4.1M10 12.2l3.3 3.6" stroke="url(#kmg-profile)" stroke-width="1.7" stroke-linecap="round"/>`),
  pricing: kmGlyph("pricing",
    `<path d="M3 8.2 7.3 11 12 5.1 16.7 11 21 8.2l-1.9 10c-.1.7-.8 1.2-1.5 1.2H6.4c-.7 0-1.4-.5-1.5-1.2L3 8.2Z" fill="url(#kmg-pricing)" opacity=".2" stroke="url(#kmg-pricing)" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<circle cx="12" cy="13.8" r="1.5" fill="url(#kmg-pricing)"/>`),
  projects: kmGlyph("projects",
    `<path d="m12 3.4 8.4 4.4-8.4 4.4L3.6 7.8 12 3.4Z" fill="url(#kmg-projects)" opacity=".85"/>` +
    `<path d="m4.6 11.9 7.4 3.9 7.4-3.9M4.6 16.2l7.4 3.9 7.4-3.9" fill="none" stroke="url(#kmg-projects)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/>`),
  team: kmGlyph("team",
    `<circle cx="8.6" cy="9" r="2.7" fill="url(#kmg-team)"/>` +
    `<circle cx="16.4" cy="10.4" r="2.2" fill="url(#kmg-team)" opacity=".65"/>` +
    `<path d="M3.4 19c.5-3.4 2.6-5.1 5.2-5.1s4.7 1.7 5.2 5.1" fill="none" stroke="url(#kmg-team)" stroke-width="1.7" stroke-linecap="round"/>` +
    `<path d="M15 18.6c.3-2.2 1.6-3.4 3.4-3.4 1.1 0 2 .5 2.5 1.5" fill="none" stroke="url(#kmg-team)" stroke-width="1.7" stroke-linecap="round" opacity=".7"/>`),
  setup: kmGlyph("setup",
    `<rect x="4.2" y="8" width="15.6" height="12" rx="4.6" fill="url(#kmg-setup)" opacity=".2" stroke="url(#kmg-setup)" stroke-width="1.6"/>` +
    `<path d="M12 4v4" stroke="url(#kmg-setup)" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="3" r="1.4" fill="url(#kmg-setup)"/>` +
    `<circle cx="9.2" cy="13.4" r="1.4" fill="url(#kmg-setup)"/><circle cx="14.8" cy="13.4" r="1.4" fill="url(#kmg-setup)"/>` +
    `<path d="M9.6 17h4.8" stroke="url(#kmg-setup)" stroke-width="1.6" stroke-linecap="round" opacity=".8"/>`),
  developer: kmGlyph("developer",
    `<rect x="6" y="6" width="12" height="12" rx="3.4" fill="url(#kmg-developer)" opacity=".2" stroke="url(#kmg-developer)" stroke-width="1.6"/>` +
    `<rect x="9.4" y="9.4" width="5.2" height="5.2" rx="1.4" fill="url(#kmg-developer)"/>` +
    `<path d="M10 3.2v2.4M14 3.2v2.4M10 18.4v2.4M14 18.4v2.4M3.2 10h2.4M3.2 14h2.4M18.4 10h2.4M18.4 14h2.4" stroke="url(#kmg-developer)" stroke-width="1.5" stroke-linecap="round"/>`),
  redeem: kmGlyph("redeem",
    `<path d="M3.4 8.6A2.6 2.6 0 0 1 6 6h12a2.6 2.6 0 0 1 2.6 2.6v1.1a2.3 2.3 0 0 0 0 4.6v1.1A2.6 2.6 0 0 1 18 18H6a2.6 2.6 0 0 1-2.6-2.6v-1.1a2.3 2.3 0 0 0 0-4.6V8.6Z" fill="url(#kmg-redeem)" opacity=".2" stroke="url(#kmg-redeem)" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M12 7.4v9.2" stroke="url(#kmg-redeem)" stroke-width="1.5" stroke-linecap="round" stroke-dasharray="2 2.2"/>`),
  guide: kmGlyph("guide",
    `<path d="M12 6.4C10 4.9 7.6 4.4 4.4 4.4v13.2c3.2 0 5.6.5 7.6 2 2-1.5 4.4-2 7.6-2V4.4c-3.2 0-5.6.5-7.6 2Z" fill="url(#kmg-guide)" opacity=".2" stroke="url(#kmg-guide)" stroke-width="1.6" stroke-linejoin="round"/>` +
    `<path d="M12 6.4v13.2" stroke="url(#kmg-guide)" stroke-width="1.5" stroke-linecap="round"/>`),
};
function dockGlyph(name) { return DOCK_GLYPHS[name] || DOCK_GLYPHS.dashboard; }

// Five stable sections. Backup sits immediately after Account.
const NAV_GROUPS = [
  {id:'workspace', label:'Workspace', icon:'layers', href:'/dashboard', pages:[
    ['/dashboard','Scripts','dashboard'], ['/obf','Obfuscator','obf'], ['/projects','Projects','projects'], ['/analytics','Activity','analytics']]},
  {id:'access', label:'Access', icon:'key', href:'/my-keys', pages:[
    ['/my-keys','My keys','mykeys'], ['/team','Team','team','premium']]},
  {id:'connect', label:'Connect', icon:'bolt', href:'/setup', pages:[
    ['/setup','Bot setup','setup'], ['/select-bot?switch=1','Switch bot','selectbot'], ['/developer','API tokens','developer'], ['/guide','Guide','guide']]},
  {id:'account', label:'Account', icon:'profile', href:'/profile', pages:[
    ['/profile','Profile','profile'], ['/changelog','Changelog','changelog'], ['/redeem','Redeem','redeem'], ['/pricing','Plans','pricing'], ['/admin/dashboard','Admin','admin','admin']]},
  {id:'backup', label:'Backup', icon:'layers', href:'/backups', pages:[['/backups','Backup','backup']]},
];
function navigationGroup(active) {
  return NAV_GROUPS.find(group => group.pages.some(([, , key]) => key === active)) || NAV_GROUPS[0];
}
function visibleGroupPages(group, user) {
  return group.pages.filter(([, , , needs]) => (needs !== 'premium' || isPremium(String(user.id))) &&
    (needs !== 'admin' || isAdminId(user.id)));
}
function unreadSideBadge(user) {
  const count = user ? unreadNotificationCount(String(user.id)) : 0;
  return count ? `<b class="side-count">${count > 99 ? '99+' : count}</b>` : '';
}
function appDock(user, active) {
  return '';
}
function appNavigation(user, active) {
  const selected = navigationGroup(active).id, plan = planBadgeText(String(user.id));
  const workspaceLinks = [
    {href:'/dashboard', label:'Workspace', detail:'Scripts & activity', icon:'layers', section:'workspace'},
    {href:'/my-keys', label:'Access', detail:'Keys & team', icon:'key', section:'access'},
    {href:'/setup', label:'Connect', detail:'Bots & API', icon:'bolt', section:'connect'},
    {href:'/profile', label:'Account', detail:'Profile & preferences', icon:'profile', section:'account'},
    {href:'/backups', label:'Backup', detail:'Source vault', icon:'layers', section:'backup'},
  ].map(item => `<a class="workspace-menu-item${selected === item.section ? ' on' : ''}" href="${item.href}"${selected === item.section ? ' aria-current="page"' : ''}>${uiIcon(item.icon)}<span><b>${item.label}</b><small>${item.detail}</small></span>${selected === item.section ? '<i aria-hidden="true"></i>' : ''}</a>`).join('');
  return `<aside class="studio-rail" aria-label="Workspace navigation"><a class="brand" href="/dashboard" aria-label="Kingmor workspace">${BRAND_MARK}<span>kingmor<small>CREATOR WORKSPACE</small></span></a>
    <span class="rail-label">YOUR CONTROL ROOM</span><nav class="workspace-primary" aria-label="Workspace sections">${NAV_GROUPS.map(group =>
      `<a class="primary-link${selected === group.id ? ' on' : ''}" data-nav-group="${group.id}" href="${group.href}"${selected === group.id ? ' aria-current="location"' : ''}>${uiIcon(group.icon)}<span data-i18n="${group.label}">${group.label}</span><i aria-hidden="true">↗</i></a>`).join('')}</nav>
    <div class="rail-note"><span class="rail-spark">✳</span><b>Your code.<br>Your next chapter.</b><p>A little less friction.<br>A lot more possibility.</p><a href="/guide" data-i18n="Quick start">Quick start</a></div>
    <a class="rail-support" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">${uiIcon('person')} Kingmor community ↗</a><small class="rail-version">STUDIO / ${PACKAGE_VERSION}</small></aside>
    <header class="workspace-top"><div class="wrap workspace-top-in"><details class="workspace-menu" data-workspace-menu><summary aria-label="Open workspace menu"><i></i><i></i><i></i><span class="sr-only">Open workspace menu</span></summary><button class="workspace-menu-scrim" type="button" data-menu-close aria-label="Close menu"></button><nav class="workspace-menu-panel" aria-label="All workspace tabs"><div class="workspace-menu-heading"><span class="menu-mark">${uiIcon('shield')}</span><div><b>Kingmor Studio</b><small>Navigate your workspace</small></div></div><div class="workspace-menu-grid">${workspaceLinks}</div><div class="workspace-menu-footer"><span class="studio-status-dot"></span> Your workspace is ready</div></nav></details><a class="brand studio-mobile-brand" href="/dashboard">${BRAND_MARK}<span>kingmor</span></a><div class="studio-location"><span class="studio-status-dot"></span><span>Kingmor Studio</span><span class="studio-location-divider">/</span><b data-i18n="${activeLabel(active)}">${activeLabel(active)}</b></div><div class="workspace-utility">${STUDIO_PAGES.languagePicker(escapeHtml)}
    <details class="account-menu"><summary aria-label="Account menu"><span class="badge ${isPremium(user.id) ? 'prem' : 'free'}">${plan}</span>${user.avatar ? `<img class="avatar" src="${escapeHtml(user.avatar)}" alt="">` : `<span class="avatar user-initial" aria-hidden="true">${escapeHtml((user.username || 'K').slice(0,1).toUpperCase())}</span>`}<span class="uname" translate="no">${escapeHtml(user.username || 'Account')}</span>${unreadSideBadge(user)}</summary>
      <div class="account-panel"><a href="/profile">${uiIcon('profile')} <span data-i18n="Profile">Profile</span> ${unreadSideBadge(user)}</a><a href="/backups">${uiIcon('layers')} <span data-i18n="Backup">Backup</span></a><a href="/changelog" data-i18n="Changelog">Changelog</a><a href="/redeem" data-i18n="Redeem">Redeem</a><a href="/select-bot?switch=1" data-i18n="Switch bot">Switch bot</a><a href="/privacy">Privacy &amp; terms</a><a href="${SECOND_DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Second community (optional)</a><a href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Discord support</a><a href="/logout" data-i18n="Log out">Log out</a></div>
    </details></div></div></header>`;
}
function appContext(user, active) {
  const group = navigationGroup(active);
  return `<div class="appbar"><div class="wrap appbar-in"><span class="crumb">~/kingmor/<b>${group.id}</b></span><nav class="context-nav" aria-label="${group.label} pages">${visibleGroupPages(group,user).map(([href,label,key]) =>
    `<a href="${href}"${key === active ? ' class="on" aria-current="page"' : ''}><span data-i18n="${label}">${label}</span></a>`).join('')}</nav></div></div>`;
}

function siteChangelogUi(req) {
  // Keep sign-in/error/onboarding surfaces focused; first landing/workspace
  // views still announce the update. Admin preview never consumes seen status.
  if (['/login', '/discord-join', '/maintenance'].includes(req.path) || req.path?.startsWith('/auth/')) return '';
  const popup = !req.path?.startsWith('/admin/');
  return `<aside id="changelog-popup" class="changelog-popup changelog-pop-card" role="dialog" aria-labelledby="changelog-popup-title" aria-describedby="changelog-popup-message" hidden>
    <button class="changelog-close" type="button" aria-label="Close update" data-changelog-close><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button>
    <div class="changelog-pop-head"><img src="/kingmor-update.svg" width="56" height="56" alt="" aria-hidden="true"><div><span class="changelog-eyebrow">A LITTLE UPDATE</span><span class="changelog-meta" data-changelog-popup-meta></span></div></div>
    <h2 id="changelog-popup-title"></h2><p id="changelog-popup-message" class="changelog-pop-message"></p>
    <div class="changelog-pop-footer"><a class="text-link" href="/changelog" data-changelog-all>All updates ${uiIcon('external')}</a><button class="btn btn-gold btn-sm" type="button" data-changelog-close>Got it</button></div>
  </aside><script src="/changelog.js?v=${PACKAGE_VERSION}" defer data-kingmor-changelog data-viewer="${escapeHtml(String(req.session?.user?.id || 'guest'))}" data-popup="${popup ? '1' : '0'}" data-api-base=""></script>`;
}

function page({ req, title, active, body, script, bare, shell }) {
  const user = req.session && req.session.user;
  const inApp = user && (shell === 'app' || (!bare && NAV_GROUPS.some(group => group.pages.some(([, , key]) => key === active))));
  // Keep existing application mount IDs, but target the actual landmark and
  // make it focusable for keyboard skip links (including keys/setup pages).
  const main = /<main\b([^>]*)>/.exec(body);
  const mainId = /(?:^|\s)id=["']([^"']+)["']/.exec(main?.[1] || '')?.[1] || 'main-content';
  const content = main ? body.replace(/<main\b([^>]*)>/, (_tag, attrs) =>
    '<main' + (/(?:^|\s)id=/.test(attrs) ? '' : ' id="main-content"') +
    (/(?:^|\s)tabindex=/.test(attrs) ? '' : ' tabindex="-1"') + attrs + '>') :
    '<main id="main-content" tabindex="-1">' + body + '</main>';
  const skipLink = `<a class="skip-link" href="#${escapeHtml(mainId)}">Skip to content</a>`;
  const head = `<!DOCTYPE html><html lang="en" data-theme="blue"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"><title>${escapeHtml(title)}</title><meta name="description" content="A focused Lua workspace. Protect your source, manage access, deliver on your terms."><meta name="theme-color" content="#f5f8fc">${FAVICON}${FONTS}<style>${CSS}</style></head>`;
  const preferenceScripts = `<script src="/workspace-i18n.js?v=${PACKAGE_VERSION}" defer></script><script src="/workspace-ui.js?v=${PACKAGE_VERSION}" defer data-workspace-ui data-viewer="${escapeHtml(String(user?.id || 'guest'))}"></script>`;
  if (inApp) return `${head}<body class="km-app">${skipLink}<div class="shell">${appNavigation(user,active)}<div class="shell-main">${appContext(user,active)}${content}${appDock(user,active)}</div></div><script>${SHARED_JS}${script || ''}</script>${siteChangelogUi(req)}${preferenceScripts}</body></html>`;
  const links = user ? NAV_GROUPS.map(group => `<a href="${group.href}">${group.label}</a>`).join('') :
    `<a href="/#features">Platform</a><a href="/guide"${active === 'guide' ? ' class="on" aria-current="page"' : ''} data-i18n="Documentation">Documentation</a><a href="/pricing"${active === 'pricing' ? ' class="on" aria-current="page"' : ''} data-i18n="Pricing">Pricing</a><a href="/changelog"${active === 'changelog' ? ' class="on" aria-current="page"' : ''} data-i18n="Changelog">Changelog</a><a href="/privacy"${active === 'privacy' ? ' class="on" aria-current="page"' : ''} data-i18n="Privacy">Privacy</a><a href="/terms"${active === 'terms' ? ' class="on" aria-current="page"' : ''} data-i18n="Terms">Terms</a>`;
  return `${head}<body><a class="skip-link" href="#main-content">Skip to content</a>
  <header class="nav"><div class="wrap nav-in"><a class="brand" href="/" aria-label="Kingmor home">${BRAND_MARK}<span>kingmor</span></a>
    <button class="burger" id="navToggle" type="button" onclick="toggleNav()" aria-label="Toggle navigation" aria-controls="navLinks" aria-expanded="false">${uiIcon('menu')}</button>
    <nav class="nav-links" id="navLinks" aria-label="Main navigation">${links}</nav><div class="nav-right">${STUDIO_PAGES.languagePicker(escapeHtml)}<a class="btn btn-gold btn-sm" href="${user ? '/dashboard' : '/login'}">${user ? 'Open workspace' : 'Launch workspace'} ${uiIcon('external')}</a></div>
  </div></header>${content}
  ${bare ? '' : `<footer class="foot"><div class="wrap"><div class="footer-grid"><div class="foot-brand"><a class="brand" href="/">${BRAND_MARK}<span>kingmor</span></a><p>A focused workspace for Lua creators.<br>Your source. Your community. Your rules.</p></div><div class="foot-col"><b>PLATFORM</b><a href="/dashboard" data-i18n="Workspace">Workspace</a><a href="/obf" data-i18n="Obfuscator">Obfuscator</a><a href="/pricing">Plans &amp; pricing</a><a href="/projects" data-i18n="Projects">Projects</a></div><div class="foot-col"><b>RESOURCES</b><a href="/guide" data-i18n="Documentation">Documentation</a><a href="/changelog" data-i18n="Changelog">Changelog</a><a href="/#how-it-works" data-i18n="Quick start">Quick start</a><a href="/#faq">FAQ</a><a href="/badge">Kingmor badge</a><a href="/privacy">Privacy policy</a><a href="/terms">Terms of service</a></div><div class="foot-col"><b>CONNECT</b><a href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Discord community ${uiIcon('external')}</a><a href="${SECOND_DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Second Discord ${uiIcon('external')}</a><a href="${BOT_INVITE}" target="_blank" rel="noopener noreferrer">Invite bot ${uiIcon('external')}</a><a href="/my-keys" data-i18n="My keys">My keys</a><a href="/redeem">Redeem a key</a></div></div><div class="foot-in"><span>&copy; ${new Date().getFullYear()} Kingmor · <a href="/privacy" data-i18n="Privacy">Privacy</a> · <a href="/terms" data-i18n="Terms">Terms</a></span><span>BUILT FOR LUA. DESIGNED FOR CONTROL.</span></div></div></footer>`}
  <script>${SHARED_JS}${script || ''}</script>${siteChangelogUi(req)}${preferenceScripts}</body></html>`;
}

function planCards(currentUser) {
  const plan = currentUser ? getUserPlan(currentUser.id) : null;
  const freeBtn = currentUser
    ? `<a class="btn btn-ghost btn-block" href="/dashboard">Open dashboard</a>`
    : `<a class="btn btn-ghost btn-block" href="/login">Start free</a>`;
  const premBtn = plan
    ? `<a class="btn btn-gold btn-block" href="/redeem">Extend / upgrade key</a>`
    : `<a class="btn btn-gold btn-block" href="/redeem">Redeem a key</a>`;
  return `
<div class="plans" style="grid-template-columns:repeat(auto-fit,minmax(240px,1fr))">
  <div class="plan">
    <h3>Free</h3>
    <div class="price">$0 <small>forever</small></div>
    <div class="note">Protect your first scripts at no cost.</div>
    <ul>
      <li><b>${SCRIPT_LIMIT.free} scripts</b></li>
      <li><b>${PANEL_LIMIT.free} panels</b> (<code>/setuppanel</code>)</li>
      <li><b>${OBF_LIMIT.free} OBF uses total</b> (standalone tool; no monthly reset)</li>
      <li>Obf Kingmor · 1 project · key dashboard</li>
      <li>Today’s activity summary</li>
      <li>Lifetime whitelist · key system · HWID lock</li>
      <li><code>/genkey</code>, <code>/whitelist</code>, <code>/blacklist</code>, <code>/setwebhook</code></li>
      <li>Self HWID reset (1 day cooldown)</li>
      <li class="no">Premium-only Discord commands</li>
    </ul>
    ${freeBtn}
  </div>
  <div class="plan prem">
    <span class="plan-flag">Most popular</span>
    <h3>Premium <span class="badge prem">${uiIcon("crown")}</span></h3>
    <div class="price">${PREMIUM_PRICE_IDR} <small>/ ${PREMIUM_PRICE_USD}</small></div>
    <div class="note">More slots and full seller tools.</div>
    <ul>
      <li><b>Everything in Free</b></li>
      <li><b>${SCRIPT_LIMIT.premium} scripts</b></li>
      <li><b>${PANEL_LIMIT.premium} panels</b></li>
      <li><b>${OBF_LIMIT.premium} OBF uses total</b> (no monthly reset)</li>
      <li><b>Obf Kingmor</b> · same protection engine on every plan</li>
      <li>10 projects · shared project keys · 10 saved versions per script</li>
      <li>1 developer token · 30-day activity and audit</li>
      <li><code>/freemode</code>, <code>/blacklistrole</code>, <code>/cooldownhwid</code>, <code>/resethwiduser</code></li>
      <li>Priority support on Discord</li>
    </ul>
    ${premBtn}
  </div>
  <div class="plan prem" style="border-color:rgba(167,139,250,.5);box-shadow:0 0 0 1px rgba(167,139,250,.2)">
    <span class="plan-flag">Best value</span>
    <h3>Ultra Premium <span class="badge prem" style="background:linear-gradient(135deg,#c084fc,#7c3aed)">${uiIcon("bolt")}</span></h3>
    <div class="price">${ULTRA_PRICE_IDR} <small>/ ${ULTRA_PRICE_USD}</small></div>
    <div class="note">More room for scripts, panels, OBF, and workspaces.</div>
    <ul>
      <li><b>Everything in Premium</b></li>
      <li><b>20 scripts · 30 panels · 30 OBF uses total</b></li>
      <li><b>Kingmor Protection</b> · same strong engine</li>
      <li>100 projects · up to 50 saved versions per script</li>
      <li>5 developer tokens · 90-day activity and audit</li>
      <li>All Discord commands unlocked</li>
      <li>Best for large hubs / multi-game sellers</li>
    </ul>
    ${premBtn}
  </div>
  <div class="plan super-plan"><span class="plan-flag">No plan ceilings</span><h3>Super Premium</h3>
    <div class="price">∞ <small>room to create</small></div><div class="note">Ask the Kingmor team for availability and pricing.</div>
    <ul><li><b>Unlimited scripts, panels and OBF uses</b></li><li>Unlimited projects, teams and developer-token slots</li><li>All non-admin Discord commands unlocked</li><li>The same strong protection, key and HWID controls</li><li>Batch, security and fair-use safeguards still apply</li></ul>${premBtn}
  </div>
</div>`;
}

// ==================== AUTH ====================
// Keep visitor feedback brief. Fixed operational failure categories stay in
// the callback log, not in setup instructions on the public sign-in page.
// Never reflect provider descriptions, query text or raw errors into HTML.
function renderMaintenancePage(req, settings, preview = false) {
  const message = MAINTENANCE.normalize(settings).maintenanceMessage || MAINTENANCE.DEFAULT_MESSAGE;
  return `<!doctype html><html lang="en" data-theme="blue"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kingmor — Maintenance</title>${FAVICON}${FONTS}<style>${CSS}</style></head>
    <body><a class="skip-link" href="#main-content">Skip to content</a><main id="main-content" tabindex="-1" class="wrap center maintenance-public"><section class="card maintenance-public-card">
      <a class="brand" href="/" aria-label="Kingmor home">${BRAND_MARK}<span>kingmor</span></a><span class="page-kicker">${preview ? 'ADMIN PREVIEW · NOT AN ACTIVATION' : 'MAINTENANCE'}</span><h1>We'll be<br><em>right back.</em></h1>
      <p class="maintenance-message" data-maintenance-message>${escapeHtml(message)}</p><div class="stack"><a class="btn btn-gold" href="${preview ? '/admin/maintenance' : '/'}">${preview ? 'Back to Maintenance' : 'Check again'}</a>
      <a class="btn btn-ghost" href="/auth/discord">Sign in with Discord</a><a class="text-link" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Discord support ${uiIcon("external")}</a></div>
      <p class="hint">Admin accounts can still enter after signing in. Scripts, keys and saved backups are kept.</p><div class="maintenance-legal"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></div></section></main></body></html>`;
}
app.get("/maintenance", async (req, res) => {
  res.set({'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff', 'X-Robots-Tag':'noindex'});
  try {
    const settings = await readMaintenanceSettings(), preview = req.query.preview === '1' && isAdminId(req.session?.user?.id);
    if (!preview && !MAINTENANCE.normalize(settings).maintenance) return res.redirect('/');
    if (!preview) res.set('Retry-After','30');
    return res.status(preview ? 200 : 503).type('html').send(renderMaintenancePage(req, settings, preview));
  } catch { return res.status(503).set('Retry-After','30').type('html').send('<!doctype html><html lang="en"><title>Temporarily unavailable</title><h1>Temporarily unavailable</h1><p>Please retry shortly. <a href="/auth/discord">Admin sign-in</a></p></html>'); }
});

// Visitor copy stays short and honest: the specific reason belongs in the
// server log (an allowlisted category), not in a public page that would also
// describe this deployment's configuration.
const LOGIN_ERROR_MESSAGE = "Sign-in didn't finish. Please try again.";
app.get("/login", (req, res) => {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  if (req.session && req.session.user) {
    return res.redirect("/dashboard");
  }
  const loginError = typeof req.query?.error === "string" && req.query.error
    ? `<div class="alert" role="alert" style="margin-top:18px"><span>${LOGIN_ERROR_MESSAGE}</span></div>` : "";
  res.send(page({
    req, title: "Kingmor — Login", active: "", bare: true,
    body: `<main class="wrap auth-layout">
      <div class="auth-intro"><span class="overline">YOUR NEXT RELEASE STARTS HERE</span><h1>Code freely.<br><em>Ship confidently.</em></h1><p>Your Lua workspace is one sign-in away. Build protection, access control and Discord delivery — without the clutter.</p><div class="auth-points"><span>${uiIcon("spark")} &nbsp;Protect your Lua</span><span>${uiIcon("spark")} &nbsp;Manage access</span><span>${uiIcon("spark")} &nbsp;Build your community</span></div></div>
      <div class="card auth-card"><span class="overline">LET'S GET YOU IN</span><h1>Welcome back.</h1><p>Connect your Discord account to continue. We request your server list to find which bots are installed in your servers.</p>${loginError}
        <div class="stack"><a class="btn btn-gold btn-block" href="/auth/discord">Continue with Discord ${uiIcon("external")}</a><a class="btn btn-ghost btn-block" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Join the community</a></div>
        <p class="auth-note">New here? Your account is created when you sign in. By continuing, you agree to our <a href="/terms" style="color:var(--gold)">Terms of Service</a> and <a href="/privacy" style="color:var(--gold)">Privacy Policy</a>.</p>
      </div>
    </main>`,
  }));
});

function saveSession(req) {
  return new Promise((resolve, reject) => req.session.save(err => err ? reject(err) : resolve()));
}
function regenerateSession(req) {
  return new Promise((resolve, reject) => req.session.regenerate(err => err ? reject(err) : resolve()));
}

// Discord allows a user to belong to at most 200 guilds. Store only the IDs and
// display names needed for the scan; the short-lived OAuth access token is not
// persisted. A failed guild lookup must not prevent an otherwise valid login.
async function fetchDiscordGuilds(accessToken) {
  const response = await axios.get("https://discord.com/api/users/@me/guilds", {
    headers: { Authorization: `Bearer ${accessToken}` }, params: { limit: 200 }, timeout: 8000, maxRedirects: 0,
  });
  if (!Array.isArray(response.data) || response.data.length > 200) throw new Error("Invalid Discord guild list");
  const seen = new Set();
  return response.data.map(guild => {
    const id = typeof guild?.id === "string" ? guild.id : "";
    if (!/^\d{1,20}$/.test(id) || seen.has(id) || typeof guild.name !== "string") {
      throw new Error("Invalid Discord guild list");
    }
    seen.add(id);
    return { id, name: Array.from(guild.name).slice(0, 100).join("") };
  });
}

let warnedMissingClientSecret = false;
app.get("/auth/discord", async (req, res) => {
  if (!discordClientSecret() && !warnedMissingClientSecret) {
    warnedMissingClientSecret = true;
    console.warn(`⚠️ DISCORD_CLIENT_SECRET is not set, so Discord login will fail with invalid_client. Set DISCORD_CLIENT_SECRET (or DISCORD_CLIENT_SECRET_1) on the web service to the secret of application ${DISCORD_CLIENT_ID}.`);
  }
  try {
    const state = crypto.randomBytes(32).toString("base64url");
    req.session.discordOAuth = { state, createdAt: Date.now(), returnToScan: req.query.scan === "1" };
    await saveSession(req);
    const params = new URLSearchParams({
      client_id: DISCORD_CLIENT_ID,
      redirect_uri: getDiscordRedirectUri(req),
      response_type: "code",
      scope: "identify guilds",
      state,
    });
    return res.redirect(`https://discord.com/api/oauth2/authorize?${params}`);
  } catch {
    return res.status(503).send("Login temporarily unavailable. Please try again.");
  }
});

app.get("/auth/discord/callback", async (req, res) => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const pending = req.session?.discordOAuth;
  const a = Buffer.from(state), b = Buffer.from(String(pending?.state || ""));
  // State is single-use, expires quickly, and is bound to this browser session.
  if (!code || code.length > 4096 || !pending || !a.length || a.length !== b.length ||
      !crypto.timingSafeEqual(a, b) || Date.now() - pending.createdAt > 10 * 60 * 1000 ||
      !Number.isFinite(pending.createdAt) || pending.createdAt > Date.now()) {
    if (req.session) delete req.session.discordOAuth;
    return res.redirect("/login?error=state");
  }
  const returnToScan = pending.returnToScan === true;
  delete req.session.discordOAuth;
  let stage = "session", rotated = false;
  try {
    await saveSession(req);
    stage = "exchange";
    const tokenRes = await axios.post(
      "https://discord.com/api/oauth2/token",
      new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: discordClientSecret() || DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: getDiscordRedirectUri(req),
      }),
      { headers: { "Content-Type": "application/x-www-form-urlencoded" }, timeout: 8000, maxRedirects: 0 }
    );
    const accessToken = tokenRes.data?.access_token;
    if (typeof accessToken !== "string" || !accessToken || accessToken.length > 4096) throw new Error("Invalid OAuth token response");
    stage = "profile";
    const userRes = await axios.get("https://discord.com/api/users/@me", {
      headers: { Authorization: `Bearer ${accessToken}` }, timeout: 8000, maxRedirects: 0,
    });
    const discordUser = userRes.data;
    if (!discordUser || typeof discordUser.id !== "string" || !/^\d{1,20}$/.test(discordUser.id) ||
        typeof discordUser.username !== "string" || !discordUser.username.trim()) throw new Error("Invalid Discord identity response");
    let discordGuilds = null;
    try { discordGuilds = await fetchDiscordGuilds(accessToken); }
    catch { console.warn("Discord server scan unavailable; login will continue without it."); }
    stage = "account";
    const persistentUser = await upsertDiscordUser(discordUser);
    // Prevent an anonymous session identifier from becoming an authenticated one.
    stage = "session";
    await regenerateSession(req);
    rotated = true;
    req.session.user = persistentUser;
    if (discordGuilds) req.session.discordGuilds = { guilds: discordGuilds, updatedAt: Date.now() };
    // Restore bot choice from PostgreSQL (survives redeploy / new session)
    if (persistentUser.selectedBot) {
      req.session.selectedBot = persistentUser.selectedBot;
    }
    if (isAdminId(persistentUser.id)) {
      if (!req.session.selectedBot) req.session.selectedBot = PRIMARY_BOT_ID;
      req.session.discordJoined = true;
      req.session.discordJoinedGuildId = KINGMOR_GUILD_ID;
    }
    // express-session's implicit end() save can flush the 302 headers/cookie
    // while PostgreSQL is still writing. The browser may follow to a replica
    // which cannot see this SID yet, sending it straight back to /login.
    // Commit the rotated user, guild snapshot and bot choice BEFORE redirecting.
    await saveSession(req);
    return res.redirect(returnToScan || !req.session.selectedBot ? "/select-bot" : "/dashboard");
  } catch (err) {

    if (rotated) {
      // Do not let the implicit end() hook retry and persist an authenticated
      // object after an explicit failure, or issue a new authenticated cookie.
      try {
        if (req.session && typeof req.session.destroy === "function") await new Promise(resolve => req.session.destroy(() => resolve()));
      } catch { /* Best-effort cleanup; never expose a raw storage error. */ }
      req.session = null;
    }
    let failure = stage;
    if (stage === "exchange") {
      const providerError = typeof err?.response?.data === "object" && err.response.data ? err.response.data : {};
      if (err?.response?.status === 401 || providerError.error === "invalid_client") failure = "credentials";
      else if (providerError.error === "invalid_grant") failure = "code";
      else if (/redirect_uri/i.test(String(providerError.error_description || ""))) failure = "redirect";
    }
    // Log only our fixed allowlisted category, not err.code/provider text,
    // because even those fields can contain credentials or request details.
    const hint = failure === "credentials"
      ? "check that DISCORD_CLIENT_ID and DISCORD_CLIENT_SECRET (or DISCORD_CLIENT_SECRET_1) belong to the same Discord application"
      : failure === "redirect"
        ? `register ${getDiscordRedirectUri(req)} under OAuth2 → Redirects for that application`
        : "";
    console.error(`Discord OAuth failed: ${failure}${hint ? ` — ${hint}` : ""}`);
    return res.redirect("/login?error=" + failure);

  }
});

app.get("/logout", (req, res) => {
  req.session.destroy(() => res.redirect("/"));
});

// ==================== SELECT BOT (after login) ====================
function discordBotProfileHtml(bot, status) {
  const identity = bot.identity;
  return `<span class="bot-avatar-placeholder" aria-hidden="true"${identity ? ' hidden' : ''}>${uiIcon('profile')}</span>
    <img class="bot-avatar"${identity ? ` src="${escapeHtml(identity.avatar)}" alt="${escapeHtml(identity.name)}"` : ' alt="" hidden'} width="42" height="42" referrerpolicy="no-referrer">
    <div class="bot-meta"><span class="bot-slot">${escapeHtml(bot.label)}</span><div class="bot-tag">${escapeHtml(identity?.name || 'Discord profile pending')}</div>
      <span class="bot-username"${identity ? '' : ' hidden'}>${identity ? escapeHtml(identity.tag === identity.username ? '@' + identity.username : identity.tag) : ''}</span>
      <div class="bot-status" aria-live="polite">${escapeHtml(status)}</div></div>`;
}
function botBrowserScript() {
  return `<script src="/bot-picker.js?v=${PACKAGE_VERSION}" defer data-kingmor-bots></script>`;
}
app.get("/select-bot", (req, res) => {
  if (!req.session || !req.session.user) return res.redirect("/login");
  res.set('Cache-Control', 'no-store');
  restoreSessionBotSelection(req.session);
  const current = req.session.selectedBot || null;
  const switchMode = req.query?.switch === '1';
  const rows = getBotCatalog().map(bot => {
    const configured = bot.full && !!bot.clientId && bot.invite !== '#';
    return `<div class="bot-row${current === bot.id ? ' selected' : ''}" role="button" tabindex="0"
      data-bot="${bot.id}" data-discord-bot="${bot.id}" data-configured="${bot.full ? '1' : '0'}" aria-pressed="${current === bot.id ? 'true' : 'false'}" aria-label="Select ${escapeHtml(bot.name)} · ${escapeHtml(bot.label)}"
      onclick="selectBot('${bot.id}')" onkeydown="if(event.target===this&amp;&amp;(event.key==='Enter'||event.key===' ')){event.preventDefault();selectBot('${bot.id}')}">
      ${discordBotProfileHtml(bot, bot.full ? 'Checking bot connection…' : 'Not configured')}
      <a class="btn btn-ghost btn-sm bot-invite" data-base="${escapeHtml(bot.invite)}" href="${escapeHtml(bot.invite)}" target="_blank" rel="noopener noreferrer"${configured ? '' : ' aria-disabled="true" tabindex="-1"'} onclick="event.stopPropagation()" data-i18n="Invite">Invite</a>
      <button class="btn btn-gold btn-sm bot-use" type="button" hidden onclick="event.stopPropagation();selectBot('${bot.id}')" data-i18n="Use bot">Use bot</button>
    </div>`;
  }).join('');
  const body = `<main class="wrap center"><div class="card bot-pick-card" data-bot-picker data-switch-mode="${switchMode ? '1' : '0'}" data-current-bot="${current || ''}">
    <div class="brand" style="justify-content:center;margin-bottom:18px">${BRAND_MARK}<span>kingmor</span></div>
    <h1 style="text-align:center">${switchMode ? 'Switch your bot' : 'Choose your bot'}</h1>
    <p style="text-align:center;margin-bottom:20px">${switchMode ? 'Choose the Discord bot you want to use. Already installed? Choose Use bot—no new invite needed.' : 'Already added a bot? We’ll find it and take you straight to your workspace. Only invite a bot if you still need one.'}</p>
    <label class="scan-label" for="scan-server">Your Discord server</label>
    <select id="scan-server" class="scan-select"><option value="">All your servers</option></select>
    <p class="scan-note" id="scan-note" aria-live="polite">Checking your Discord servers…</p>
    <a class="scan-refresh" href="/auth/discord?scan=1">Reconnect Discord to refresh server list</a>
    <div class="bot-list">${rows}</div>
    <a id="bot-continue" class="btn btn-gold btn-block" style="margin-top:22px" href="/dashboard"${current ? '' : ' hidden'}>Continue to workspace ${uiIcon('external')}</a>
    <p id="bot-hint" class="bot-hint"${current ? ' hidden' : ''}>Choose a bot, or let us detect the one already in your server.</p>
  </div></main>${botBrowserScript()}`;
  res.send(page({req, title: 'Kingmor — Choose bot', active: 'selectbot', body, bare: true, shell: current ? 'app' : undefined}));
});

const BOT_PRESENCE_MAX_AGE_MS = 120 * 1000;
const DISCORD_GUILDS_MAX_AGE_MS = 24 * 60 * 60 * 1000;
function discordGuildSnapshot(session) {
  const snapshot = session?.discordGuilds;
  const age = Date.now() - Number(snapshot?.updatedAt);
  if (!Array.isArray(snapshot?.guilds) || snapshot.guilds.length > 200 || !Number.isFinite(age) ||
      age < -5000 || age > DISCORD_GUILDS_MAX_AGE_MS ||
      snapshot.guilds.some(g => !g || typeof g.id !== 'string' || !BOT_IDENTITY.SNOWFLAKE.test(g.id) || typeof g.name !== 'string') ||
      new Set(snapshot.guilds.map(g => g.id)).size !== snapshot.guilds.length) return null;
  return snapshot.guilds;
}
function userBotPresence(guilds, stats) {
  const visible = new Map((guilds || []).map(g => [String(g.id), g]));
  const result = {};
  for (const bot of getBotCatalog(stats)) {
    const entry = stats?.[bot.id];
    const age = Date.now() - Date.parse(entry?.updatedAt || '');
    const fresh = Number.isFinite(age) && age >= -5000 && age <= BOT_PRESENCE_MAX_AGE_MS;
    const expectedId = String(bot.clientId || '');
    const reportedId = String(entry?.actualClientId || '');
    let state = 'unconfigured';
    if (bot.full) {
      if (!entry) state = 'waiting';
      else if (!fresh) state = 'offline';
      else if ((reportedId && reportedId !== expectedId) || (entry.clientId && String(entry.clientId) !== expectedId)) state = 'id_mismatch';
      else if (!reportedId) state = 'waiting';
      else if (entry.online !== true) state = 'offline';
      else if (entry.commandsReady !== true) state = 'commands_pending';
      else if (entry.storeReady !== true) state = 'sync_pending';
      else state = 'online';
    }
    // Installation and readiness are different facts: command registration or
    // store hydration can still be pending after Discord has added the bot.
    const verified = ['online', 'commands_pending', 'sync_pending'].includes(state);
    const matches = (Array.isArray(entry?.guilds) ? entry.guilds : [])
      .filter(g => visible.has(String(g?.id)))
      .map(g => ({id: String(g.id), name: String(visible.get(String(g.id)).name || 'Server'),
        available: g.available !== false, installed: verified && g.available !== false,
        identity: discordBotIdentity(bot, entry, g.botMember, String(g.id))}));
    result[bot.id] = {state, identity: bot.identity, matches};
  }
  return result;
}
async function readCommittedBotStats() {
  if (!databaseReady) throw Error('Bot stats unavailable');
  await dbWriteQueue;
  const row = await pool.query('SELECT value FROM app_store WHERE key = $1', ['bot_stats']);
  const stats = row.rows[0]?.value;
  if (!stats || typeof stats !== 'object' || Array.isArray(stats)) throw Error('Bot stats unavailable');
  return stats;
}
app.get('/api/bot-stats', async (req, res) => {
  res.set({'Cache-Control': 'no-store', 'Vary': 'Cookie', 'X-Content-Type-Options': 'nosniff'});
  if (!req.session?.user) return res.status(401).json({error: 'Not logged in'});
  const guilds = discordGuildSnapshot(req.session);
  try {
    const stats = await readCommittedBotStats();
    return res.json({needsDiscordGuilds: !guilds, guilds: guilds || [], stats: userBotPresence(guilds, stats)});
  } catch { return res.status(503).json({error: 'Bot scan temporarily unavailable'}); }
});
app.post('/api/select-bot', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (!req.session?.user) return res.status(401).json({error: 'Not logged in'});
  const bot = String(req.body?.bot || ''), automatic = req.body?.automatic === true;
  const configured = getBotCatalog().find(entry => entry.id === bot);
  if (!configured) return res.status(400).json({error: 'Unknown bot'});
  if (!configured.full) return res.status(409).json({error: 'Bot is not configured'});
  if (req.body?.automatic !== undefined && typeof req.body.automatic !== 'boolean') return res.status(400).json({error: 'Invalid selection'});
  if (!rateLimit('bot-choice:' + req.session.user.id, 30, 60000)) return res.status(429).json({error: 'Please try again shortly'});
  const previous = req.session.selectedBot, previousUser = req.session.user.selectedBot;
  let changed = false;
  try {
    if (automatic) {
      const guilds = discordGuildSnapshot(req.session), guildId = req.body.guildId;
      if (!guilds) return res.status(409).json({error: 'Refresh your Discord server list or choose a bot manually.'});
      if (guildId !== undefined && (typeof guildId !== 'string' || !guilds.some(g => g.id === guildId))) return res.status(403).json({error: 'Server not available for this account'});
      const stats = await readCommittedBotStats(), entry = userBotPresence(guilds, stats)[bot];
      if (!entry?.matches.some(g => g.installed && (!guildId || g.id === guildId))) {
        return res.status(409).json({error: 'Bot not detected in this server yet. We’ll check again shortly.'});
      }
    }
    const result = await pool.query('UPDATE users SET selected_bot = $2, updated_at = NOW() WHERE discord_id = $1', [String(req.session.user.id), bot]);
    if (result.rowCount !== 1) return res.status(409).json({error: 'Account not found. Reconnect Discord and try again.'});
    req.session.selectedBot = bot; req.session.user.selectedBot = bot; changed = true;
    // Like the OAuth callback, the picker must commit its authenticated session
    // before the next page is allowed to reach a different web replica.
    await saveSession(req);
    return res.json({ok: true, selectedBot: bot, next: '/dashboard'});
  } catch {
    if (changed) {
      if (previous === undefined) delete req.session.selectedBot; else req.session.selectedBot = previous;
      if (previousUser === undefined) delete req.session.user.selectedBot; else req.session.user.selectedBot = previousUser;
    }
    console.error('Bot selection could not be saved.');
    return res.status(503).json({error: 'Could not save bot selection. Please try again.'});
  }
});

// Shared-store Studio mutations use the serial queue; private vault SQL uses
// its own transactions and row locks without copying unrelated global caches.
function requireWorkspaceMutation(req, res, next) {
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || '')) ||
      req.headers['x-kingmor-workspace'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site' ||
      (req.headers.origin && req.headers.origin !== getBaseUrl(req))) return res.status(403).json({error: 'Workspace request rejected'});
  next();
}
function studioTransaction(work, {stores = [], independent = false} = {}) {
  const run = async () => {
    if (!databaseReady) throw Error('Storage unavailable');
    // Vault-only SQL must not stringify/copy every customer's keys, scripts
    // and bot configuration. Only a mutation of these stores needs snapshots.
    const before = Object.fromEntries(stores.map(name => [name, {value:memoryStore[name], snapshot:JSON.stringify(memoryStore[name])}]));
    const client = await getDatabaseClient(); let committed = false;
    try {
      await client.query('BEGIN');
      const result = await work(client);
      await client.query('COMMIT'); committed = true;
      for (const [store, key] of [['scripts','scripts'],['botconfig','config'],['keys','keys']]) {
        if (before[store] && result?.[key] && memoryStore[store] === before[store].value && JSON.stringify(memoryStore[store]) === before[store].snapshot) memoryStore[store] = result[key];
      }
      return result;
    } finally { if (!committed) { try { await client.query('ROLLBACK'); } catch {} } client.release(); }
  };
  if (independent) return run(); // SQL row locks, not the global store-write queue, protect the vault.
  const operation = dbWriteQueue.then(run);
  dbWriteQueue = operation.catch(() => {});
  return operation;
}
STUDIO.register(app, {pool, transaction: studioTransaction, vaultTransaction: work => studioTransaction(work, {independent:true}), requireAuth, requireInternalSecret,
  requireMutation: requireWorkspaceMutation, secret: API_SECRET, planFor: projectPlanFromStore, limitsFor: PLAN.limitsFor,
  unseal: unsealStoreValue, sealStore: sealStoreValue, rateLimit,
  async readOriginal(client, script) {
    const row = (await client.query('SELECT raw_source FROM script_sources WHERE script_id=$1 FOR SHARE', [script.id])).rows[0];
    if (row?.raw_source == null) throw Object.assign(Error('No original is stored for this legacy script. Upload your own Lua source to the vault instead.'), {status: 409});
    return unprotectSource(row.raw_source, script.id);
  },
  onScripts(_scripts, id) { sourceMutationEpoch++; invalidateScriptDelivery(id); }, onConfig() {}, onKeys() {},
  panelFor: committedGuildPanel, detachPanel: removeGuildPanelRecord,
});

// ==================== API WHOAMI (debug) ====================
app.get("/api/whoami", (req, res) => {
  if (!req.session || !req.session.user) return res.json({ loggedIn: false });
  res.json({
    loggedIn: true,
    id: req.session.user.id,
    username: req.session.user.username,
    isAdmin: isAdminId(req.session.user.id),
    adminUserIdInServer: ADMIN_USER_ID,
  });
});

// ==================== API SCRIPTS ====================

app.get("/api/scripts", requireAuth, async (req, res) => {
  try {
    await dbWriteQueue;
    const rows = await pool.query("SELECT value FROM app_store WHERE key = $1", ['scripts']);
    const scripts = rows.rows[0]?.value;
    if (!Array.isArray(scripts)) throw new Error('Script store unavailable');
    const userId = String(req.session.user.id);
    return res.json(scripts.filter(s => String(s.ownerId) === userId)
      .map(s => ({ id:s.id, name:s.name, enabled:s.enabled, createdAt:s.createdAt })));
  } catch { return res.status(503).json({ error:'Scripts temporarily unavailable' }); }
});

async function readCommittedScripts() {
  await dbWriteQueue;
  const result = await pool.query("SELECT value FROM app_store WHERE key = $1", ['scripts']);
  if (!Array.isArray(result.rows[0]?.value)) throw new Error('Script store unavailable');
  return result.rows[0].value;
}
async function readCommittedGuildCatalog() {
  await dbWriteQueue;
  if (!databaseReady) throw Error('Script catalog unavailable');
  const result = await pool.query(`SELECT
    (SELECT value FROM app_store WHERE key='scripts') AS scripts,
    (SELECT value FROM app_store WHERE key='botconfig') AS botconfig`);
  const scripts = result.rows[0]?.scripts, config = unsealStoreValue('botconfig', result.rows[0]?.botconfig);
  if (!Array.isArray(scripts) || !config || typeof config !== 'object' || Array.isArray(config)) throw Error('Script catalog unavailable');
  return { scripts, config };
}
function internalScriptMetadata(s, config) {
  return { id: s.id, name: s.name, enabled: s.enabled,
    ownerId: s.ownerId, ownerUsername: s.ownerUsername, guildId: GUILD_SCOPE.guildForScript(s, config), unassigned: GUILD_SCOPE.isUnassigned(s, config) };
}
app.get("/api/scripts/internal", requireInternalSecret, async (req, res) => {
  const { ownerId, guildId } = req.query;
  if (guildId !== undefined && !validWebhookId(guildId)) return res.status(400).json({ error: 'Invalid guild' });
  try {
    const { scripts, config } = await readCommittedGuildCatalog();
    const filtered = scripts.filter(s => (!ownerId || String(s.ownerId) === String(ownerId)) &&
      (guildId === undefined || GUILD_SCOPE.isInGuild(s, guildId, config) || GUILD_SCOPE.isUnassigned(s, config)));
    res.set('Cache-Control', 'no-store');
    return res.json(filtered.map(s => internalScriptMetadata(s, config)));
  } catch { return res.status(503).json({ error: 'Script store unavailable' }); }
});

app.get("/api/scripts/internal/:id", requireInternalSecret, async (req, res) => {
  const { guildId } = req.query;
  if (guildId !== undefined && !validWebhookId(guildId)) return res.status(400).json({ error: 'Invalid guild' });
  try {
    const { scripts, config } = await readCommittedGuildCatalog();
    const script = scripts.find(s => String(s.id) === String(req.params.id) &&
      (guildId === undefined || GUILD_SCOPE.isInGuild(s, guildId, config) || GUILD_SCOPE.isUnassigned(s, config)));
    if (!script) return res.status(404).json({ error: "Script not found in this server" });
    res.set('Cache-Control', 'no-store');
    return res.json(internalScriptMetadata(script, config));
  } catch { return res.status(503).json({ error: 'Script store unavailable' }); }
});

// Panels are a self-service entry point, never an owner-management credential.
function committedGuildPanel(config, guildId, script) {
  return GUILD_SCOPE.isInGuild(script, guildId, config) ? GUILD_SCOPE.panelFor(config, guildId, script) : null;
}

app.get('/api/internal/script-choices', requireInternalSecret, async (req, res) => {
  const { guildId, actorId, scope, scriptId, search = '' } = req.query;
  // Roles the actor holds in this guild, sent by the bot. They only ever widen
  // access to scripts owned by someone who delegated to one of those roles.
  const actorRoles = STAFF.sanitizeRoleIds(req.query.actorRoles);
  const safeId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) &&
    !['__proto__', 'prototype', 'constructor'].includes(value);
  const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
  if (!safeId(guildId) || !safeId(actorId) || !['manager', 'panel', 'owner-panel', 'owned-panel', 'owner', 'owner-only'].includes(scope) ||
      (scriptId !== undefined && !safeId(scriptId)) || typeof search !== 'string' || search.length > 100 ||
      !Number.isSafeInteger(offset) || offset < 0 || offset > 1000000) {
    return res.status(400).json({ error: 'Invalid script search' });
  }
  try {
    const { scripts, config } = await readCommittedGuildCatalog();
    const needle = search.trim().toLocaleLowerCase('en');
    const delegatedOwners = STAFF.ownersForActor(actorRoles, STAFF.roleMapForGuild(config, guildId));
    const matching = [];
    for (const script of scripts) {
      if (!script || !safeId(String(script.id || '')) || !script.ownerId) continue;
      const ownerId = String(script.ownerId), owned = ownerId === actorId, delegated = delegatedOwners.has(ownerId);
      // Discard unrelated owners/panels before scanning legacy associations.
      // This bounds a typical request to the actor's own/delegated catalog.
      if (scope === 'panel' ? !GUILD_SCOPE.panelFor(config, guildId, script) :
          ['owner-only','owned-panel'].includes(scope) ? !owned : !(owned || delegated)) continue;
      if (!GUILD_SCOPE.isInGuild(script, guildId, config) &&
          !(owned && GUILD_SCOPE.isUnassigned(script, config) && !['panel', 'owner-panel', 'owned-panel'].includes(scope))) continue;
      const panel = GUILD_SCOPE.panelFor(config, guildId, script);
      if (['owner-panel','owned-panel'].includes(scope) && !panel) continue;
      const id = String(script.id), name = String(script.name || 'Untitled script').trim() || 'Untitled script';
      if (scriptId && id !== scriptId) continue;
      if (needle && !name.toLocaleLowerCase('en').includes(needle)) continue;
      matching.push({ id, name: name.slice(0, 100), ownerId: String(script.ownerId), guildId: GUILD_SCOPE.guildForScript(script, config), unassigned: GUILD_SCOPE.isUnassigned(script, config),
        enabled: script.enabled !== false, panelChannelId: panel ? String(panel.channelId) : null });
    }
    matching.sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) || a.id.localeCompare(b.id));
    res.set('Cache-Control', 'no-store');
    return res.json({ scripts: matching.slice(offset, offset + 25), total: matching.length, offset });
  } catch (err) {
    console.error('Script picker failed:', err.message);
    return res.status(503).json({ error: 'Script catalog temporarily unavailable' });
  }
});

function removeGuildPanelRecord(guild, scriptId) {
  if (!guild || typeof guild !== 'object') return false;
  let removed = false;
  if (guild.panels && Object.hasOwn(guild.panels, scriptId)) { delete guild.panels[scriptId]; removed = true; }
  if (String(guild.panelScriptId || '') === scriptId) {
    delete guild.panelScriptId; delete guild.panelChannelId; delete guild.panelOwnerId; removed = true;
  }
  return removed;
}

// Explicit onboarding for uploads without a guild. No picker ever offers an
// unassigned script in every Discord server. Only its real owner can bind it.
app.post('/api/internal/script-guild', requireInternalSecret, async (req, res) => {
  const { guildId, scriptId, actorId } = req.body || {};
  if (!STAFF.isSnowflake(guildId) || !STAFF.isSnowflake(actorId) || !validWebhookId(scriptId)) {
    return res.status(400).json({ error: 'Valid server, script and owner IDs required' });
  }
  const operation = dbWriteQueue.then(async () => {
    const previous = memoryStore.scripts, snapshot = JSON.stringify(previous);
    const client = await getDatabaseClient(); let committed = false;
    try {
      await client.query('BEGIN');
      const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE")).rows[0]?.value;
      const row = await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR SHARE");
      const config = unsealStoreValue('botconfig', row.rows[0]?.value);
      if (!Array.isArray(scripts) || !config || typeof config !== 'object' || Array.isArray(config)) throw Error('Script catalog unavailable');
      const script = scripts.find(s => String(s.id) === scriptId);
      if (!script || String(script.ownerId) !== actorId) throw Object.assign(Error('Only the script owner can link this script'), { status: 403 });
      const current = GUILD_SCOPE.guildForScript(script, config);
      if ((!current && !GUILD_SCOPE.isUnassigned(script, config)) || (script.guildId && String(script.guildId) !== guildId) || (current && current !== guildId)) {
        throw Object.assign(Error('This script already belongs to another server. It cannot be linked here.'), { status: 403 });
      }
      script.guildId = guildId;
      script.guildBoundAt = script.guildBoundAt || new Date().toISOString();
      await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.scripts === previous && JSON.stringify(previous) === snapshot) memoryStore.scripts = scripts;
      return { success: true, script: internalScriptMetadata(script, config) };
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  try { return res.json(await operation); }
  catch (error) { return res.status(error.status || 503).json({ error: error.status ? error.message : 'Could not link the script. Try again later.' }); }
});

// The write rechecks committed ownership/delegation AND guild scope. A stale
// menu or another owner's panel cannot authorize any of these mutations.
app.post('/api/internal/panel-config', requireInternalSecret, async (req, res) => {
  const { action, guildId, scriptId, actorId, channelId, messageId, roleId } = req.body || {};
  const actorRoles = STAFF.sanitizeRoleIds(req.body?.actorRoles);
  if (!['set', 'remove', 'buyer-role'].includes(action) || !validWebhookId(guildId) || !validWebhookId(scriptId) || !validWebhookId(actorId) ||
      (action === 'set' && (!validWebhookId(channelId) || !validWebhookId(messageId))) || (action === 'buyer-role' && !STAFF.isSnowflake(roleId))) {
    return res.status(400).json({ error: 'Invalid panel configuration' });
  }
  const operation = dbWriteQueue.then(async () => {
    const previous = memoryStore.botconfig, snapshot = JSON.stringify(previous);
    const previousScripts = memoryStore.scripts, scriptsSnapshot = JSON.stringify(previousScripts);
    const client = await getDatabaseClient(); let committed = false;
    try {
      await client.query('BEGIN');
      const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE")).rows[0]?.value;
      const row = await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR UPDATE");
      const config = unsealStoreValue('botconfig', row.rows[0]?.value);
      if (!Array.isArray(scripts) || !config || typeof config !== 'object' || Array.isArray(config)) throw Error('Panel configuration unavailable');
      const script = scripts.find(s => String(s.id) === scriptId);
      if (!GUILD_SCOPE.canManage({ script, guildId, actorId, actorRoles, config, ownerOnly: action === 'buyer-role' })) {
        throw Object.assign(Error('Script is not yours or delegated to you in this server'), { status: 403 });
      }
      if (!script.guildId) {
        script.guildId = guildId; script.guildBoundAt = new Date().toISOString();
        await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      }
      const guild = config[guildId] = { ...config[guildId] };
      let removed = false;
      if (action === 'buyer-role') {
        guild.buyerRoles = { ...guild.buyerRoles, [scriptId]: roleId };
      } else {
        guild.panels = { ...guild.panels };
        if (action === 'set') {
          const premium = (await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE")).rows[0]?.value;
          const quota = guildPanelQuota(config, premium, String(script.ownerId), guildId, scriptId);
          if (!quota.canCreate) throw Object.assign(Error('Panel limit reached. Remove an existing panel or upgrade.'), { status: 403 });
          guild.panels[scriptId] = { channelId, messageId, ownerId: String(script.ownerId), updatedAt: new Date().toISOString() };
          guild.panelScriptId = scriptId; guild.panelChannelId = channelId; guild.panelOwnerId = String(script.ownerId);
        } else {
          removed = removeGuildPanelRecord(guild, scriptId);
        }
      }
      await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='botconfig'", [JSON.stringify(sealStoreValue('botconfig', config))]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.botconfig === previous && JSON.stringify(previous) === snapshot) memoryStore.botconfig = config;
      if (memoryStore.scripts === previousScripts && JSON.stringify(previousScripts) === scriptsSnapshot) memoryStore.scripts = scripts;
      return { success: true, removed, guild };
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  try { return res.json(await operation); }
  catch (error) { return res.status(error.status || 503).json({ error: error.status ? error.message : 'Panel configuration temporarily unavailable' }); }
});

// Gateway deletion events are trusted bot input, but only exact committed
// message IDs in this guild may be removed. No snapshot can add a panel here.
app.post('/api/internal/panel-messages', requireInternalSecret, async (req, res) => {
  const { guildId, messageIds } = req.body || {};
  if (!validWebhookId(guildId) || !Array.isArray(messageIds) || !messageIds.length || messageIds.length > 100 || messageIds.some(id => !validWebhookId(id))) {
    return res.status(400).json({ error: 'Invalid panel message IDs' });
  }
  const operation = dbWriteQueue.then(async () => {
    const previous = memoryStore.botconfig, snapshot = JSON.stringify(previous);
    const previousScripts = memoryStore.scripts, scriptsSnapshot = JSON.stringify(previousScripts);
    const client = await getDatabaseClient(); let committed = false;
    try {
      await client.query('BEGIN');
      const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE")).rows[0]?.value;
      const row = await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR UPDATE");
      const config = unsealStoreValue('botconfig', row.rows[0]?.value);
      if (!Array.isArray(scripts) || !config || typeof config !== 'object' || Array.isArray(config)) throw Error('Panel configuration unavailable');
      const guild = config[guildId] || {}, ids = new Set(messageIds);
      let removed = 0, bound = false;
      for (const [scriptId, panel] of Object.entries(guild.panels || {})) {
        if (!ids.has(String(panel?.messageId || ''))) continue;
        const script = scripts.find(s => String(s.id) === scriptId);
        if (script && !script.guildId && GUILD_SCOPE.isInGuild(script, guildId, config)) {
          script.guildId = guildId; script.guildBoundAt = new Date().toISOString(); bound = true;
        }
        if (removeGuildPanelRecord(guild, scriptId)) removed++;
      }
      if (bound) await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      if (removed) await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='botconfig'", [JSON.stringify(sealStoreValue('botconfig', config))]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.botconfig === previous && JSON.stringify(previous) === snapshot) memoryStore.botconfig = config;
      if (memoryStore.scripts === previousScripts && JSON.stringify(previousScripts) === scriptsSnapshot) memoryStore.scripts = scripts;
      return { success: true, removed, guild };
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  try { return res.json(await operation); }
  catch { return res.status(503).json({ error: 'Panel cleanup temporarily unavailable' }); }
});

app.get("/api/scripts/:id/source", requireAuth, async (req, res) => {
  try {
    const data = await ownerScriptRead(String(req.session.user.id), String(req.params.id), async (client, script) => {
      const row = (await client.query('SELECT COALESCE(raw_source,protected_source) AS source FROM script_sources WHERE script_id=$1 FOR SHARE', [script.id])).rows[0];
      if (row?.source == null) throw Object.assign(Error('Source file missing'), {status:404});
      return {id:script.id, name:script.name, enabled:script.enabled, obfuscated:!!script.obfuscated,
        obfMode:script.obfMode || null, source:unprotectSource(row.source, script.id)};
    });
    res.set('Cache-Control','no-store'); return res.json(data);
  } catch (error) { return res.status(error.status || 503).json({error:error.status ? error.message : 'Source temporarily unavailable'}); }
});

// Session-only write authority: an internal bot secret or delegated Discord
// staff role is deliberately NOT enough to change another owner's program.
function requireAdminSession(req, res, next) {
  res.set('Cache-Control', 'no-store');
  if (!isAdminId(req.session?.user?.id)) return res.status(403).json({error: 'Forbidden — admin only'});
  next();
}
function requireAdminMutation(req, res, next) {
  // JSON + a non-simple header closes form/no-Origin CSRF paths, in addition
  // to the shared same-origin session middleware. No production test bypass.
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || '')) ||
      req.headers['x-kingmor-admin'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site' ||
      (req.headers.origin && req.headers.origin !== getBaseUrl(req))) {
    return res.status(403).json({error: 'Admin request rejected'});
  }
  next();
}
function requireSourceAdminRead(req, res, next) {
  res.set({'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff'});
  const sessionAdmin = isAdminId(req.session?.user?.id);
  const headerAdmin = isAdminId(String(req.headers['x-requester-id'] || '')) && checkApiSecret(req);
  if (!sessionAdmin && !headerAdmin) return res.status(403).json({error: 'Forbidden — admin only'});
  next();
}

// ==================== SITE CHANGELOG ====================
// Isolated public messages + per-account seen IDs. Bots cannot upload these
// keys through the internal store API. Always read committed replica state.
async function readSiteChangelog(userId, latestOnly = false) {
  if (!databaseReady) throw Error('Changelog unavailable');
  await dbWriteQueue;
  const projection = latestOnly ? "jsonb_build_object('entries',jsonb_build_array(value->'entries'->0))" : 'value';
  const result = await pool.query(`SELECT
    (SELECT ${projection} FROM app_store WHERE key=$1) AS changelog,
    EXISTS(SELECT 1 FROM app_store WHERE key=$1) AS has_changelog,
    (SELECT value FROM app_store WHERE key=$2) AS seen`,
    [CHANGELOG.STORE_KEY, userId ? CHANGELOG.SEEN_PREFIX + userId : 'site_changelog_anonymous']);
  const row = result.rows[0] || {};
  const data = CHANGELOG.state(row.has_changelog ? row.changelog : undefined);
  return { entries: data.entries, latest: data.entries[0], unseen: userId ? row.seen?.revision !== data.entries[0].id : null };
}
function publishSiteChangelog(revision, fields) {
  const operation = dbWriteQueue.then(async () => {
    if (!databaseReady) throw Error('Changelog unavailable');
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      await client.query('INSERT INTO app_store(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO NOTHING',
        [CHANGELOG.STORE_KEY, JSON.stringify(CHANGELOG.seed())]);
      const result = await client.query('SELECT value FROM app_store WHERE key=$1 FOR UPDATE', [CHANGELOG.STORE_KEY]);
      const data = CHANGELOG.state(result.rows[0]?.value);
      if (data.entries[0].id !== revision) throw Object.assign(Error('Changelog changed'), {code: 'CONFLICT'});
      if (['title', 'message', 'version'].every(key => data.entries[0][key] === fields[key])) {
        throw Object.assign(Error('No changes'), {code: 'UNCHANGED'});
      }
      const entry = {id: crypto.randomBytes(16).toString('hex'), ...fields, publishedAt: new Date().toISOString()};
      await client.query('UPDATE app_store SET value=$2::jsonb,updated_at=NOW() WHERE key=$1',
        [CHANGELOG.STORE_KEY, JSON.stringify({entries: [entry, ...data.entries].slice(0, CHANGELOG.LIMIT)})]);
      await client.query('COMMIT'); committed = true;
      return entry;
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  return operation;
}
async function claimSiteChangelog(userId, revision) {
  if (!databaseReady) throw Error('Changelog unavailable');
  await dbWriteQueue;
  const client = await getDatabaseClient();
  let committed = false;
  try {
    await client.query('BEGIN');
    await client.query('INSERT INTO app_store(key,value) VALUES($1,$2::jsonb) ON CONFLICT(key) DO NOTHING',
      [CHANGELOG.STORE_KEY, JSON.stringify(CHANGELOG.seed())]);
    // Keep a publish from overtaking an old claim; a stale tab must not mark a
    // newer update read or overwrite a newer seen marker after a lock wait.
    const result = await client.query('SELECT value FROM app_store WHERE key=$1 FOR SHARE', [CHANGELOG.STORE_KEY]);
    const latest = CHANGELOG.state(result.rows[0]?.value).entries[0];
    let claimed = false;
    if (latest.id === revision) {
      const saved = await client.query(`INSERT INTO app_store(key,value) VALUES($1,$2::jsonb)
        ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value,updated_at=NOW()
        WHERE app_store.value->>'revision' IS DISTINCT FROM $3 RETURNING key`,
        [CHANGELOG.SEEN_PREFIX + userId, JSON.stringify({revision}), revision]);
      claimed = saved.rows.length === 1;
    }
    await client.query('COMMIT'); committed = true;
    return {claimed, stale: latest.id !== revision};
  } finally {
    if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
    client.release();
  }
}
app.get('/api/changelog', async (req, res) => {
  // Public text can also be read by the static landing site. No credentialed
  // CORS, identity, author IDs or private admin data are exposed.
  res.set({'Cache-Control': 'no-store', 'Access-Control-Allow-Origin': '*', 'Vary': 'Cookie', 'X-Content-Type-Options': 'nosniff'});
  try { return res.json(await readSiteChangelog(req.session?.user?.id, req.query?.latest === '1')); }
  catch { return res.status(503).json({error: 'Updates are temporarily unavailable. Please try again.'}); }
});
app.post('/api/changelog/seen', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const userId = req.session?.user?.id, revision = req.body?.revision;
  if (!userId) return res.status(401).json({error: 'Sign in to save your update status'});
  if (!/^application\/json(?:\s*;|$)/i.test(String(req.headers['content-type'] || '')) ||
      req.headers['x-kingmor-changelog'] !== '1' || req.headers['sec-fetch-site'] === 'cross-site' ||
      (req.headers.origin && req.headers.origin !== getBaseUrl(req))) return res.status(403).json({error: 'Request rejected'});
  if (typeof revision !== 'string' || !CHANGELOG.ID.test(revision)) return res.status(400).json({error: 'Valid update required'});
  if (!rateLimit('changelog-seen:' + userId, 30, 60000)) return res.status(429).json({error: 'Please try again shortly'});
  try { return res.json(await claimSiteChangelog(String(userId), revision)); }
  catch { return res.status(503).json({error: 'Update status could not be saved. Please try again.'}); }
});
app.get('/api/admin/changelog', requireAdminSession, async (req, res) => {
  try {
    const data = await readSiteChangelog(undefined, true);
    return res.json({entry: data.latest, revision: data.latest.id, historyLimit: CHANGELOG.LIMIT});
  } catch { return res.status(503).json({error: 'Changelog could not be loaded. Please try again.'}); }
});
app.post('/api/admin/changelog', requireAdminSession, requireAdminMutation, async (req, res) => {
  const fields = CHANGELOG.fields(req.body), revision = req.body?.revision;
  if (!fields || typeof revision !== 'string' || !CHANGELOG.ID.test(revision)) {
    return res.status(400).json({error: 'Use a title (80 characters), version (32), message (6,000 / 12 KB) and loaded revision.'});
  }
  try {
    const entry = await publishSiteChangelog(revision, fields);
    return res.json({success: true, entry, revision: entry.id});
  } catch (error) {
    if (error.code === 'CONFLICT') return res.status(409).json({error: 'Another update was published. Reload before publishing; your draft was kept.'});
    if (error.code === 'UNCHANGED') return res.status(409).json({error: 'Nothing has changed. Edit the message, title or version before publishing.'});
    return res.status(503).json({error: 'Update was not published. Your draft was kept; please try again.'});
  }
});
function adminChangelogTabs(active) {
  return `<nav class="admin-tabs" aria-label="Admin pages"><a href="/admin/dashboard"${active === 'overview' ? ' aria-current="page"' : ''}>Overview</a><a href="/admin/maintenance"${active === 'maintenance' ? ' aria-current="page"' : ''}>Maintenance</a><a href="/admin/sources"${active === 'sources' ? ' aria-current="page"' : ''}>Player Source</a><a href="/admin/changelog"${active === 'changelog' ? ' aria-current="page"' : ''} data-i18n="Changelog">Changelog</a></nav>`;
}
app.get('/admin/maintenance', isAdmin, (req, res) => {
  res.set('Cache-Control','no-store');
  const body = `<main class="wrap maintenance-admin"><div class="page-head"><span class="page-kicker">ADMIN / MAINTENANCE</span><h1>A pause.<br><em>On your terms.</em></h1><p>Keep everyone informed while you work. Only saving changes the live service.</p></div>
    ${adminChangelogTabs('maintenance')}
    <div class="maintenance-grid"><form class="card maintenance-editor" data-maintenance-editor aria-busy="true">
      <div class="maintenance-heading"><h2>Maintenance mode</h2><span class="badge" data-maintenance-state aria-label="Saved maintenance state">Loading…</span></div>
      <label class="maintenance-switch" for="maintenance-enabled"><input id="maintenance-enabled" name="maintenance" type="checkbox" disabled><span><b>Enable maintenance</b><small>Pause normal workspace access and Dashboard loader delivery.</small></span></label>
      <label for="maintenance-message">Public message</label><textarea id="maintenance-message" name="maintenanceMessage" maxlength="500" rows="5" placeholder="${MAINTENANCE.DEFAULT_MESSAGE}" aria-describedby="maintenance-message-note" disabled></textarea>
      <div class="maintenance-writing-note" id="maintenance-message-note"><span>Plain text · shown on the website and in Discord</span><span data-maintenance-count>0 / 500</span></div>
      <p class="maintenance-status" data-maintenance-status role="status" aria-live="polite">Loading saved maintenance settings…</p>
      <div class="maintenance-actions"><button class="btn btn-gold" type="submit" disabled>Save maintenance</button><button class="btn btn-ghost" type="button" data-maintenance-reload>Reload saved</button></div>
      <p class="hint">The ON/OFF badge is the last confirmed saved state, not your draft. Turn the switch off and save here to restore access.</p>
    </form><aside class="maintenance-aside"><section class="card"><span class="page-kicker">MESSAGE PREVIEW · NOT PUBLISHED</span><h2>We'll be right back.</h2><p class="maintenance-message" data-maintenance-preview>${MAINTENANCE.DEFAULT_MESSAGE}</p><a class="text-link" href="/maintenance?preview=1">View saved page preview ${uiIcon("external")}</a></section>
      <section class="maintenance-safety"><h3>What stays available?</h3><ul><li>Admin sign-in and Admin controls.</li><li>Health checks, legal pages and authenticated bot sync.</li><li>Your scripts, keys, panels and backups stay stored.</li></ul><h3>What pauses?</h3><p>Normal website access, new loader delivery and Discord access actions. Running Dashboard scripts stop at their next lease check. Existing grants do not bypass maintenance. Standalone downloaded OBF files are unchanged.</p><p class="hint">This control starts OFF after upgrading from releases that ignored maintenance. Only an explicit admin save can activate it.</p></section></aside></div>
    <script src="/maintenance-admin.js?v=${PACKAGE_VERSION}" defer></script></main>`;
  res.send(page({req,title:'Kingmor — Maintenance controls',active:'admin',body,shell:'app'}));
});
app.get('/admin/changelog', isAdmin, (req, res) => {
  res.set('Cache-Control', 'no-store');
  const body = `<main class="wrap changelog-admin">
    <div class="page-head"><span class="page-kicker">ADMIN / CHANGELOG</span><h1>A little news.<br><em>A better connection.</em></h1><p>Write once. Let everyone know what’s new.</p></div>
    ${adminChangelogTabs('changelog')}
    <div class="changelog-editor-grid">
      <form id="changelog-editor" class="card changelog-editor" data-changelog-editor>
        <div class="changelog-section-title"><span class="changelog-dot"></span><h2>Publish an update</h2><span class="badge">ADMIN ONLY</span></div>
        <p class="hint">Only Publish sends a new popup. Typing and previewing never notify anyone.</p>
        <div class="changelog-field-row"><div><label for="changelog-title">Title</label><input id="changelog-title" maxlength="80" required disabled></div><div><label for="changelog-version">Version / label</label><input id="changelog-version" maxlength="32" required disabled></div></div>
        <label for="changelog-message">Your message</label><textarea id="changelog-message" maxlength="6000" rows="11" required placeholder="What changed? What should people know?" disabled></textarea>
        <div class="changelog-writing-note"><span>Plain text · line breaks supported</span><span data-changelog-count>0 / 6,000</span></div>
        <p class="changelog-editor-status" role="status" aria-live="polite">Loading the latest update…</p>
        <div class="changelog-actions"><button class="btn btn-gold" type="submit" disabled>Publish update ${uiIcon('external')}</button><button class="btn btn-ghost" type="button" data-changelog-reload>Reload saved</button><a class="text-link" href="/changelog">View changelog</a></div>
        <p class="hint changelog-publish-note">Each publish creates one new update. Signed-in readers see it once per account; guests once per browser. Open tabs check for news every 30 seconds.</p>
      </form>
      <aside class="changelog-preview-column"><span class="page-kicker">LIVE PREVIEW · NOT PUBLISHED</span><div class="changelog-preview changelog-pop-card"><div class="changelog-pop-head"><img src="/kingmor-update.svg" width="56" height="56" alt="" aria-hidden="true"><div><span class="changelog-eyebrow">A LITTLE UPDATE</span><span class="changelog-meta" data-changelog-preview-version>New release</span></div><span class="changelog-preview-close" aria-hidden="true">×</span></div><h2 data-changelog-preview-title>Your next update</h2><p class="changelog-pop-message" data-changelog-preview-message>Your message will appear here. Keep it friendly, clear and to the point.</p><div class="changelog-pop-footer"><span class="text-link">All updates</span><span class="btn btn-gold btn-sm">Got it</span></div></div><p class="hint">Your own Kingmor Spark emoji. A small card, not a full-screen interruption.</p><div class="changelog-publish-tip">${uiIcon('shield')} <span>Messages are public. Never publish credentials, private source or customer details.</span></div></aside>
    </div>
  </main>`;
  res.send(page({req, title: 'Kingmor — Publish changelog', active: 'admin', body, shell: 'app'}));
});
app.get('/changelog', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  let entries = [], unavailable = false;
  try { entries = (await readSiteChangelog()).entries; } catch { unavailable = true; }
  const cards = entries.map((entry, index) => `<article class="changelog-entry" id="update-${entry.id}"><div class="changelog-timeline-marker" aria-hidden="true"><span></span></div><div class="changelog-entry-meta"><span class="changelog-version">${escapeHtml(entry.version)}</span><time datetime="${entry.publishedAt}">${new Date(entry.publishedAt).toLocaleDateString('en-GB', {day:'numeric',month:'long',year:'numeric',timeZone:'UTC'})}</time>${index === 0 ? '<span class="changelog-latest">LATEST</span>' : ''}</div><h2>${escapeHtml(entry.title)}</h2><p class="changelog-entry-message">${escapeHtml(entry.message)}</p></article>`).join('');
  const body = `<main class="wrap changelog-page"><div class="changelog-page-head"><div><span class="page-kicker">THE CHANGELOG</span><h1>Small updates.<br><em>Better every day.</em></h1><p>New things, thoughtful fixes, and the little details that make Kingmor better.</p></div><img class="changelog-hero-emoji" src="/kingmor-update.svg" width="110" height="110" alt="Kingmor Spark, our smiling custom update emoji"></div><div class="changelog-feed">${cards || `<div class="card changelog-empty">${unavailable ? 'Updates are temporarily unavailable. Please refresh to try again.' : 'Your next update is on its way.'}</div>`}</div><p class="changelog-history-note">The latest ${CHANGELOG.LIMIT} published updates. Popup already closed? Everything is still here.</p>${isAdminId(req.session?.user?.id) ? '<a class="btn btn-ghost" href="/admin/changelog">Publish an update</a>' : ''}</main>`;
  res.send(page({req, title: 'Kingmor — Changelog', active: 'changelog', body}));
});

// A single committed snapshot, never the optimistic per-replica script list.
async function readAdminSourceSnapshot(id) {
  if (!databaseReady) throw new Error('Source database unavailable');
  await dbWriteQueue;
  const result = await pool.query(`SELECT
    (SELECT item FROM app_store CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(value)='array' THEN value ELSE '[]'::jsonb END
    ) AS entry(item) WHERE key='scripts' AND item->>'id'=$1 LIMIT 1) AS script,
    protected_source, raw_source, EXTRACT(EPOCH FROM updated_at)::text AS source_version
    FROM script_sources WHERE script_id=$1
      AND NOT EXISTS(SELECT 1 FROM delivery_revoked_scripts WHERE script_id=$1)`, [id]);
  const row = result.rows[0];
  if (!row?.script) throw Object.assign(new Error('Script or source not found'), {code: 'NOT_FOUND'});
  return row;
}
function adminSourceResponse(row) {
  const s = row.script;
  return {id: s.id, name: s.name, ownerId: s.ownerId, ownerUsername: s.ownerUsername,
    enabled: s.enabled, createdAt: s.createdAt, updatedAt: s.updatedAt,
    obfMode: isPlainDelivery(s) ? 'none' : 'kingmor', hasOriginal: row.raw_source != null,
    revision: ADMIN_SOURCE.revision(s, row.source_version),
    source: unprotectSource(row.raw_source ?? row.protected_source, s.id)};
}
function adminSourceError(res, error) {
  if (error.code === 'NOT_FOUND') return res.status(404).json({error: 'Script or source not found'});
  if (error.code === 'CONFLICT') return res.status(409).json({error: 'Source changed. Reload it before saving; your draft has not been saved.'});
  return res.status(503).json({error: 'Source temporarily unavailable'});
}

// Admin edits keep a dedicated, bounded backup even for free-plan owners. They
// never consume/drop paid owner history, keys, quotas, ownership or status.
function publishAdminSource(id, expectedRevision, next) {
  const operation = dbWriteQueue.then(async () => {
    if (!databaseReady) throw new Error('Source database unavailable');
    const previous = memoryStore.scripts, snapshot = JSON.stringify(previous);
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE")).rows[0]?.value;
      if (!Array.isArray(scripts)) throw new Error('Script store unavailable');
      const script = scripts.find(s => String(s.id) === id);
      const revoked = await client.query('SELECT script_id FROM delivery_revoked_scripts WHERE script_id=$1', [id]);
      const current = (await client.query(`SELECT protected_source, raw_source,
        EXTRACT(EPOCH FROM updated_at)::text AS source_version FROM script_sources WHERE script_id=$1 FOR UPDATE`, [id])).rows[0];
      if (!script || !current || revoked.rows.length) throw Object.assign(new Error('Script not found'), {code: 'NOT_FOUND'});
      if (ADMIN_SOURCE.revision(script, current.source_version) !== expectedRevision) throw Object.assign(new Error('Source changed'), {code: 'CONFLICT'});
      // Re-envelope historical plaintext/KM1 backups before retaining them.
      await client.query(`INSERT INTO admin_source_versions
        (version_id,script_id,owner_id,protected_source,raw_source,obf_mode,obf_engine,obf_macro,guard_version)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [crypto.randomBytes(16).toString('hex'), id, String(script.ownerId),
          protectSource(unprotectSource(current.protected_source, id), id),
          current.raw_source == null ? null : protectSource(unprotectSource(current.raw_source, id), id),
          script.obfMode || null, script.obfEngine || null, script.obfMacro || null, script.guardVersion || 0]);
      await client.query(`DELETE FROM admin_source_versions WHERE script_id=$1 AND version_id NOT IN
        (SELECT version_id FROM admin_source_versions WHERE script_id=$1
          ORDER BY created_at DESC,version_id DESC LIMIT $2)`, [id, ADMIN_SOURCE.BACKUP_LIMIT]);
      const updated = await client.query(`UPDATE script_sources SET protected_source=$2,raw_source=$3,
        updated_at=GREATEST(NOW(),updated_at+INTERVAL '1 microsecond') WHERE script_id=$1
        RETURNING EXTRACT(EPOCH FROM updated_at)::text AS source_version`, [id, next.protectedSource, next.rawSource]);
      Object.assign(script, {protected: true, obfuscated: next.obfMode !== 'none', obfMode: next.obfMode,
        obfEngine: next.obfEngine, obfMacro: next.obfMode === 'none' ? null : 'kingmor',
        guardVersion: GUARD_POLICY_VERSION, updatedAt: new Date().toISOString()});
      await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      await client.query(`INSERT INTO workspace_audit(event_id,owner_id,script_id,action,actor_type)
        VALUES($1,$2,$3,'script.admin_updated','admin')`, [crypto.randomBytes(16).toString('hex'), String(script.ownerId), id]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.scripts === previous && JSON.stringify(previous) === snapshot) memoryStore.scripts = scripts;
      sourceMutationEpoch++; invalidateScriptDelivery(id);
      return {revision: ADMIN_SOURCE.revision(script, updated.rows[0].source_version), updatedAt: script.updatedAt};
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  return operation;
}

app.get('/api/scripts/:id/source/admin', requireSourceAdminRead, async (req, res) => {
  try { return res.json(adminSourceResponse(await readAdminSourceSnapshot(String(req.params.id)))); }
  catch (error) { return adminSourceError(res, error); }
});
app.get('/api/scripts/:id/source/admin/download', requireSourceAdminRead, async (req, res) => {
  try {
    const data = adminSourceResponse(await readAdminSourceSnapshot(String(req.params.id)));
    const safeName = String(data.name || data.id).replace(/[^a-zA-Z0-9._-]+/g, '_') + '.lua';
    res.set({'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${safeName}"`});
    return res.send(data.source);
  } catch (error) { return adminSourceError(res, error); }
});
app.put('/api/scripts/:id/source/admin', requireAdminSession, requireAdminMutation, async (req, res) => {
  const id = String(req.params.id), {source, revision} = req.body || {};
  if (typeof source !== 'string' || !source.trim() || !/^[0-9a-f]{64}$/.test(String(revision || ''))) {
    return res.status(400).json({error: 'Lua source and its loaded revision are required'});
  }
  if (Buffer.byteLength(source, 'utf8') > MAX_SOURCE_BYTES) return res.status(413).json({error: 'Source is too large'});
  let current;
  try {
    current = await readAdminSourceSnapshot(id);
    if (ADMIN_SOURCE.revision(current.script, current.source_version) !== revision) throw Object.assign(new Error('Source changed'), {code: 'CONFLICT'});
  } catch (error) { return adminSourceError(res, error); }
  // No caller-supplied mode: editing must not silently weaken a protected build.
  const mode = isPlainDelivery(current.script) ? 'none' : 'kingmor';
  let build;
  try { build = await buildDelivery(source, mode, id, 'kingmor', res); }
  catch (error) {
    if (replyProtectionResourceError(res, error)) return;
    return res.status(422).json(kingmorCompileResponse(error, 'the existing source and its backups were not changed'));
  }
  if (!build?.lua?.trim()) return res.status(503).json({error: 'Build unavailable; source was not saved'});
  try {
    const saved = await publishAdminSource(id, revision, {protectedSource: protectSource(build.lua, id),
      rawSource: protectSource(source, id), obfMode: mode, obfEngine: build.meta.engine});
    return res.json({success: true, ...saved, obfMode: mode, backupLimit: ADMIN_SOURCE.BACKUP_LIMIT});
  } catch (error) { return adminSourceError(res, error); }
});
app.get('/api/scripts/:id/source/admin/versions', requireSourceAdminRead, async (req, res) => {
  const id = String(req.params.id);
  try {
    await readAdminSourceSnapshot(id);
    const result = await pool.query(`SELECT version_id,created_at,obf_mode,(raw_source IS NOT NULL) AS has_source
      FROM admin_source_versions WHERE script_id=$1 ORDER BY created_at DESC,version_id DESC LIMIT $2`, [id, ADMIN_SOURCE.BACKUP_LIMIT]);
    return res.json({versions: result.rows.map(v => ({id: v.version_id, createdAt: v.created_at, mode: v.obf_mode, hasSource: v.has_source}))});
  } catch (error) { return adminSourceError(res, error); }
});
app.get('/api/scripts/:id/source/admin/versions/:versionId', requireSourceAdminRead, async (req, res) => {
  const id = String(req.params.id), version = String(req.params.versionId);
  if (!ADDON.REVISION.test(version)) return res.status(404).json({error: 'Backup not found'});
  try {
    await readAdminSourceSnapshot(id);
    const row = (await pool.query('SELECT raw_source,protected_source FROM admin_source_versions WHERE script_id=$1 AND version_id=$2', [id, version])).rows[0];
    if (!row) return res.status(404).json({error: 'Backup not found'});
    return res.json({source: unprotectSource(row.raw_source ?? row.protected_source, id), hasOriginal: row.raw_source != null});
  } catch (error) { return adminSourceError(res, error); }
});

// Only this cache holds decrypted addition builds; never put them in scripts,
// raw_source, owner history, or an internal bot's full-store snapshot.
const platformAddonCache = new Map();
async function composePlatformAddition(userSource, addon) {
  if (!addon?.enabled) return userSource;
  let lua = platformAddonCache.get(addon.revision);
  if (!lua) {
    const row = (await pool.query('SELECT protected_source FROM platform_addon_versions WHERE revision=$1', [addon.revision])).rows[0];
    if (!row) throw new Error('Platform script build unavailable');
    lua = unprotectSource(row.protected_source, ADDON.SOURCE_DOMAIN);
    if (!lua.trim() || Buffer.byteLength(lua, 'utf8') > ADDON.MAX_COMPILED_BYTES) throw new Error('Platform script build unavailable');
    cacheBounded(platformAddonCache, addon.revision, lua, value => Buffer.byteLength(value, 'utf8'), 2 * ADDON.MAX_COMPILED_BYTES);
  }
  return ADDON.compose(userSource, lua);
}
async function readDeliveredProgram(state) {
  const source = await readDeliverySource(state.script.id, state.sourceVersion);
  return source == null ? null : composePlatformAddition(source, state.addon);
}
async function readPlatformAddon() {
  if (!databaseReady) throw new Error('Platform script database unavailable');
  await dbWriteQueue;
  const result = await pool.query('SELECT value FROM app_store WHERE key=$1', [ADDON.STORE_KEY]);
  return ADDON.summary(result.rows[0]?.value);
}
async function platformAddonEditor() {
  if (!databaseReady) throw new Error('Platform script database unavailable');
  await dbWriteQueue;
  // One statement avoids loading an old source with a newly committed revision.
  const result = await pool.query(`SELECT a.value, v.raw_source FROM app_store a
    LEFT JOIN platform_addon_versions v ON v.revision=a.value->>'revision' WHERE a.key=$1`, [ADDON.STORE_KEY]);
  const value = ADDON.summary(result.rows[0]?.value);
  if (!value.revision) return {...value, source: ''};
  try {
    if (result.rows[0].raw_source == null) throw new Error('Source missing');
    return {...value, source: unprotectSource(result.rows[0].raw_source, ADDON.SOURCE_DOMAIN)};
  } catch { return {...value, source: '', sourceUnavailable: true}; }
}
function publishPlatformAddon(expectedRevision, next, disableOnly = false) {
  const operation = dbWriteQueue.then(async () => {
    if (!databaseReady) throw new Error('Platform script database unavailable');
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      // Establish a lock even for the very first save on concurrent replicas.
      await client.query("INSERT INTO app_store(key,value) VALUES($1,'null'::jsonb) ON CONFLICT(key) DO NOTHING", [ADDON.STORE_KEY]);
      const old = (await client.query('SELECT value FROM app_store WHERE key=$1 FOR UPDATE', [ADDON.STORE_KEY])).rows[0]?.value;
      // Emergency disable must work without compiling or decrypting a bad build.
      // Keep malformed config fail-closed otherwise; do not silently ignore it.
      const current = disableOnly ? {revision: typeof old?.revision === 'string' ? old.revision : ''} : ADDON.summary(old);
      if (current.revision !== expectedRevision) throw Object.assign(new Error('Platform script changed'), {code: 'CONFLICT'});
      const revision = crypto.randomBytes(16).toString('hex');
      let value;
      if (disableOnly) {
        const title = typeof old?.title === 'string' && old.title.trim() && old.title.length <= 80 && !/[\u0000-\u001f\u007f]/.test(old.title) ? old.title : 'Platform script';
        const policy = Number.isSafeInteger(old?.guardVersion) && old.guardVersion >= 0 ? old.guardVersion : 0;
        const copy = await client.query(`INSERT INTO platform_addon_versions(revision,title,enabled,raw_source,protected_source,guard_version)
          SELECT $1,$2,false,raw_source,protected_source,$3 FROM platform_addon_versions WHERE revision=$4 RETURNING revision`,
          [revision, title, policy, current.revision]);
        if (!copy.rows.length) await client.query(`INSERT INTO platform_addon_versions(revision,title,enabled,raw_source,protected_source,guard_version)
          VALUES($1,$2,false,$3,$4,0)`, [revision,title,protectSource('',ADDON.SOURCE_DOMAIN),protectSource('',ADDON.SOURCE_DOMAIN)]);
        value = {enabled: false, title, guardVersion: policy};
      } else {
        await client.query(`INSERT INTO platform_addon_versions(revision,title,enabled,raw_source,protected_source,guard_version)
          VALUES($1,$2,$3,$4,$5,$6)`, [revision, next.title, next.enabled,
          protectSource(next.source, ADDON.SOURCE_DOMAIN), protectSource(next.lua, ADDON.SOURCE_DOMAIN), GUARD_POLICY_VERSION]);
        value = {enabled: next.enabled, title: next.title, guardVersion: GUARD_POLICY_VERSION};
      }
      value = {...value, revision, updatedAt: new Date().toISOString()};
      await client.query('UPDATE app_store SET value=$2::jsonb,updated_at=NOW() WHERE key=$1', [ADDON.STORE_KEY,JSON.stringify(value)]);
      await client.query(`DELETE FROM platform_addon_versions WHERE revision<>$1 AND revision NOT IN
        (SELECT revision FROM platform_addon_versions WHERE revision<>$1 ORDER BY created_at DESC,revision DESC LIMIT $2)`, [revision, ADDON.VERSION_LIMIT - 1]);
      await client.query(`INSERT INTO workspace_audit(event_id,owner_id,script_id,action,actor_type)
        VALUES($1,$2,'','platform_script.updated','admin')`, [crypto.randomBytes(16).toString('hex'),ADMIN_USER_ID]);
      await client.query('COMMIT'); committed = true;
      platformAddonCache.clear(); deliveryB64Cache.clear();
      return value;
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  return operation;
}
function platformAddonError(res, error) {
  if (error.code === 'CONFLICT') return res.status(409).json({error: 'Platform script changed. Reload before saving; your draft was kept.'});
  return res.status(503).json({error: 'Platform script temporarily unavailable'});
}
app.get('/api/admin/platform-script', requireAdminSession, async (req, res) => {
  try { return res.json(await platformAddonEditor()); }
  catch (error) { return platformAddonError(res, error); }
});
app.put('/api/admin/platform-script', requireAdminSession, requireAdminMutation, async (req, res) => {
  const {source, title, enabled, revision} = req.body || {};
  if (typeof revision !== 'string' || (revision !== '' && !ADDON.REVISION.test(revision)) || typeof enabled !== 'boolean' ||
      typeof source !== 'string' || (enabled && !source.trim()) || typeof title !== 'string' || !title.trim() ||
      title.trim().length > 80 || /[\u0000-\u001f\u007f]/.test(title)) return res.status(400).json({error: 'Title, Lua source, status and loaded revision are required'});
  if (Buffer.byteLength(source, 'utf8') > ADDON.MAX_SOURCE_BYTES) return res.status(413).json({error: 'Platform source is limited to 64 KB'});
  try {
    if ((await readPlatformAddon()).revision !== revision) throw Object.assign(new Error('Platform script changed'), {code: 'CONFLICT'});
  } catch (error) { return platformAddonError(res, error); }
  let lua = '';
  if (source.trim()) {
    try {
      const build = await protectScriptIsolated('return function(...)\n' + source + '\nend', 'kingmor', '', 'kingmor', res, {requireSession: true});
      lua = build.lua;
      if (!lua?.trim() || Buffer.byteLength(lua, 'utf8') > ADDON.MAX_COMPILED_BYTES) return res.status(413).json({error: 'Platform build exceeds 1 MB; shorten the addition'});
    } catch (error) {
      if (replyProtectionResourceError(res, error)) return;
      // The server-only factory wrapper adds one source line. Never echo Lua.
      if (Number.isSafeInteger(error.sourceLine)) error.sourceLine = Math.min(source.split('\n').length, Math.max(1, error.sourceLine - 1));
      return res.status(422).json(kingmorCompileResponse(error, 'the current platform script was not changed'));
    }
  }
  try { return res.json({success: true, ...await publishPlatformAddon(revision, {source, lua, title: title.trim(), enabled})}); }
  catch (error) { return platformAddonError(res, error); }
});
app.post('/api/admin/platform-script/disable', requireAdminSession, requireAdminMutation, async (req, res) => {
  const revision = req.body?.revision;
  if (typeof revision !== 'string' || revision.length > 128) return res.status(400).json({error: 'Loaded revision required'});
  try { return res.json({success: true, ...await publishPlatformAddon(revision, null, true)}); }
  catch (error) { return platformAddonError(res, error); }
});
app.get('/api/admin/platform-script/versions', requireAdminSession, async (req, res) => {
  try {
    const result = await pool.query(`SELECT revision,title,created_at FROM platform_addon_versions
      ORDER BY created_at DESC,revision DESC LIMIT $1`, [ADDON.VERSION_LIMIT]);
    return res.json({versions: result.rows.map(v => ({id: v.revision, title: v.title, createdAt: v.created_at}))});
  } catch (error) { return platformAddonError(res, error); }
});
app.get('/api/admin/platform-script/versions/:revision', requireAdminSession, async (req, res) => {
  if (!ADDON.REVISION.test(String(req.params.revision))) return res.status(404).json({error: 'Backup not found'});
  try {
    const row = (await pool.query('SELECT title,raw_source FROM platform_addon_versions WHERE revision=$1', [req.params.revision])).rows[0];
    if (!row) return res.status(404).json({error: 'Backup not found'});
    return res.json({title: row.title, source: unprotectSource(row.raw_source, ADDON.SOURCE_DOMAIN)});
  } catch (error) { return platformAddonError(res, error); }
});
// Owners can see exactly whether the platform adds code; this endpoint never
// exposes the admin editor or its source and does not change their originals.
app.get('/api/platform-script/status', requireAuth, async (req, res) => {
  res.set('Cache-Control','no-store');
  try {
    const {enabled,title,updatedAt} = await readPlatformAddon();
    return res.json({enabled,title,updatedAt});
  } catch (error) { return platformAddonError(res, error); }
});

// Serialize creation with the shared script row. A successful response means
// both the protected source and its metadata committed, and quota was checked
// against the committed plan rather than a stale process-local snapshot.
async function createOwnedScript(script, protectedPayload, rawPayload) {
  const operation = dbWriteQueue.then(async () => {
    const previous = memoryStore.scripts;
    const previousSnapshot = JSON.stringify(previous);
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const sr = await client.query("SELECT value FROM app_store WHERE key = 'scripts' FOR UPDATE");
      const pr = await client.query("SELECT value FROM app_store WHERE key = $1 FOR SHARE", ['premium']);
      const scripts = sr.rows[0]?.value, plans = pr.rows[0]?.value;
      if (!Array.isArray(scripts) || !plans || typeof plans !== 'object' || Array.isArray(plans)) throw new Error('Script store unavailable');
      const plan = projectPlanFromStore(plans, script.ownerId);
      const limit = SCRIPT_LIMIT[plan], count = scripts.filter(s => String(s.ownerId) === String(script.ownerId)).length;
      if (count >= limit) {
        const error = new Error(`${PLAN.planBadge(plan)} plan allows ${limit} scripts (${count}/${limit}).`);
        Object.assign(error, { code: 'LIMIT', count, limit, plan });
        throw error;
      }
      const revoked = await client.query('SELECT script_id FROM delivery_revoked_scripts WHERE script_id=$1', [String(script.id)]);
      if (scripts.some(s => String(s.id) === String(script.id)) || revoked.rows.length) throw new Error('Script ID collision');
      await client.query(`INSERT INTO script_sources (script_id, protected_source, raw_source)
        VALUES ($1, $2, $3)`, [script.id, protectedPayload, rawPayload]);
      scripts.push(script);
      await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key = 'scripts'", [JSON.stringify(scripts)]);
      await client.query("COMMIT"); committed = true;
      // Other legacy routes may have changed their optimistic snapshot while
      // the transaction was awaiting PostgreSQL. Preserve those edits and add
      // the newly committed script to that snapshot before its queued write.
      if (memoryStore.scripts === previous && JSON.stringify(previous) === previousSnapshot) memoryStore.scripts = scripts;
      else if (Array.isArray(memoryStore.scripts) && !memoryStore.scripts.some(s => String(s.id) === String(script.id))) memoryStore.scripts.push(script);
      sourceMutationEpoch++; deliverySourceCache.delete(script.id);
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(e => { if (e.code !== 'LIMIT') console.error('Script creation failed:', e.message); });
  return operation;
}

app.post("/api/scripts", requireAuth, async (req, res) => {
  const { name, source, guildId } = req.body;
  if (guildId != null && guildId !== '' && !STAFF.isSnowflake(guildId)) return res.status(400).json({ error: 'Invalid Discord server ID' });
  const rawMode = deliveryMode(req.body);
  if (!rawMode) return res.status(400).json({error:'Choose Obf Kingmor or No Obfuscate; legacy engines have been removed.'});
  if (typeof name !== "string" || !name.trim()) return res.status(400).json({ error: "Script name is required" });
  if (typeof source !== "string" || !source.trim()) return res.status(400).json({ error: "Lua source is required" });
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) return res.status(413).json({ error: `File too large. Maximum ${MAX_SOURCE_BYTES / (1024 * 1024)} MB.` });

  const userId = String(req.session.user.id);
  // Avoid compiling large uploads when the committed quota is already full.
  // This is only a fast precheck; createOwnedScript rechecks under row locks.
  try {
    const [sr, pr] = await Promise.all([
      pool.query("SELECT value FROM app_store WHERE key = $1", ['scripts']),
      pool.query("SELECT value FROM app_store WHERE key = $1", ['premium']),
    ]);
    const scripts = sr.rows[0]?.value, plans = pr.rows[0]?.value;
    if (!Array.isArray(scripts) || !plans || typeof plans !== 'object' || Array.isArray(plans)) throw new Error('Script quota unavailable');
    const plan = projectPlanFromStore(plans, userId), limit = SCRIPT_LIMIT[plan];
    const count = scripts.filter(s => String(s.ownerId) === userId).length;
    if (count >= limit) return res.status(403).json({
      error: `${PLAN.planBadge(plan)} plan allows ${limit} scripts (${count}/${limit}).`,
      limitReached: true, count, limit, premium: plan !== 'free', plan,
    });
  } catch { return res.status(503).json({ error: "Script quota unavailable" }); }
  const id = generateId();
  const filename = `${id}.lua`;
  let finalSource = null, finalMeta = null;
  try {
    const build = await buildDelivery(source, rawMode, id, req.body.macro, res);
    finalSource = build.lua; finalMeta = build.meta;
  } catch (e) {
    console.error("Obf Kingmor upload compilation failed");
    if (replyProtectionResourceError(res, e)) return;
    return res.status(422).json(kingmorCompileResponse(e, 'no weaker fallback was generated and the script was not stored'));
  }
  if (!finalSource || !String(finalSource).trim()) {
    return res.status(500).json({ error: "Protection failed — script was not stored" });
  }
  const protectedPayload = protectSource(finalSource, id);
  const rawPayload = protectSource(source, id);

  const script = {
    id, name: name.trim().slice(0, 100), filename, enabled: true,
    protected: true,
    obfuscated: rawMode !== 'none',
    obfMode: rawMode,
    obfEngine: finalMeta?.engine || null,
    obfMacro: rawMode === 'none' ? null : "kingmor",
    guardVersion: GUARD_POLICY_VERSION,
    ownerId: userId, ownerUsername: req.session.user.username,
    guildId: guildId || null, createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  try {
    await createOwnedScript(script, protectedPayload, rawPayload);
  } catch (e) {
    if (e.code === 'LIMIT') return res.status(403).json({
      error: e.message, limitReached: true, count: e.count, limit: e.limit,
      premium: e.plan !== 'free', plan: e.plan,
    });
    return res.status(503).json({ error: "Could not save protected script" });
  }

  console.log(`Script created: "${script.name}" (${script.id}) by ${script.ownerId}`);

  const base = getBaseUrl(req);
  res.json({
    success: true,
    script: { id: script.id, name: script.name, enabled: script.enabled, createdAt: script.createdAt, obfMode: script.obfMode, obfuscated: script.obfuscated },
    build: { engine: finalMeta?.engine || null, fallback: !!finalMeta?.fallback },
    loader: `${base}/api/loader/${id}.lua`,
  });
});

app.put("/api/scripts/:id", requireAuth, async (req, res) => {
  const { name, source } = req.body;
  let script;
  try { script = await ownedScriptCommitted(String(req.session.user.id), String(req.params.id)); }
  catch { return res.status(503).json({error:'Script temporarily unavailable'}); }
  if (!script) return res.status(404).json({error:'Script not found'});
  script = {...script};

  if (name !== undefined) {
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ error: "Script name cannot be empty" });
    }
    script.name = name.trim().slice(0, 100);
  }

  let buildInfo = null;
  if (source !== undefined) {
    if (typeof source !== "string" || !source.trim()) {
      return res.status(400).json({ error: "Lua source cannot be empty" });
    }
    if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
      return res.status(413).json({ error: `File too large. Maximum ${MAX_SOURCE_BYTES / (1024 * 1024)} MB.` });
    }
    const rawMode = deliveryMode(req.body, isPlainDelivery(script) ? 'none' : 'kingmor');
    if (!rawMode) return res.status(400).json({error:'Choose Obf Kingmor or No Obfuscate; legacy engines have been removed.'});

    let finalSource = null, finalMeta = null;
    try {
      const build = await buildDelivery(source, rawMode, script.id, req.body.macro, res);
      finalSource = build.lua; finalMeta = build.meta;
    } catch (e) {
      console.error("Obf Kingmor edit compilation failed");
      if (replyProtectionResourceError(res, e)) return;
      return res.status(422).json(kingmorCompileResponse(e, 'no weaker fallback was generated and the edit was not saved'));
    }
    if (!finalSource || !String(finalSource).trim()) {
      return res.status(500).json({ error: "Protection failed — edit was not saved" });
    }

    const protectedPayload = protectSource(finalSource, script.id);
    const rawPayload = protectSource(source, script.id);
    let currentPlan;
    try { currentPlan = await userPlanCommitted(script.ownerId); }
    catch { return res.status(503).json({ error: "Plan status unavailable" }); }
    if (currentPlan !== 'free') {
      try {
        const saved = await publishScriptWithHistory(script.ownerId, script.id, {
          protectedSource: protectedPayload, rawSource: rawPayload, name: script.name,
          obfMode: rawMode, obfEngine: finalMeta?.engine || null, obfMacro: rawMode === 'none' ? null : "kingmor",
          guardVersion: GUARD_POLICY_VERSION,
        });
        recordWorkspaceEvent(saved.ownerId, saved.id, 'script.updated');
        return res.json({ success: true, script: { id: saved.id, name: saved.name, enabled: saved.enabled, updatedAt: saved.updatedAt, obfMode: saved.obfMode, obfuscated: saved.obfuscated },
          build: { engine: finalMeta?.engine || null, fallback: !!finalMeta?.fallback } });
      } catch (e) {
        if (e.code === "HISTORY_FULL") return res.status(409).json({ error: "Version history is full. Delete a saved version before editing." });
        if (e.code === "PLAN") return res.status(409).json({ error: "Plan changed while editing. Retry the save." });
        if (e.code === "NOT_FOUND") return res.status(404).json({ error: "Script or source not found" });
        return res.status(503).json({ error: "Could not save protected script and version" });
      }
    }
    try {
      const saved = await publishFreeScript(script.ownerId, script.id, {
        protectedSource: protectedPayload, rawSource: rawPayload, name: name !== undefined ? script.name : undefined,
        obfMode: rawMode, obfEngine: finalMeta?.engine || null,
        obfMacro: rawMode === 'none' ? null : "kingmor",
        guardVersion: GUARD_POLICY_VERSION,
      });
      recordWorkspaceEvent(saved.ownerId, saved.id, 'script.updated');
      return res.json({ success: true, script: { id: saved.id, name: saved.name, enabled: saved.enabled, updatedAt: saved.updatedAt, obfMode: saved.obfMode, obfuscated: saved.obfuscated },
        build: { engine: finalMeta?.engine || null, fallback: !!finalMeta?.fallback } });
    } catch (e) {
      if (e.code === 'PLAN') return res.status(409).json({ error: "Plan changed while editing. Retry the save." });
      if (e.code === 'NOT_FOUND') return res.status(404).json({ error: "Script or source not found" });
      return res.status(503).json({ error: "Could not save protected script" });
    }
  }

  try { script = await updateOwnedScriptMetadata(String(req.session.user.id), script.id, {name:script.name}); }
  catch (error) { return res.status(error.status || 503).json({error:error.status ? error.message : 'Could not save script'}); }
  console.log(`Script updated: "${script.name}" (${script.id}) by ${script.ownerId}`);

  res.json({
    success: true,
    script: { id: script.id, name: script.name, enabled: script.enabled, updatedAt: script.updatedAt },
    build: buildInfo,
  });
});

// A standalone OBF build is charged only after successful compilation. Lock the
// shared usage row so concurrent replicas cannot spend the same remaining slot.
async function consumeObfQuota(userId, artifact) {
  const operation = dbWriteQueue.then(async () => {
    const previousCache = memoryStore.obf_usage;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      const planRow = await client.query("SELECT value FROM app_store WHERE key = $1 FOR SHARE", ['premium']);
      const usageRow = await client.query("SELECT value FROM app_store WHERE key = $1 FOR UPDATE", ['obf_usage']);
      const usage = usageRow.rows[0]?.value;
      if (!planRow.rows[0]?.value || !usage || typeof usage !== 'object' || Array.isArray(usage)) throw new Error('OBF usage unavailable');
      const plan = projectPlanFromStore(planRow.rows[0].value, userId);
      const limit = OBF_LIMIT[plan], current = Number(usage[userId]?.count) || 0;
      if (current >= limit) {
        await client.query('COMMIT'); committed = true;
        return { allowed:false, used:current, limit, plan };
      }
      if (!artifact || !OBF_ARTIFACTS.ID.test(artifact.id) || !artifact.source) throw Error('Authenticated artifact required');
      await client.query(`INSERT INTO obf_artifacts(build_id,owner_id,name,protected_source,revision,guard_version)
        VALUES($1,$2,$3,$4,$5,$6)`, [artifact.id, String(userId), artifact.name, artifact.source, artifact.revision, GUARD_POLICY_VERSION]);
      usage[userId] = { ...(usage[userId] || {}), count:current+1, lastAt:new Date().toISOString() };
      await client.query('UPDATE app_store SET value=$2::jsonb, updated_at=NOW() WHERE key=$1', ['obf_usage', JSON.stringify(usage)]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.obf_usage === previousCache) memoryStore.obf_usage = usage;
      return { allowed:true, used:current+1, limit, plan };
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => console.error('Authenticated OBF persistence failed.'));
  return operation;
}
async function userPlanCommitted(ownerId) {
  if (!databaseReady) throw new Error('Database unavailable');
  await dbWriteQueue;
  const result = await pool.query("SELECT value FROM app_store WHERE key = $1", ['premium']);
  if (!result.rows[0]?.value) throw new Error('Plan store unavailable');
  return projectPlanFromStore(result.rows[0].value, String(ownerId));
}
async function ownedScriptCommitted(ownerId, scriptId) {
  if (!databaseReady) throw new Error("Database unavailable");
  await dbWriteQueue;
  const result = await pool.query("SELECT value FROM app_store WHERE key = $1", ["scripts"]);
  if (!Array.isArray(result.rows[0]?.value)) throw new Error("Script store unavailable");
  return result.rows[0].value.find(s => String(s.id) === String(scriptId) && String(s.ownerId) === String(ownerId)) || null;
}

// Hold ownership stable through sensitive reads. In particular, a replica's
// old cache is never sufficient after a permanent ownership transfer.
async function ownerScriptRead(owner, id, work, admin = false) {
  return studioTransaction(async client => {
    const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR SHARE")).rows[0]?.value;
    if (!Array.isArray(scripts)) throw Error('Script store unavailable');
    const script = scripts.find(s => String(s.id) === id && (String(s.ownerId) === owner || admin && isAdminId(owner)));
    if (!script) throw Object.assign(Error('Script not found'), {status:404});
    return work(client, script);
  });
}
async function ownerScriptKeys(owner, id) {
  return ownerScriptRead(owner, id, async client => {
    const row = (await client.query("SELECT value FROM app_store WHERE key='keys' FOR SHARE")).rows[0];
    const keys = unsealStoreValue('keys', row?.value);
    if (!Array.isArray(keys)) throw Error('Keys unavailable');
    return keys.filter(k => String(k.scriptId) === id);
  });
}
async function updateOwnedScriptMetadata(owner, id, patch) {
  const result = await studioTransaction(async client => {
    const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE")).rows[0]?.value;
    if (!Array.isArray(scripts)) throw Error('Script store unavailable');
    const script = scripts.find(s => String(s.id) === id && String(s.ownerId) === owner);
    if (!script) throw Object.assign(Error('Script not found'), {status:404});
    if (patch.name !== undefined) script.name = patch.name;
    if (patch.toggle) script.enabled = !script.enabled;
    script.updatedAt = new Date().toISOString();
    await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
    return {scripts, script};
  }, {stores:['scripts']});
  invalidateScriptDelivery(id); return result.script;
}

// Deliberately fixed event names and metadata only: no raw key, HWID, token,
// source, IP address, proof, or request body is accepted by this recorder.
const WORKSPACE_EVENTS = new Set(['auth.allowed','auth.denied','key.created','key.revoked','key.reset',
  'script.updated','script.restored','project.keys.created','token.created','token.revoked']);
let pendingWorkspaceEvents = 0, lastWorkspacePurge = 0;
function recordWorkspaceEvent(owner, scriptId, action, actor = 'session') {
  if (action === 'auth.allowed') trackRecentScriptRun(owner, scriptId);
  if (!databaseReady || !owner || !WORKSPACE_EVENTS.has(action) || !['session','developer','loader'].includes(actor) || pendingWorkspaceEvents >= 64) return;
  pendingWorkspaceEvents++;
  const uid=String(owner).slice(0,128), sid=String(scriptId || '').slice(0,128);
  const run = async () => {
    await pool.query(`INSERT INTO workspace_metrics(owner_id,script_id,day,action,count) VALUES($1,$2,CURRENT_DATE,$3,1)
      ON CONFLICT(owner_id,script_id,day,action) DO UPDATE SET count=workspace_metrics.count+1`, [uid,sid,action]);
    if (!action.startsWith('auth.')) await pool.query(`INSERT INTO workspace_audit(event_id,owner_id,script_id,action,actor_type)
      VALUES($1,$2,$3,$4,$5)`, [crypto.randomBytes(16).toString('hex'),uid,sid,action,actor]);
    if (Date.now()-lastWorkspacePurge > 24*60*60*1000) {
      lastWorkspacePurge = Date.now();
      await pool.query("DELETE FROM workspace_metrics WHERE day < CURRENT_DATE - 90");
      await pool.query("DELETE FROM workspace_audit WHERE created_at < NOW() - INTERVAL '90 days'");
    }
  };
  run().catch(e => console.warn('Workspace event could not be recorded:', e.message)).finally(() => { pendingWorkspaceEvents--; });
}

app.get("/api/scripts/:id/versions", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.id);
  try {
    if (!await ownedScriptCommitted(owner, id)) return res.status(404).json({ error: "Script not found" });
    const result = await pool.query(`SELECT version_id, obf_mode, obf_engine, created_at, (raw_source IS NOT NULL) AS has_source
      FROM script_versions WHERE script_id=$1 AND owner_id=$2 ORDER BY created_at DESC, version_id DESC`, [id, owner]);
    const plan = await userPlanCommitted(owner);
    res.set("Cache-Control", "no-store");
    return res.json({ versions: result.rows.map(v => ({ id: v.version_id, mode: v.obf_mode, engine: v.obf_engine, createdAt: v.created_at, hasSource: v.has_source })),
      canRestore: plan !== 'free', limit: plan === 'super_premium' ? 'unlimited' : PLAN.rank(plan) >= 3 ? 50 : 10 });
  } catch (e) { return res.status(503).json({ error: "Version history unavailable" }); }
});

app.delete("/api/scripts/:id/versions/:version", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.id);
  try {
    if (!await ownedScriptCommitted(owner, id)) return res.status(404).json({ error: "Script not found" });
    const result = await pool.query("DELETE FROM script_versions WHERE version_id=$1 AND script_id=$2 AND owner_id=$3", [req.params.version, id, owner]);
    return result.rowCount ? res.json({ success: true }) : res.status(404).json({ error: "Version not found" });
  } catch (e) { return res.status(503).json({ error: "Version history unavailable" }); }
});

app.post("/api/scripts/:id/versions/:version/restore", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id);
  try {
    const script = await publishScriptWithHistory(owner, String(req.params.id), null, String(req.params.version), res);
    recordWorkspaceEvent(owner, script.id, 'script.restored');
    return res.json({ success: true, script: { id: script.id, name: script.name, updatedAt: script.updatedAt } });
  } catch (e) {
    if (e.code === "NOT_FOUND") return res.status(404).json({ error: "Script or version not found" });
    if (e.code === "PLAN") return res.status(403).json({ error: "Restoring versions requires Premium, Ultra or Super Premium" });
    if (e.code === "HISTORY_FULL") return res.status(409).json({ error: "Version history is full. Delete a saved version before restoring." });
    if (e.code === "KM_RESTORE_SOURCE_REQUIRED") return res.status(409).json({ error: "This version has no original source. Re-upload the original to build Obf Kingmor; a retired engine cannot be restored." });
    if (e.code === "KM_RESTORE_CHANGED") return res.status(409).json({ error: "Version changed during compilation. Please retry." });
    if (replyProtectionResourceError(res, e)) return;
    if (e.code === "KM_KINGMOR_COMPILE") return res.status(422).json(kingmorCompileResponse(e, 'no weaker fallback was generated and the current version was not changed'));
    return res.status(503).json({ error: "Could not restore version" });
  }
});

// Projects organize existing scripts. A project key is represented as one
// ordinary per-script key record with the same secret and projectKeyId, so
// legacy delivery, per-script HWID binding and revocation stay compatible.
function projectPlanFromStore(store, owner) {
  return PLAN.activeEntry(store, owner, {admin:isAdminId(owner)})?.plan || 'free';
}
async function projectTransaction(owner, work) {
  const operation = dbWriteQueue.then(async () => {
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      // The shared row lock serializes project quota and membership changes
      // across web replicas, rather than trusting an in-process cache.
      const sr = await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE");
      const pr = await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE");
      const scripts = sr.rows[0]?.value, premium = pr.rows[0]?.value;
      if (!Array.isArray(scripts) || !premium || typeof premium !== 'object') throw new Error("Workspace unavailable");
      const result = await work(client, scripts, projectPlanFromStore(premium, owner));
      await client.query("COMMIT"); committed = true;
      return result;
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(e => console.error("Project operation failed:", e.message));
  return operation;
}
function workspaceError(code, message) { const e = new Error(message); e.code = code; return e; }
function sendWorkspaceError(res, e) {
  if (e.code === 'NOT_FOUND') return res.status(404).json({ error: 'Project or script not found' });
  if (e.code === 'PLAN') return res.status(403).json({ error: e.message });
  if (e.code === 'LIMIT') return res.status(409).json({ error: e.message });
  if (e.code === 'INPUT') return res.status(400).json({ error: e.message });
  return res.status(503).json({ error: 'Project workspace unavailable' });
}
async function findOwnedProject(client, owner, id) {
  const result = await client.query("SELECT project_id, name, created_at FROM workspace_projects WHERE project_id=$1 AND owner_id=$2", [id, owner]);
  return result.rows[0] || null;
}

app.get("/api/projects", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id);
  try {
    await dbWriteQueue;
    const [projects, members, scriptRows, planRows] = await Promise.all([
      pool.query("SELECT project_id, name, created_at FROM workspace_projects WHERE owner_id=$1 ORDER BY created_at", [owner]),
      pool.query(`SELECT m.project_id, m.script_id FROM workspace_project_scripts m
        JOIN workspace_projects p ON p.project_id=m.project_id WHERE p.owner_id=$1`, [owner]),
      pool.query("SELECT value FROM app_store WHERE key='scripts'"),
      pool.query("SELECT value FROM app_store WHERE key='premium'"),
    ]);
    const scripts = scriptRows.rows[0]?.value;
    if (!Array.isArray(scripts) || !planRows.rows[0]?.value) throw new Error('Workspace unavailable');
    const owned = new Map(scripts.filter(s => String(s.ownerId) === owner).map(s => [String(s.id), s]));
    return res.json({ projects: projects.rows.map(p => ({ id: p.project_id, name: p.name, createdAt: p.created_at,
      scripts: members.rows.filter(m => m.project_id === p.project_id && owned.has(String(m.script_id)))
        .map(m => ({ id: m.script_id, name: owned.get(String(m.script_id)).name })) })), plan: projectPlanFromStore(planRows.rows[0].value, owner) });
  } catch { return res.status(503).json({ error: 'Project workspace unavailable' }); }
});

app.post("/api/projects", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  if (!name || name.length > 60) return res.status(400).json({ error: 'Project name must be 1–60 characters' });
  try {
    const project = await projectTransaction(owner, async (client, _scripts, plan) => {
      const count = await client.query("SELECT COUNT(*)::int AS count FROM workspace_projects WHERE owner_id=$1", [owner]);
      const limit = plan === 'super_premium' ? Infinity : PLAN.rank(plan) >= 3 ? 30 : plan === 'premium' ? 10 : 1;
      if (Number(count.rows[0].count) >= limit) throw workspaceError('LIMIT', `Project limit reached (${limit})`);
      const id = crypto.randomBytes(16).toString('hex');
      await client.query("INSERT INTO workspace_projects(project_id, owner_id, name) VALUES($1,$2,$3)", [id, owner, name]);
      return { id, name };
    });
    return res.json({ success: true, project });
  } catch (e) { return sendWorkspaceError(res, e); }
});

app.post("/api/projects/:id/scripts", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.id), scriptId = String(req.body?.scriptId || '');
  if (!scriptId || scriptId.length > 128) return res.status(400).json({ error: 'scriptId required' });
  try {
    await projectTransaction(owner, async (client, scripts, plan) => {
      if (!await findOwnedProject(client, owner, id) || !scripts.some(s => String(s.id) === scriptId && String(s.ownerId) === owner)) throw workspaceError('NOT_FOUND', 'Project or script not found');
      const exists = await client.query("SELECT script_id FROM workspace_project_scripts WHERE project_id=$1 AND script_id=$2", [id, scriptId]);
      if (exists.rows.length) return;
      const count = await client.query("SELECT COUNT(*)::int AS count FROM workspace_project_scripts WHERE project_id=$1", [id]);
      const limit = plan === 'super_premium' ? Infinity : PLAN.rank(plan) >= 3 ? 30 : plan === 'premium' ? 15 : 3;
      if (Number(count.rows[0].count) >= limit) throw workspaceError('LIMIT', `Project script limit reached (${limit})`);
      await client.query("INSERT INTO workspace_project_scripts(project_id, script_id) VALUES($1,$2)", [id, scriptId]);
    });
    return res.json({ success: true });
  } catch (e) { return sendWorkspaceError(res, e); }
});

app.delete("/api/projects/:id/scripts/:scriptId", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.id);
  try {
    await projectTransaction(owner, async client => {
      if (!await findOwnedProject(client, owner, id)) throw workspaceError('NOT_FOUND', 'Project not found');
      await client.query("DELETE FROM workspace_project_scripts WHERE project_id=$1 AND script_id=$2", [id, String(req.params.scriptId)]);
    });
    return res.json({ success: true, note: 'Previously issued keys keep their original scope.' });
  } catch (e) { return sendWorkspaceError(res, e); }
});

app.delete("/api/projects/:id", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.id);
  try {
    await projectTransaction(owner, async client => {
      const result = await client.query("DELETE FROM workspace_projects WHERE project_id=$1 AND owner_id=$2", [id, owner]);
      if (!result.rowCount) throw workspaceError('NOT_FOUND', 'Project not found');
    });
    return res.json({ success: true, note: 'Previously issued keys remain valid until revoked.' });
  } catch (e) { return sendWorkspaceError(res, e); }
});

app.post("/api/projects/:id/keys", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.id);
  const amount = Number(req.body?.amount), days = Number(req.body?.days);
  if (!Number.isInteger(amount) || amount < 1 || amount > 50 || !Number.isInteger(days) || days < 0 || days > 3650) return res.status(400).json({ error: 'Amount must be 1–50 and duration 0–3650 days' });
  try {
    const generated = await projectTransaction(owner, async (client, scripts, plan) => {
      if (plan === 'free') throw workspaceError('PLAN', 'Project keys require Premium, Ultra or Super Premium');
      if (!await findOwnedProject(client, owner, id)) throw workspaceError('NOT_FOUND', 'Project not found');
      const members = await client.query("SELECT script_id FROM workspace_project_scripts WHERE project_id=$1 ORDER BY script_id", [id]);
      const owned = new Set(scripts.filter(s => String(s.ownerId) === owner).map(s => String(s.id)));
      const ids = members.rows.map(r => String(r.script_id));
      if (!ids.length || ids.some(sid => !owned.has(sid))) throw workspaceError('INPUT', 'Project must contain only existing scripts you own');
      if (ids.length > (PLAN.rank(plan) >= 3 ? 100 : 15)) throw workspaceError('LIMIT', 'Project has more scripts than your plan allows');
      const previousCache = memoryStore.keys;
      const keyRows = await client.query("SELECT value FROM app_store WHERE key='keys' FOR UPDATE");
      const keys = unsealStoreValue('keys', keyRows.rows[0]?.value);
      if (!Array.isArray(keys)) throw new Error('Key store unavailable');
      const known = new Set(keys.map(k => normalizeKey(k.key)));
      const now = new Date(), expiry = days ? new Date(now.getTime() + days * 86400000).toISOString() : null;
      const out = [], additions = [];
      for (let i=0; i<amount; i++) {
        let secret; do { secret = crypto.randomBytes(16).toString('hex'); } while (known.has(secret));
        known.add(secret); out.push(secret);
        const projectKeyId = crypto.randomBytes(16).toString('hex');
        for (const sid of ids) additions.push({ key: secret, scriptId: sid, projectId: id, projectKeyId,
          userId: null, username: null, hwid: null, hwids: [], maxHwid: 1, expiry,
          hwidGeneration: crypto.randomBytes(16).toString('hex'), createdAt: now.toISOString(), createdBy: owner, redeemedAt: null });
      }
      const refs = additions.map(k => keyReference(API_SECRET, k.scriptId, k.key));
      const revoked = await client.query("SELECT key_ref FROM delivery_revoked_keys WHERE key_ref = ANY($1::text[])", [refs]);
      if (revoked.rows.length) throw new Error('Generated key collision; retry');
      keys.push(...additions);
      await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='keys'", [JSON.stringify(sealStoreValue('keys', keys))]);
      return { keys: out, scriptCount: ids.length, committedKeys: keys, previousCache };
    });
    // As with other key mutations, delivery re-reads committed PostgreSQL.
    if (memoryStore.keys === generated.previousCache) memoryStore.keys = generated.committedKeys;
    recordWorkspaceEvent(owner, '', 'project.keys.created');
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, keys: generated.keys, scriptCount: generated.scriptCount });
  } catch (e) { return sendWorkspaceError(res, e); }
});

// Developer tokens are independent from the internal bot API secret. Only a
// keyed digest is stored; the bearer value is shown exactly once at creation.
const DEVELOPER_SCOPES = new Set(['scripts:read', 'keys:read', 'keys:write']);
// Rolling in-memory counter for successful loader authorizations. It stores no
// credentials, device identifiers, source, or request data and resets on restart.
const recentScriptRuns = new Map();
function trackRecentScriptRun(owner, scriptId) {
  const key = String(owner || ''), now = Date.now();
  if (!key || !scriptId) return;
  const events = (recentScriptRuns.get(key) || []).filter(event => event.at > now - 60_000);
  events.push({at: now, scriptId: String(scriptId).slice(0, 128)});
  if (events.length > 5000) events.splice(0, events.length - 5000);
  recentScriptRuns.set(key, events);
  if (recentScriptRuns.size > 5000) recentScriptRuns.delete(recentScriptRuns.keys().next().value);
}
app.get('/api/workspace/runs-per-minute', requireAuth, (req, res) => {
  const key = String(req.session.user.id), cutoff = Date.now() - 60_000;
  const events = (recentScriptRuns.get(key) || []).filter(event => event.at > cutoff);
  recentScriptRuns.set(key, events);
  const byScript = {}, trend = Array(6).fill(0), bucketMs = 10_000;
  const now = Date.now();
  for (const event of events) {
    byScript[event.scriptId] = (byScript[event.scriptId] || 0) + 1;
    const bucket = Math.min(5, Math.floor((event.at - (now - 60_000)) / bucketMs));
    if (bucket >= 0) trend[bucket]++;
  }
  res.set('Cache-Control', 'no-store');
  return res.json({runsPerMinute: events.length, byScript, trend, windowSeconds: 60, sampledAt: new Date().toISOString()});
});
function developerTokenDigest(token) {
  return crypto.createHmac('sha256', API_SECRET).update('kingmor-developer-token-v1\0').update(String(token)).digest('hex');
}
app.get('/api/analytics', requireAuth, async (req, res) => {
  const owner=String(req.session.user.id);
  try {
    await dbWriteQueue;
    const premium=await pool.query("SELECT value FROM app_store WHERE key='premium'");
    if (!premium.rows[0]?.value) throw new Error('Plan store unavailable');
    const plan=projectPlanFromStore(premium.rows[0].value,owner);
    const days=PLAN.rank(plan)>=3?90:plan==='premium'?30:1;
    const metrics=await pool.query(`SELECT day,script_id,action,count FROM workspace_metrics
      WHERE owner_id=$1 AND day >= CURRENT_DATE - ($2::int - 1) ORDER BY day DESC,script_id,action LIMIT 2000`,[owner,days]);
    const audit=plan==='free'?{rows:[]}:await pool.query(`SELECT script_id,action,actor_type,created_at FROM workspace_audit
      WHERE owner_id=$1 AND created_at >= NOW() - ($2::int * INTERVAL '1 day') ORDER BY created_at DESC LIMIT 100`,[owner,days]);
    res.set('Cache-Control','no-store');
    return res.json({plan,days,metrics:metrics.rows.map(m=>({day:m.day,scriptId:m.script_id,action:m.action,count:Number(m.count)})),
      audit:audit.rows.map(a=>({scriptId:a.script_id,action:a.action,actor:a.actor_type,at:a.created_at}))});
  } catch { return res.status(503).json({error:'Analytics unavailable'}); }
});

app.get('/api/developer/tokens', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(`SELECT token_id, label, scopes, created_at, expires_at, revoked_at
      FROM developer_tokens WHERE owner_id=$1 ORDER BY created_at DESC`, [String(req.session.user.id)]);
    res.set('Cache-Control', 'no-store');
    return res.json({ tokens: result.rows.map(t => ({ id:t.token_id, label:t.label, scopes:t.scopes,
      createdAt:t.created_at, expiresAt:t.expires_at, revokedAt:t.revoked_at })) });
  } catch { return res.status(503).json({ error:'Developer tokens unavailable' }); }
});
app.post('/api/developer/tokens', requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
  const scopes = req.body?.scopes, days = Number(req.body?.days);
  if (!label || label.length > 60 || !Array.isArray(scopes) || !scopes.length || scopes.length > DEVELOPER_SCOPES.size ||
      new Set(scopes).size !== scopes.length || scopes.some(s => !DEVELOPER_SCOPES.has(s)) || !Number.isInteger(days) || days < 1 || days > 365) {
    return res.status(400).json({ error:'Invalid token label, scopes or duration' });
  }
  try {
    const created = await projectTransaction(owner, async (client, _scripts, plan) => {
      if (plan === 'free') throw workspaceError('PLAN', 'Developer API requires Premium, Ultra or Super Premium');
      if (days > (PLAN.rank(plan) >= 3 ? 365 : 90)) throw workspaceError('PLAN', 'Token duration exceeds your plan');
      const result = await client.query('SELECT COUNT(*)::int AS count FROM developer_tokens WHERE owner_id=$1 AND revoked_at IS NULL AND expires_at>NOW()', [owner]);
      const limit = plan === 'super_premium' ? Infinity : PLAN.rank(plan) >= 3 ? 5 : 1;
      if (Number(result.rows[0].count) >= limit) throw workspaceError('LIMIT', `Active token limit reached (${limit})`);
      const id = crypto.randomBytes(16).toString('hex');
      const token = 'kmd_' + id + '_' + crypto.randomBytes(32).toString('base64url');
      const expiry = new Date(Date.now() + days*86400000).toISOString();
      await client.query('INSERT INTO developer_tokens(token_id,owner_id,label,digest,scopes,expires_at) VALUES($1,$2,$3,$4,$5::jsonb,$6)',
        [id,owner,label,developerTokenDigest(token),JSON.stringify(scopes),expiry]);
      return { id, token, expiresAt:expiry };
    });
    recordWorkspaceEvent(owner, '', 'token.created');
    res.set('Cache-Control', 'no-store');
    return res.json({ success:true, ...created });
  } catch (e) { return sendWorkspaceError(res,e); }
});
app.delete('/api/developer/tokens/:id', requireAuth, async (req, res) => {
  try {
    const result = await pool.query('UPDATE developer_tokens SET revoked_at=NOW() WHERE token_id=$1 AND owner_id=$2 AND revoked_at IS NULL',
      [String(req.params.id),String(req.session.user.id)]);
    if (result.rowCount) recordWorkspaceEvent(String(req.session.user.id), '', 'token.revoked');
    return result.rowCount ? res.json({ success:true }) : res.status(404).json({ error:'Token not found' });
  } catch { return res.status(503).json({ error:'Developer tokens unavailable' }); }
});
async function requireDeveloper(req, res, next) {
  res.set({ 'Cache-Control':'no-store', 'Referrer-Policy':'no-referrer', 'X-Content-Type-Options':'nosniff' });
  const ip = String(req.ip || 'ip');
  if (!rateLimit('developer-ip:' + ip, 300, 60000)) return res.status(429).json({ error:'Rate limited' });
  const match = /^Bearer (kmd_([a-f0-9]{32})_[A-Za-z0-9_-]{43})$/.exec(String(req.get('authorization') || ''));
  if (!match) return res.status(401).json({ error:'Invalid developer token' });
  try {
    await dbWriteQueue;
    const result = await pool.query(`SELECT token_id, owner_id, digest, scopes, expires_at, revoked_at,
      (SELECT value FROM app_store WHERE key='premium') AS premium FROM developer_tokens WHERE token_id=$1`, [match[2]]);
    const token = result.rows[0];
    const provided = Buffer.from(developerTokenDigest(match[1]),'hex');
    const expected = Buffer.from(String(token?.digest || ''),'hex');
    if (!token || expected.length !== provided.length || !crypto.timingSafeEqual(expected,provided) || token.revoked_at ||
        new Date(token.expires_at).getTime() <= Date.now()) return res.status(401).json({ error:'Invalid developer token' });
    const plan = projectPlanFromStore(token.premium, token.owner_id);
    if (plan === 'free') return res.status(403).json({ error:'Developer API requires an active Premium, Ultra or Super Premium plan' });
    if (!Array.isArray(token.scopes) || !token.scopes.every(s => DEVELOPER_SCOPES.has(s))) return res.status(401).json({ error:'Invalid developer token' });
    if (!rateLimit('developer-token:' + token.token_id, 120, 60000)) return res.status(429).json({ error:'Rate limited' });
    req.developer = { ownerId:String(token.owner_id), scopes:token.scopes, plan };
    return next();
  } catch { return res.status(503).json({ error:'Developer API unavailable' }); }
}
function requireDeveloperScope(scope) {
  return (req,res,next) => req.developer.scopes.includes(scope) ? next() : res.status(403).json({ error:'Insufficient token scope' });
}
app.use('/api/v1', requireDeveloper);
app.get('/api/v1/scripts', requireDeveloperScope('scripts:read'), async (req,res) => {
  try {
    const result = await pool.query("SELECT value FROM app_store WHERE key='scripts'");
    if (!Array.isArray(result.rows[0]?.value)) throw new Error('Script store unavailable');
    return res.json({ scripts:result.rows[0].value.filter(s => String(s.ownerId) === req.developer.ownerId)
      .map(s => ({ id:s.id,name:s.name,enabled:!!s.enabled,createdAt:s.createdAt,updatedAt:s.updatedAt })) });
  } catch { return res.status(503).json({ error:'Scripts unavailable' }); }
});
app.get('/api/v1/scripts/:id/keys', requireDeveloperScope('keys:read'), async (req,res) => {
  const id=String(req.params.id), owner=req.developer.ownerId;
  try {
    if (!await ownedScriptCommitted(owner,id)) return res.status(404).json({ error:'Script not found' });
    return res.json({ keys:(await readCommittedKeys()).filter(k => String(k.scriptId) === id).map(k => ({
      ref:keyReference(API_SECRET,id,k.key), userId:k.userId||null, expiry:k.expiry||null, expired:keyIsExpired(k), devices:boundHwids(k).length,
    })) });
  } catch { return res.status(503).json({ error:'Keys unavailable' }); }
});
app.post('/api/v1/scripts/:id/keys', requireDeveloperScope('keys:write'), async (req,res) => {
  const id=String(req.params.id), owner=req.developer.ownerId, amount=Number(req.body?.amount), days=Number(req.body?.days);
  if (!Number.isInteger(amount)||amount<1||amount>50||!Number.isInteger(days)||days<0||days>3650) return res.status(400).json({ error:'Invalid amount or duration' });
  try {
    if (!await ownedScriptCommitted(owner,id)) return res.status(404).json({ error:'Script not found' });
    const now=new Date(), expiry=days?new Date(now.getTime()+days*86400000).toISOString():null;
    const add=Array.from({length:amount},()=>({ key:crypto.randomBytes(16).toString('hex'), scriptId:id, userId:null,
      username:null, hwid:null, hwids:[], maxHwid:1, expiry, createdAt:now.toISOString(), createdBy:owner, redeemedAt:null }));
    await mergeBotKeySnapshot(null,{add,remove:[],reset:[]});
    recordWorkspaceEvent(owner, id, 'key.created', 'developer');
    return res.json({ success:true, keys:add.map(k=>k.key) });
  } catch { return res.status(503).json({ error:'Could not create keys' }); }
});
app.delete('/api/v1/scripts/:id/keys/:ref', requireDeveloperScope('keys:write'), async (req,res) => {
  const id=String(req.params.id), owner=req.developer.ownerId;
  try {
    if (!await ownedScriptCommitted(owner,id)) return res.status(404).json({ error:'Script not found' });
    const key=findKeyByReference(await readCommittedKeys(),API_SECRET,id,req.params.ref);
    if (!key) return res.status(404).json({ error:'Key not found' });
    await mergeBotKeySnapshot(null,{add:[],remove:[{scriptId:id,key:key.key}],reset:[]});
    recordWorkspaceEvent(owner, id, 'key.revoked', 'developer');
    return res.json({success:true});
  } catch { return res.status(503).json({error:'Could not revoke key'}); }
});

app.post("/api/scripts/:id/toggle", requireAuth, async (req, res) => {
  try {
    const script = await updateOwnedScriptMetadata(String(req.session.user.id), String(req.params.id), {toggle:true});
    return res.json({success:true, enabled:script.enabled});
  } catch (error) { return res.status(error.status || 503).json({error:error.status ? error.message : 'Could not save script'}); }
});

app.delete("/api/scripts/:id", requireAuth, async (req, res) => {
  try {
    await deleteOwnedScript(req.session.user.id, req.params.id);
    return res.json({ success: true });
  } catch (e) {
    if (e.code === 'NOT_FOUND') return res.status(404).json({ error: 'Script not found' });
    if (e.code === 'FORBIDDEN') return res.status(403).json({ error: 'Forbidden' });
    return res.status(503).json({ error: 'Could not delete script' });
  }
});

app.delete("/api/scripts/internal/:id", requireInternalSecret, async (req, res) => {
  const owner = req.headers["x-owner-id"];
  if (!owner) return res.status(400).json({ error: "x-owner-id header required" });
  const guildId = req.query.guildId;
  if (!validWebhookId(guildId)) return res.status(400).json({ error: 'guildId required' });
  try {
    const script = await deleteOwnedScript(owner, req.params.id, guildId);
    return res.json({ success: true, name: script.name });
  } catch (e) {
    if (e.code === 'NOT_FOUND') return res.status(404).json({ error: 'Script not found' });
    if (e.code === 'FORBIDDEN') return res.status(403).json({ error: 'You do not own this script' });
    return res.status(503).json({ error: 'Could not delete script' });
  }
});

// ==================== PANEL LIMIT CHECK ====================
// Shared by the committed preflight read and the row-locked panel mutation.
// In particular, a stale Ultra cache cannot bypass an expired plan, and a
// warm Free cache cannot reject a freshly upgraded owner. Trials keep Free
// counters. Count a script once even if an obsolete panel is in another guild.
function guildPanelQuota(config, plans, ownerId, guildId, scriptId) {
  if (!plans || typeof plans !== 'object' || Array.isArray(plans)) throw Error('Plan store unavailable');
  let plan = projectPlanFromStore(plans, ownerId);
  if (plan === 'trial') plan = 'trial';
  const max = PANEL_LIMIT[plan === 'trial' ? 'free' : plan], ids = new Set();
  for (const guild of Object.values(config)) {
    for (const [id, panel] of Object.entries(guild?.panels || {})) if (String(panel?.ownerId) === ownerId) ids.add(id);
    if (guild?.panelScriptId && String(guild.panelOwnerId) === ownerId) ids.add(String(guild.panelScriptId));
  }
  const count = ids.size;
  const replacing = !!(guildId && scriptId && GUILD_SCOPE.panelFor(config, guildId, { id: scriptId, ownerId }));
  const alreadyCounted = !!scriptId && ids.has(scriptId);
  return { count, max: Number.isFinite(max) ? max : 'unlimited', premium: plan !== 'free', ultra: PLAN.rank(plan) >= 3, plan, replacing, alreadyCounted,
    remaining: Number.isFinite(max) ? Math.max(0, max - count) : 'unlimited', canCreate: alreadyCounted || count < max };
}
app.get('/api/panels/count', requireInternalSecret, async (req, res) => {
  const { ownerId, guildId, scriptId } = req.query;
  if (!validWebhookId(ownerId) || (guildId !== undefined && !validWebhookId(guildId)) ||
      (scriptId !== undefined && !validWebhookId(scriptId))) return res.status(400).json({ error: 'Valid owner, guild and script IDs required' });
  res.set('Cache-Control', 'no-store');
  try {
    await dbWriteQueue;
    if (!databaseReady) throw Error('Panel storage unavailable');
    const row = (await pool.query(`SELECT
      (SELECT value FROM app_store WHERE key='botconfig') AS botconfig,
      (SELECT value FROM app_store WHERE key='premium') AS premium`)).rows[0];
    const config = unsealStoreValue('botconfig', row?.botconfig);
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw Error('Panel storage unavailable');
    return res.json(guildPanelQuota(config, row.premium, ownerId, guildId, scriptId));
  } catch { return res.status(503).json({ error: 'Panel quota temporarily unavailable' }); }
});

// ==================== PREMIUM API ====================

app.get("/api/premium/status", requireInternalSecret, (req, res) => {
  const userId = req.query.userId;
  if (!userId) return res.status(400).json({ error: "userId required" });
  const premium = isPremium(userId);
  const ultra = isUltra(userId);
  const entry = getPlanEntry(userId);
  res.json({
    premium,
    ultra,
    plan: getUserPlan(userId) || "free",
    expiry: entry?.expiry || null,
    since: entry?.since || null,
  });
});

const MAX_PREMIUM_BATCH = 250;

// Apply a batch against committed state, not the bot's periodically refreshed
// whole-store snapshot. The row lock prevents concurrent grants from replacing
// unrelated users; success is returned only after PostgreSQL commits.
async function updatePremiumEntries({ userIds, plan, expiry, remove, skipExisting, grantedBy }) {
  if (!databaseReady) throw new Error("Premium database unavailable");
  const operation = dbWriteQueue.then(async () => {
    if (!databaseReady) throw new Error("Premium database unavailable");
    const previousCache = memoryStore.premium;
    const snapshot = JSON.stringify(previousCache || {});
    const previousEntries = new Map(userIds.map(id => [id, JSON.stringify(previousCache?.[id])]));
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT value FROM app_store WHERE key = 'premium' FOR UPDATE");
      const premium = result.rows[0]?.value;
      if (!premium || typeof premium !== "object" || Array.isArray(premium)) throw new Error("Premium store unavailable");
      const now = new Date();
      const timestamp = now.toISOString();
      const grantedUserIds = [], skippedUserIds = [], removedUserIds = [], newUserIds = [];
      const entries = Object.create(null);
      for (const id of userIds) {
        const existing = Object.prototype.hasOwnProperty.call(premium, id) ? premium[id] : null;
        if (remove) {
          if (existing) { delete premium[id]; removedUserIds.push(id); }
          continue;
        }
        const old = existing && typeof existing === "object" && !Array.isArray(existing) ? existing : null;
        const oldExpiry = old?.expiry ? Date.parse(old.expiry) : null;
        // Preserve existing active plans, including Ultra and lifetime, when a
        // role is selected. Explicit single-user grants can still replace one.
        const active = old && (!old.expiry || !Number.isFinite(oldExpiry) || oldExpiry > now.getTime());
        if (skipExisting && active) {
          skippedUserIds.push(id);
        } else {
          if (!existing) newUserIds.push(id);
          premium[id] = {
            ...old,
            plan,
            expiry,
            since: old?.since || timestamp,
            updatedAt: timestamp,
            ...(grantedBy ? { grantedBy } : {}),
          };
          grantedUserIds.push(id);
        }
        entries[id] = premium[id];
      }
      if (grantedUserIds.length || removedUserIds.length) {
        await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'premium'", [JSON.stringify(premium)]);
      }
      await client.query("COMMIT");
      committed = true;

      // Do not clobber a newer local edit that was queued while the transaction
      // waited for PostgreSQL. Merge untouched IDs into that newer cache.
      if (memoryStore.premium === previousCache && JSON.stringify(previousCache || {}) === snapshot) {
        memoryStore.premium = premium;
      } else if (memoryStore.premium && typeof memoryStore.premium === "object" && !Array.isArray(memoryStore.premium)) {
        for (const id of userIds) {
          if (JSON.stringify(memoryStore.premium[id]) !== previousEntries.get(id)) continue;
          if (Object.prototype.hasOwnProperty.call(premium, id)) memoryStore.premium[id] = premium[id];
          else delete memoryStore.premium[id];
        }
      }
      return { grantedUserIds, skippedUserIds, removedUserIds, newUserIds, entries };
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("Premium persistence failed:", err.message));
  return operation;
}

app.post("/api/premium/set", requireInternalSecret, async (req, res) => {
  const { userId, userIds, expiry, remove, skipExisting, grantedBy } = req.body || {};
  if (userIds !== undefined && (!Array.isArray(userIds) || userId !== undefined)) {
    return res.status(400).json({ error: "Choose userId or userIds" });
  }
  const input = userIds !== undefined ? userIds : (userId ? [userId] : []);
  const ids = input.map(id => String(id ?? "").trim());
  if (!ids.length || ids.length > MAX_PREMIUM_BATCH || new Set(ids).size !== ids.length ||
      ids.some(id => !/^[A-Za-z0-9_-]{1,64}$/.test(id) || ["__proto__", "constructor", "prototype"].includes(id)) ||
      (remove && ids.length !== 1) || (skipExisting !== undefined && typeof skipExisting !== "boolean")) {
    return res.status(400).json({ error: "Invalid premium user list" });
  }
  if (expiry && (typeof expiry !== "string" || !Number.isFinite(Date.parse(expiry)))) {
    return res.status(400).json({ error: "Invalid premium expiry" });
  }
  const plan = PLAN.normalizePlan(req.body.plan || "premium");
  if (!["trial", "premium", "ultra", "super_premium"].includes(plan)) return res.status(400).json({error: "Invalid plan"});
  try {
    const result = await updatePremiumEntries({ userIds: ids, plan, expiry: expiry || null,
      remove: !!remove, skipExisting: !!skipExisting, grantedBy: grantedBy ? String(grantedBy).slice(0, 64) : null });
    if (remove) return res.json({ success: true, removed: result.removedUserIds.length > 0, ...result });
    return res.json({ success: true, premium: true, ultra: PLAN.rank(plan) >= 3, plan, expiry: expiry || null, ...result });
  } catch (err) {
    console.error("Premium update failed:", err.message);
    return res.status(503).json({ error: "Premium storage unavailable" });
  }
});

app.get("/api/premium/info", (req, res) => {
  res.json({
    priceIDR: PREMIUM_PRICE_IDR,
    priceUSD: PREMIUM_PRICE_USD,
    ultraPriceIDR: ULTRA_PRICE_IDR,
    ultraPriceUSD: ULTRA_PRICE_USD,
    discord: DISCORD_INVITE,
    limits: {
      free: { scripts: SCRIPT_LIMIT.free, panels: PANEL_LIMIT.free, obf: OBF_LIMIT.free, engine: "kingmor" },
      premium: { scripts: SCRIPT_LIMIT.premium, panels: PANEL_LIMIT.premium, obf: OBF_LIMIT.premium, engine: "kingmor" },
      ultra: { scripts: 20, panels: 30, obf: 30, engine: "kingmor" },
      super_premium: { scripts: "unlimited", panels: "unlimited", obf: "unlimited", engine: "kingmor" },
    },
  });
});

app.post("/api/premiumkey/create", requireInternalSecret, (req, res) => {
  const { durationMs, amount, createdBy } = req.body;
  const plan = PLAN.normalizePlan(req.body.plan || "premium");
  if (plan === "trial") {
    // Trial keys are always short and one-per-account: never lifetime,
    // never longer than 7 days, and only a single key per request.
    if (Number(amount || 1) !== 1) {
      return res.status(400).json({ error: "Trial keys must be created one at a time." });
    }
    if (durationMs !== null && durationMs !== undefined && durationMs > PLAN.TRIAL_MAX_MS) {
      return res.status(400).json({ error: "Trial duration cannot exceed 7 days." });
    }
  }
  const isLifetime = durationMs === null || durationMs === undefined;
  if (!isLifetime && (typeof durationMs !== "number" || durationMs < 60 * 1000)) {
    return res.status(400).json({ error: "durationMs must be null (lifetime) or a number >= 60000" });
  }
  const n = Math.min(Math.max(parseInt(amount, 10) || 1, 1), plan === "trial" ? 1 : 50);
  const all = readPremiumKeys();
  const created = [];
  for (let i = 0; i < n; i++) {
    let key;
    do { key = generatePremiumKey(); } while (all.some((k) => k.key === key));
    all.push({
      key,
      plan,
      durationMs: isLifetime ? null : durationMs,
      createdBy: createdBy ? String(createdBy) : null,
      createdAt: new Date().toISOString(),
      redeemedBy: null,
      redeemedAt: null,
    });
    created.push(key);
  }
  writePremiumKeys(all);
  res.json({
    success: true,
    keys: created,
    plan,
    lifetime: isLifetime,
    durationMs: isLifetime ? null : durationMs,
  });
});

const redeemAttempts = new Map();
const MAX_REDEEM_ATTEMPT_USERS = 10_000;
const redeemPruneTimer = setInterval(() => pruneExpiredBuckets(redeemAttempts), 60_000);
redeemPruneTimer.unref?.();
/**
 * Applies a premium key to an account: extends the current expiry, upgrades to
 * ultra when either side is ultra, and returns the resulting plan. Shared by
 * the redeem page and by owner-verified key claims.
 */
function activatePremiumKey(entry, { userId, username, now = Date.now() }) {
  const p = readPremium();
  const existing = p[userId];
  let newExpiry;
  if (entry.durationMs === null) {
    newExpiry = null;
  } else if (existing && !existing.expiry) {
    newExpiry = null;
  } else {
    const current = existing && existing.expiry ? new Date(existing.expiry).getTime() : 0;
    const base = current > now ? current : now;
    newExpiry = new Date(base + entry.durationMs).toISOString();
  }
  const plan = PLAN.normalizePlan(entry.plan || "premium");
  if (plan === "trial") {
    newExpiry = new Date(now + PLAN.TRIAL_MAX_MS).toISOString();
    p[userId] = { ...existing, plan: "trial", trialUsed: true, expiry: newExpiry, updatedAt: new Date(now).toISOString(), via: "key" };
    writePremium(p);
    return { plan: "trial", expiry: newExpiry };
  }
  const newExpiryLocal = newExpiry;
  const prevPlan = existing && (!existing.expiry || new Date(existing.expiry) > new Date())
    ? String(existing.plan || "premium").toLowerCase()
    : null;
  const finalPlan = PLAN.resolvePlan(prevPlan || (existing?.plan || "free"), plan);
  p[userId] = {
    plan: finalPlan,
    expiry: newExpiryLocal,
    since: existing?.since || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    via: "key",
  };
  writePremium(p);
  return { plan: finalPlan, expiry: newExpiryLocal };
}

// What one viewer may see about a share. The raw key is only echoed back to
// the owner, so a receiver can activate a key without ever holding the string.
function shareView(share, viewerId) {
  const me = String(viewerId == null ? "" : viewerId);
  const isOwner = share.ownerId === me;
  const attempts = Array.isArray(share.attempts) ? share.attempts : [];
  return {
    id: share.id,
    status: share.status,
    note: share.note || "",
    key: isOwner ? share.key : maskPremiumKey(share.key),
    ownerId: share.ownerId,
    ownerName: share.ownerName,
    targetId: share.targetId,
    targetName: share.targetName,
    createdAt: share.createdAt,
    updatedAt: share.updatedAt,
    attempts: attempts.length,
    lastAttemptAt: share.lastAttemptAt || null,
  };
}

const REDEEM_RESERVED = "This key is reserved for another account. The owner has been notified.";
const REDEEM_PENDING = "This key is waiting for the owner to verify you. Check the Profile tab.";

app.post("/api/premium/redeem", requireAuth, (req, res) => {
  const user = req.session.user;
  const userId = String(user.id);
  const now = Date.now();

  let rec = redeemAttempts.get(userId);
  if (!rec && redeemAttempts.size >= MAX_REDEEM_ATTEMPT_USERS) {
    pruneExpiredBuckets(redeemAttempts, now);
    if (redeemAttempts.size >= MAX_REDEEM_ATTEMPT_USERS) {
      return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
    }
  }
  if (!rec || now >= rec.reset) rec = { count: 0, reset: now + 10 * 60 * 1000 };
  if (rec.count >= 10) {
    redeemAttempts.set(userId, rec);
    return res.status(429).json({ error: "Too many attempts. Try again in a few minutes." });
  }

  const raw = typeof req.body.key === "string" ? req.body.key.trim().toUpperCase() : "";
  const fail = (status, error) => {
    rec.count++;
    redeemAttempts.set(userId, rec);
    return res.status(status).json({ error });
  };

  if (!/^KINGMOR-[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$/.test(raw)) {
    return fail(400, "Invalid key format. Premium keys look like KINGMOR-XXXXXX-XXXXXX-XXXXXX.");
  }

  const keys = readPremiumKeys();
  const entry = keys.find((k) => k.key === raw);
  if (!entry) return fail(404, "Key not found.");
  if (entry.redeemedBy) return fail(409, "This key has already been redeemed.");

  // A key reserved through the Profile tab can only be activated by the
  // account it was reserved for, and only after the owner verified the claim.
  const shareList = readShares();
  const guard = SHARES.canRedeem(shareList, { key: raw, userId });
  if (!guard.allow) {
    if (guard.share) {
      const stamped = SHARES.withAttempt(guard.share, { userId, at: now });
      saveShares(SHARES.replaceShare(shareList, stamped));
      const sinceLast = now - (Date.parse(guard.share.lastAttemptAt || "") || 0);
      if (!Number.isFinite(sinceLast) || sinceLast > 60 * 1000) {
        for (const note of SHARES.notificationsFor("blocked", stamped)) pushNotification(note);
      }
      console.warn(`Blocked redeem attempt on reserved key ${raw.slice(-6)} by ${userId} (${guard.code})`);
    }
    return fail(403, guard.code === "RESERVED" ? REDEEM_RESERVED : REDEEM_PENDING);
  }

  const { plan: finalPlan, expiry: newExpiry } = activatePremiumKey(entry, { userId, username: user.username, now });

  entry.redeemedBy = userId;
  entry.redeemedByUsername = user.username;
  entry.redeemedAt = new Date().toISOString();
  writePremiumKeys(keys);

  if (guard.share) {
    const latest = readShares();
    const done = SHARES.transition(SHARES.findShare(latest, guard.share.id), "redeem", { userId, now });
    if (done.ok) {
      saveShares(SHARES.replaceShare(latest, done.share));
      for (const note of SHARES.notificationsFor("redeem", done.share)) pushNotification(note);
    }
  }

  console.log(`${finalPlan} key redeemed by ${userId} (${user.username}) → expiry: ${newExpiry || "lifetime"}`);
  res.json({
    success: true,
    plan: finalPlan,
    ultra: PLAN.rank(finalPlan) >= 3,
    expiry: newExpiry,
    lifetime: newExpiry === null,
  });
});

// ==================== PREMIUM KEY SHARING ====================
//
// Keys are handed out with an owner check instead of a plain string: the
// receiver asks, the owner verifies, only then does the key activate. Every
// attempt by the wrong account is blocked and reported to the owner.

const shareCreateAttempts = new Map();
const MAX_SHARE_CREATE_PER_HOUR = 15;
function shareCreateAllowed(userId, now = Date.now()) {
  const rec = shareCreateAttempts.get(userId);
  if (!rec || now >= rec.reset) return { ok: true, rec: { count: 0, reset: now + 60 * 60 * 1000 } };
  if (rec.count >= MAX_SHARE_CREATE_PER_HOUR) return { ok: false, rec };
  return { ok: true, rec };
}
/** Accepts a raw id or a Discord mention and returns the id. */
function discordIdFrom(input) {
  const text = String(input == null ? "" : input).replace(/[<@!>]/g, "").trim();
  return SHARES.isValidUserId(text) ? text : "";
}

app.post("/api/keys/share", requireAuth, async (req, res) => {
  const user = req.session.user;
  const me = String(user.id);
  const now = Date.now();
  const gate = shareCreateAllowed(me, now);
  if (!gate.ok) return res.status(429).json({ error: "Too many shares in the last hour. Try again later." });
  const rate = gate.rec;

  const key = SHARES.normalizeKey(req.body && req.body.key);
  const targetId = discordIdFrom(req.body && req.body.target);
  const targetName = String((req.body && req.body.targetName) || "").replace(/[\u0000-\u001f]/g, "").slice(0, 40);
  if (!SHARES.isValidKey(key)) return res.status(400).json({ error: "That is not a valid premium key." });
  if (!targetId) return res.status(400).json({ error: "Enter the Discord ID of the person receiving the key." });
  if (targetId === me) return res.status(400).json({ error: "You cannot reserve a key for yourself." });

  const keys = readPremiumKeys();
  const entry = keys.find((k) => k.key === key);
  if (!entry) return res.status(404).json({ error: "Key not found." });
  if (entry.redeemedBy) return res.status(409).json({ error: "That key has already been activated." });
  const isAdminUser = isAdminId(me);
  if (entry.createdBy && String(entry.createdBy) !== me && !isAdminUser) {
    return res.status(403).json({ error: "You can only share keys you created." });
  }

  const shares = readShares();
  if (SHARES.blockingShare(shares, key)) {
    return res.status(409).json({ error: "That key is already reserved for someone. Cancel the old share first." });
  }
  const created = SHARES.createShare({
    key, ownerId: me, ownerName: user.username, targetId,
    targetName: targetName || "Discord user", note: req.body && req.body.note, now,
  });
  if (!created.ok) return res.status(400).json({ error: created.error });

  rate.count++;
  shareCreateAttempts.set(me, rate);
  await saveShares(shares.concat([created.share]));
  for (const note of SHARES.notificationsFor("offer", created.share)) await pushNotification(note);
  res.set("Cache-Control", "no-store");
  return res.json({ success: true, share: shareView(created.share, me) });
});

const SHARE_ACTIONS = new Set(["claim", "approve", "decline", "cancel", "redeem"]);

app.post("/api/keys/share/:id/:action", requireAuth, async (req, res) => {
  const user = req.session.user;
  const me = String(user.id);
  const action = String(req.params.action || "");
  if (!SHARE_ACTIONS.has(action)) return res.status(400).json({ error: "Unknown action." });

  const shares = readShares();
  const share = SHARES.findShare(shares, req.params.id);
  if (!share) return res.status(404).json({ error: "Share not found." });

  // Only the admin override may act on someone else's share, and only to
  // withdraw it (a support tool), never to approve a claim.
  const isAdminUser = isAdminId(me);
  const actor = isAdminUser && action === "cancel" ? share.ownerId : me;

  const result = SHARES.transition(share, action, { userId: actor, now: Date.now() });
  if (!result.ok) {
    const status = result.code === "NOT_ALLOWED" ? 403 : result.code === "NOT_FOUND" ? 404 : 409;
    return res.status(status).json({ error: result.error, status: result.status });
  }

  let next = result.share;
  let plan = null;
  if (action === "redeem") {
    const keys = readPremiumKeys();
    const entry = keys.find((k) => k.key === next.key);
    if (!entry) return res.status(410).json({ error: "That key no longer exists." });
    if (entry.redeemedBy) return res.status(409).json({ error: "That key has already been activated." });
    const granted = activatePremiumKey(entry, { userId: me, username: user.username });
    plan = granted.plan;
    entry.redeemedBy = me;
    entry.redeemedByUsername = user.username;
    entry.redeemedAt = new Date().toISOString();
    await writePremiumKeys(keys);
  }

  await saveShares(SHARES.replaceShare(shares, next));
  for (const note of SHARES.notificationsFor(action, next, { actorName: user.username })) await pushNotification(note);
  res.set("Cache-Control", "no-store");
  return res.json({ success: true, status: next.status, plan });
});

app.post("/api/notifications/read", requireAuth, async (req, res) => {
  const only = req.body && typeof req.body.id === "string" ? req.body.id : null;
  await markNotificationsRead(String(req.session.user.id), only);
  res.set("Cache-Control", "no-store");
  res.json({ success: true, unread: unreadNotificationCount(String(req.session.user.id)) });
});

app.get("/api/notifications", requireAuth, (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ notifications: notificationsFor(String(req.session.user.id)) });
});

// ==================== HWID COOLDOWN API ====================

app.get("/api/cooldown/:scriptId", requireInternalSecret, (req, res) => {
  const cooldowns = readCooldowns();
  const entry = cooldowns[req.params.scriptId] || {};
  res.json({
    cooldownMs: entry.cooldownMs || 24 * 60 * 60 * 1000,
    default: !entry.cooldownMs,
  });
});

function changeGuildCooldown({ scriptId, userId, guildId, cooldownMs, clear = false }) {
  const operation = dbWriteQueue.then(async () => {
    const previous = memoryStore.hwid_cooldowns, snapshot = JSON.stringify(previous);
    const client = await getDatabaseClient(); let committed = false;
    try {
      await client.query('BEGIN');
      const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR SHARE")).rows[0]?.value;
      const row = await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR SHARE");
      const config = unsealStoreValue('botconfig', row.rows[0]?.value);
      const premium = (await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE")).rows[0]?.value;
      if (!Array.isArray(scripts) || !config || typeof config !== 'object' || !premium || typeof premium !== 'object') throw Error('Settings unavailable');
      const script = scripts.find(s => String(s.id) === scriptId);
      if (!GUILD_SCOPE.canManage({ script, guildId, actorId: userId, config, ownerOnly: true })) throw Object.assign(Error('Only the script owner in its server can change its cooldown'), { status: 403 });
      if (projectPlanFromStore(premium, userId) === 'free') throw Object.assign(Error('Premium required'), { status: 403 });
      const cooldowns = (await client.query("SELECT value FROM app_store WHERE key='hwid_cooldowns' FOR UPDATE")).rows[0]?.value;
      if (!cooldowns || typeof cooldowns !== 'object' || Array.isArray(cooldowns)) throw Error('Settings unavailable');
      if (clear) delete cooldowns[scriptId];
      else cooldowns[scriptId] = { cooldownMs, setBy: userId, updatedAt: new Date().toISOString() };
      await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='hwid_cooldowns'", [JSON.stringify(cooldowns)]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.hwid_cooldowns === previous && JSON.stringify(previous) === snapshot) memoryStore.hwid_cooldowns = cooldowns;
      return { success: true, ...(clear ? { cleared: true } : { cooldownMs }) };
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  return operation;
}
function cooldownUpdate(clear) {
  return async (req, res) => {
    const { scriptId, userId, guildId, cooldownMs } = req.body || {};
    if (!validWebhookId(scriptId) || !validWebhookId(userId) || !validWebhookId(guildId) ||
        (!clear && (!Number.isSafeInteger(cooldownMs) || cooldownMs < 60000 || cooldownMs > 36500 * 86400000))) {
      return res.status(400).json({ error: 'Valid script, owner, guild and cooldown (at least 60000ms) required' });
    }
    try { return res.json(await changeGuildCooldown({ scriptId, userId, guildId, cooldownMs, clear })); }
    catch (error) { return res.status(error.status || 503).json({ error: error.status ? error.message : 'Cooldown storage temporarily unavailable' }); }
  };
}
app.post('/api/cooldown/set', requireInternalSecret, cooldownUpdate(false));
app.post('/api/cooldown/clear', requireInternalSecret, cooldownUpdate(true));

app.post('/api/hwid/reset-self', requireInternalSecret, async (req, res) => {
  const { userId, scriptId, guildId } = req.body || {};
  if (![userId, scriptId, guildId].every(validWebhookId)) return res.status(400).json({ success: false, reason: 'Valid user, script and server IDs required' });
  try { return res.json(await resetBoundHwids(userId, scriptId, true, guildId)); }
  catch (error) {
    return res.status(error.code === 'SCOPE' ? 403 : 503).json({ success: false,
      reason: error.code === 'SCOPE' ? 'This panel is not available in this server' : 'HWID reset temporarily unavailable' });
  }
});

// ==================== RUNTIME REVOCATION LEASE ====================
function runtimeLeaseRefusal(state, session, scriptId) {
  if (state.settings.maintenance) return KICK.MAINTENANCE;
  if (!state.script) return KICK.SCRIPT_DELETED;
  if (!state.script.enabled) return KICK.SCRIPT_DISABLED;
  if (!state.sourceVersion) return KICK.SOURCE_MISSING;
  if (!session || session.scriptId !== scriptId || !['free', 'paid', 'runtime'].includes(session.kind)) return KICK.SESSION_EXPIRED;
  if (session.sourceVersion !== state.sourceVersion) return KICK.BUILD_REVOKED;
  if (String(session.accessRevision || '') !== ACCESS.revision(state.botconfig, scriptId)) return KICK.ACCESS_CHANGED;
  const free = freeModeFor(state.botconfig, scriptId);
  const mode = session.kind === 'runtime' ? session.mode : session.kind;
  if (mode !== (free ? 'free' : 'paid')) return KICK.AUTH_REQUIRED;
  if (!free) {
    if (mode !== 'paid' || !session.keyRef || !session.hwidRef) return KICK.AUTH_REQUIRED;
    const key = findKeyByReference(state.keys, API_SECRET, scriptId, session.keyRef);
    if (!key) return KICK.KEY_REVOKED;
    if (keyIsExpired(key)) return KICK.KEY_EXPIRED;
    const banned = blacklistReason(state.blacklist, scriptId, key.userId);
    if (banned) return banned;
    if (hwidEpoch(key) !== session.resetEpoch || !boundHwids(key).some(h => hwidReference(API_SECRET, scriptId, h) === session.hwidRef)) return KICK.HWID_MISMATCH;
  }
  return null;
}

async function handleRuntimeLease(req, res) {
  res.set({ 'Cache-Control': 'no-store, no-cache, must-revalidate, private', 'Pragma': 'no-cache',
    'Expires': '0', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' });
  const params = req.method === 'POST' ? req.body : req.query;
  const scriptId = typeof params?.scriptId === 'string' ? params.scriptId : '';
  const token = typeof params?.dtok === 'string' ? params.dtok : '';
  const nonce = typeof params?.nonce === 'string' ? params.nonce : '';
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(scriptId) || !/^[A-Za-z0-9_.:-]{1,160}$/.test(nonce) || token.length > 6000) {
    return res.json({ valid: false, nonce, reason: KICK.BAD_REQUEST });
  }
  const ip = String(req.ip || req.socket?.remoteAddress || 'ip');
  if (!rateLimit('runtime:' + ip + ':' + scriptId, 240, 60_000)) {
    return res.json({ valid: false, nonce, retryable: true, reason: KICK.RATE_LIMITED });
  }
  try {
    const state = await readDeliveryState(scriptId);
    const session = KMX.readSession(API_SECRET, token);
    const reason = runtimeLeaseRefusal(state, session, scriptId);
    if (reason) return res.json({ valid: false, nonce, reason });
    const mode = freeModeFor(state.botconfig, scriptId) ? 'free' : 'paid';
    const leaseToken = KMX.newSession(API_SECRET, {
      kind: 'runtime', mode, scriptId, sourceVersion: state.sourceVersion, accessRevision: ACCESS.revision(state.botconfig, scriptId),
      keyRef: mode === 'paid' ? session.keyRef : '', hwidRef: mode === 'paid' ? session.hwidRef : '',
      resetEpoch: mode === 'paid' ? session.resetEpoch : '',
    }, 90_000);
    // The initial paid/free delivery grant marks a loader start. Rotating
    // runtime-only tickets never produce another execution log.
    if (session.kind !== 'runtime') triggerExecutionWebhook({ state, session, scriptId, token, nonce, params, mode });
    return res.json({ valid: true, nonce, leaseToken, expiresIn: 60, refreshAfter: 15 });
  } catch (error) {
    console.error('[runtime/lease] committed authorization unavailable:', error.message);
    return res.json({ valid: false, nonce, retryable: true, reason: 'Authorization temporarily unavailable' });
  }
}
app.get('/api/runtime/lease', handleRuntimeLease);
app.post('/api/runtime/lease', handleRuntimeLease);

// ==================== HWID ENDPOINTS ====================

async function handleHwidCheck(req, res) {
  res.set({ "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" });
  const params = req.method === "POST" && req.body && typeof req.body === "object" ? req.body : req.query;
  const scriptId = typeof params.scriptId === "string" ? params.scriptId : "";
  const key = typeof params.key === "string" ? params.key : ""; // legacy loaders only
  const proof = typeof params.proof === "string" ? params.proof : "";
  const hwid = typeof params.hwid === "string" ? params.hwid : "";
  const rawChallenge = typeof params.challenge === "string" ? params.challenge : "";
  const ip = String(req.ip || req.socket.remoteAddress || "ip");
  if (!rateLimit("hwid:" + ip, 60, 60_000)) return res.json({ valid: false, reason: KICK.RATE_LIMITED });
  if (!scriptId || scriptId.length > 128 || !hwid || hwid.length > 512 || key.length > 256 ||
      (proof && (!/^[0-9a-f]{64}$/.test(proof) || !rawChallenge))) {
    return res.json({ valid: false, reason: "Missing or invalid params" });
  }

  try {
    let state = await readDeliveryState(scriptId, { includeKeys: false });
    // The loader reads this body via HttpGet-style transports that throw on
    // non-2xx; a 503 here would hide the reason behind a generic network warn.
    if (state.settings.maintenance) return res.json({valid:false, reason:KICK.MAINTENANCE});
    if (!state.script) return res.json({ valid: false, reason: KICK.SCRIPT_DELETED });
    if (!state.script.enabled) return res.json({ valid: false, reason: KICK.SCRIPT_DISABLED });
    let challenge = null;
    if (rawChallenge) {
      challenge = KMX.readSession(API_SECRET, rawChallenge);
      if (!challenge || challenge.kind !== "challenge" || challenge.scriptId !== scriptId ||
          !challenge.payloadHash || !challenge.plainHash || !state.script?.enabled ||
          !state.sourceVersion || challenge.sourceVersion !== state.sourceVersion ||
          challenge.accessRevision !== ACCESS.revision(state.botconfig, scriptId)) {
        return res.json({ valid: false, reason: KICK.DELIVERY_EXPIRED });
      }
    }
    let isFreeMode = freeModeFor(state.botconfig, scriptId);
    let checked = null;
    if (!isFreeMode) {
      if (!key && !proof && !challenge?.keyRef) return res.json({ valid: false, reason: KICK.NO_KEY });
      checked = await checkAndBindHwid(scriptId, key, challenge?.keyRef || "", hwid, proof, rawChallenge);
      if (!checked.valid) {
        if (checked.reason === KICK.HWID_MISMATCH) {
          alertAdmin("HWID mismatch / possible key share", [
            ["Script", scriptId], ["User", checked.keyData?.userId || checked.keyData?.username || "?"],
            ["Bound", String(checked.devices) + "/" + checked.maxHwid],
          ]);
        } else {
          console.warn(`[hwid/check] rejected key for scriptId=${scriptId}`);
        }
        recordWorkspaceEvent(state.script.ownerId, scriptId, 'auth.denied', 'loader');
        return res.json({ valid: false, reason: checked.reason });
      }
      const banned = blacklistReason(state.blacklist, scriptId, checked?.keyData?.userId);
      if (banned) {
        recordWorkspaceEvent(state.script.ownerId, scriptId, 'auth.blacklisted', 'loader');
        console.warn(`[hwid/check] blacklisted user for scriptId=${scriptId}`);
        return res.json({ valid: false, reason: banned });
      }
    }

    const response = { valid: true };
    if (checked?.bound) Object.assign(response, { bound: true, devices: checked.devices, maxHwid: checked.maxHwid });
    if (challenge) {
      // Re-read committed state after binding. Grants are short-lived, scoped to
      // this exact source version, and revalidated again for every payload part.
      state = await readDeliveryState(scriptId, { includeKeys: !!checked?.keyData });
      isFreeMode = freeModeFor(state.botconfig, scriptId);
      if (state.settings.maintenance) return res.json({valid:false, reason:KICK.MAINTENANCE});
      if (!state.script?.enabled || state.sourceVersion !== challenge.sourceVersion ||
          challenge.accessRevision !== ACCESS.revision(state.botconfig, scriptId)) {
        return res.json({ valid: false, reason: "Delivery expired — run the loader again" });
      }
      let keyRef = "", hwidRef = "", resetEpoch = "";
      if (!isFreeMode) {
        if (!checked?.keyData) return res.json({ valid: false, reason: "No Key Provided" });
        keyRef = keyReference(API_SECRET, scriptId, checked.keyData.key);
        hwidRef = hwidReference(API_SECRET, scriptId, hwid);
        const current = findKeyByReference(state.keys, API_SECRET, scriptId, keyRef);
        if (!current || keyIsExpired(current) || !boundHwids(current).some(h => hwidReference(API_SECRET, scriptId, h) === hwidRef)) {
          return res.json({ valid: false, reason: "Authorization expired" });
        }
        resetEpoch = hwidEpoch(current);
      }
      response.deliveryToken = KMX.newSession(API_SECRET, { ...challenge, kind: isFreeMode ? "free" : "paid", keyRef, hwidRef, resetEpoch });
      response.parts = challenge.np;
      response.payloadHash = challenge.payloadHash;
      response.plainHash = challenge.plainHash;
    }
    if (isFreeMode) response.freeMode = true;
    recordWorkspaceEvent(state.script.ownerId, scriptId, 'auth.allowed', 'loader');
    // Validation alone is not an observed loader start. Current paid and free
    // loaders both exchange their delivery grant at /api/runtime/lease.
    return res.json(response);
  } catch (e) {
    console.error("[hwid/check] authorization unavailable:", e.message);
    return res.json({ valid: false, reason: "Authorization temporarily unavailable" });
  }
}
app.get("/api/hwid/check", handleHwidCheck);
app.post("/api/hwid/check", handleHwidCheck);

// Legacy route retained only as an actor/guild-scoped alias. An old bot must
// not reset arbitrary scripts (or every script for a user) with a direct ID.
app.post('/api/hwid/reset', requireInternalSecret, async (req, res) => {
  const { userId, scriptId, guildId, actorId } = req.body || {};
  if (![userId, scriptId, guildId, actorId].every(validWebhookId)) return res.status(400).json({ error: 'Valid user, script, server and actor IDs required; update the bot' });
  try {
    const result = await mutateGuildAccess({ action: 'reset', userId, scriptId, guildId, actorId, actorRoles: STAFF.sanitizeRoleIds(req.body.actorRoles) });
    return res.json({ success: true, resetCount: result.resetCount || 0 });
  } catch (error) {
    return res.status(error.code === 'SCOPE' ? 403 : 503).json({ success: false,
      error: error.code === 'SCOPE' ? 'Script is not yours or delegated to you in this server' : 'HWID reset temporarily unavailable' });
  }
});

// ==================== WEBHOOK ENDPOINTS ====================

const executionWebhooks = createExecutionLogger({
  post: (url, payload, options) => axios.post(url, payload, options),
  // Axios errors can contain a credential-bearing URL or request body. Report
  // only the HTTP status, never the raw error, key, HWID, proof or session.
  onError: status => console.error(`[loader-webhook] Delivery failed (${status})`),
});
function triggerExecutionWebhook({ state, session, scriptId, token, nonce, params, mode }) {
  try {
    const webhookUrl = discordWebhookUrl(state.botconfig.webhooks?.[scriptId]);
    if (!webhookUrl || session.kind === 'runtime') return;
    const reported = (name, limit) => typeof params?.[name] === 'string' ? params[name].slice(0, limit) : '';
    // Paid identity and device values come from the same committed, validated
    // key snapshot as the lease, never from client-supplied user/key fields.
    const keyData = mode === 'paid' ? findKeyByReference(state.keys, API_SECRET, scriptId, session.keyRef) : null;
    const hwid = keyData ? boundHwids(keyData).find(value => hwidReference(API_SECRET, scriptId, value) === session.hwidRef) : reported('hwid', 512);
    if (mode === 'paid' && (!keyData || !hwid)) return;
    executionWebhooks.log({
      // A free bootstrap can be cached/shared by many users. Its ticket alone
      // is not a run ID: include the fresh per-start nonce. Identical HTTP
      // transport retries share this ID; new runs get a new ID.
      id: crypto.createHash('sha256').update(token).update('\n').update(nonce).digest('hex'),
      expiresAt: session.expiresAt, webhookUrl, mode, scriptId, scriptName: state.script.name || scriptId,
      key: keyData?.key, hwid, userId: keyData?.userId, username: keyData?.username,
      robloxId: reported('robloxId', 22), robloxName: reported('robloxName', 64),
      displayName: reported('displayName', 64), placeId: reported('placeId', 22), executor: reported('executor', 128),
    });
  } catch { /* Best-effort logging must never change authorization. */ }
}

app.get("/api/webhook/get", requireInternalSecret, (req, res) => {
  const { scriptId } = req.query;
  if (!scriptId) return res.status(400).json({ error: "scriptId required" });
  const botConfig = readBotConfig();
  res.set('Cache-Control', 'no-store');
  res.json({ webhook: botConfig.webhooks?.[scriptId] || null });
});

function validWebhookId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value) &&
    !['__proto__', 'prototype', 'constructor'].includes(value);
}
// Lock and merge only the selected script's destination from committed state.
// Removing an orphaned destination remains available to the internal operator;
// setting one additionally checks the user/owner asserted by the trusted bot.
function changeExecutionWebhook({ scriptId, userId, guildId, url, remove = false }) {
  const operation = dbWriteQueue.then(async () => {
    if (!databaseReady) throw new Error('Webhook storage unavailable');
    const previous = memoryStore.botconfig, snapshot = JSON.stringify(previous);
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      let script;
      if (!remove) {
        const scripts = (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR SHARE")).rows[0]?.value;
        if (!Array.isArray(scripts)) throw new Error('Script store unavailable');
        script = scripts.find(item => String(item?.id) === scriptId);
        const revoked = await client.query('SELECT script_id FROM delivery_revoked_scripts WHERE script_id=$1', [scriptId]);
        if (!script || revoked.rows.length) { const error = new Error('Script not found'); error.code = 'NOT_FOUND'; throw error; }
        if (String(script.ownerId) !== userId) { const error = new Error('Forbidden'); error.code = 'FORBIDDEN'; throw error; }
      }
      const row = await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR UPDATE");
      const config = unsealStoreValue('botconfig', row.rows[0]?.value);
      if (!config || typeof config !== 'object' || Array.isArray(config) ||
          (config.webhooks != null && (typeof config.webhooks !== 'object' || Array.isArray(config.webhooks)))) throw new Error('Config unavailable');
      if (!remove && !GUILD_SCOPE.isInGuild(script, guildId, config)) throw Object.assign(Error('Forbidden'), { code: 'FORBIDDEN' });
      const next = { ...config, webhooks: { ...config.webhooks } };
      if (remove) delete next.webhooks[scriptId];
      else next.webhooks[scriptId] = url;
      await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='botconfig'",
        [JSON.stringify(sealStoreValue('botconfig', next))]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.botconfig === previous && JSON.stringify(previous) === snapshot) memoryStore.botconfig = next;
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  return operation;
}
app.post("/api/webhook/set", requireInternalSecret, async (req, res) => {
  const { scriptId, userId, guildId } = req.body || {};
  const url = discordWebhookUrl(req.body?.url);
  res.set('Cache-Control', 'no-store');
  if (!validWebhookId(scriptId) || !validWebhookId(userId) || !validWebhookId(guildId) || !url) return res.status(400).json({ error: 'Invalid script, owner or Discord webhook URL' });
  try {
    await changeExecutionWebhook({ scriptId, userId, guildId, url });
    return res.json({ success: true });
  } catch (error) {
    if (error.code === 'NOT_FOUND') return res.status(404).json({ error: 'Script not found' });
    if (error.code === 'FORBIDDEN') return res.status(403).json({ error: 'Only the script owner can set its execution webhook' });
    return res.status(503).json({ error: 'Webhook storage unavailable' });
  }
});

app.delete("/api/webhook/delete", requireInternalSecret, async (req, res) => {
  const { scriptId } = req.body || {};
  res.set('Cache-Control', 'no-store');
  if (!validWebhookId(scriptId)) return res.status(400).json({ error: 'Invalid script ID' });
  try {
    await changeExecutionWebhook({ scriptId, remove: true });
    return res.json({ success: true });
  } catch { return res.status(503).json({ error: 'Webhook storage unavailable' }); }
});


// ==================== MY KEYS (buyer dashboard) ====================
app.get("/my-keys", requireAuth, (req, res) => {
  const userId = String(req.session.user.id);
  const keys = readKeys().filter((k) => String(k.userId) === userId);
  const db = readDB();
  const nameOf = (sid) => {
    const s = db.find((x) => x.id === sid);
    return s ? s.name : sid;
  };
  const rows = keys.map((k) => {
    const expired = k.expiry && new Date(k.expiry) < new Date();
    const devices = Array.isArray(k.hwids) ? k.hwids.length : (k.hwid ? 1 : 0);
    const maxH = Math.max(1, Number(k.maxHwid) || 1);
    return `<tr>
      <td data-label="Script"><b>${escapeHtml(nameOf(k.scriptId))}</b><div style="font-size:11px;color:var(--mute);font-family:var(--mono)">${escapeHtml(k.scriptId)}</div></td>
      <td data-label="Key" style="font-family:var(--mono);font-size:12px"><code id="key-${keyReference(API_SECRET, k.scriptId, k.key)}">••••••••••••</code> <button class="btn btn-ghost btn-sm" type="button" onclick="togglePrivateKey('${keyReference(API_SECRET, k.scriptId, k.key)}',this)">Reveal</button></td>
      <td data-label="Status"><span class="key-state ${expired ? "expired" : ""}">${expired ? "Expired" : "Active"}</span></td>
      <td data-label="Device">${devices ? devices + "/" + maxH + " devices" : "Not bound"}</td>
      <td data-label="Expiry">${k.expiry ? escapeHtml(fmtDate(k.expiry)) : "Lifetime"}</td>
    </tr>`;
  }).join("");

  const body = `
<main class="wrap" style="padding:40px 0 60px">
  <div class="page-head">
    <span class="page-kicker">YOUR WORKSPACE / ACCESS</span>
    <h1>My keys.</h1>
    <p>Keys bound to your Discord account stay hidden until you reveal them. Use the panel's <b>Reset HWID</b> button if you change device.</p>
  </div>
  <section class="form key-table-wrap" aria-label="Your keys">
    ${keys.length ? `<table class="key-table">
      <thead><tr>
        <th>Script</th><th>Key</th><th>Status</th><th>Device</th><th>Expiry</th>
      </tr></thead>
      <tbody>${rows}</tbody>
    </table>` : `<div class="empty">No keys yet. Get one from a seller panel (Get Script / whitelist).</div>`}
  </section>
</main>`;
  const script = `
async function togglePrivateKey(ref,button){
  var target=$('key-'+ref); if(!target)return;
  if(button.dataset.shown==='1'){target.textContent='••••••••••••';button.dataset.shown='0';button.textContent='Reveal';return;}
  button.disabled=true;
  try{
    var r=await fetch('/api/me/keys/'+encodeURIComponent(ref)+'/reveal',{cache:'no-store'});
    var d=await r.json();
    if(!r.ok||typeof d.key!=='string'){toast(d.error||'Key unavailable','err');return;}
    target.textContent=d.key;button.dataset.shown='1';button.textContent='Hide';
  }catch(e){toast('Key unavailable','err');}finally{button.disabled=false;}
}`;
  res.send(page({ req, title: "Kingmor — My Keys", active: "mykeys", body, script, shell: "app" }));
});
// ==================== PROFILE TAB ====================
// Everything about one account in a single view: workspace statistics, staff
// roles, premium keys, owner-verified key sharing and the notification feed.
/** Public form of a premium key: enough to recognise, never enough to use. */
function maskPremiumKey(key) {
  const text = SHARES.normalizeKey(key);
  return `${text.slice(0, 8)}…${text.slice(-7)}`;
}

const SHARE_STATUS_TEXT = {
  offered: "Waiting for receiver",
  claimed: "Needs your verification",
  approved: "Verified — ready to activate",
  redeemed: "Activated",
  declined: "Declined",
  cancelled: "Withdrawn",
};

/** The status pill reads differently for each side of a share. */
function shareStatusText(share, isOwner) {
  switch (share.status) {
    case "offered": return isOwner ? "Waiting for receiver" : "Reserved for you";
    case "claimed": return isOwner ? "Needs your verification" : "Waiting for the owner";
    case "approved": return isOwner ? "Verified — released" : "Verified — ready to activate";
    default: return SHARE_STATUS_TEXT[share.status] || share.status;
  }
}

function shareKeyAction(share, me) {
  const isOwner = share.ownerId === String(me);
  const isTarget = share.targetId === String(me);
  const button = (action, label, extra = "") =>
    `<button class="btn btn-${extra || "ghost"} btn-sm" type="button" data-share="${escapeHtml(share.id)}" data-action="${action}">${label}</button>`;
  if (isTarget && share.status === "offered") return button("claim", "Request access", "gold");
  if (isTarget && share.status === "approved") return button("redeem", "Activate now", "gold");
  if (isOwner && share.status === "claimed") return button("approve", "Verify &amp; release", "gold") + button("decline", "Decline");
  if (isOwner && (share.status === "offered" || share.status === "approved")) return button("cancel", "Withdraw");
  return "";
}

function shareRow(share, me) {
  const isOwner = share.ownerId === String(me);
  const other = isOwner ? share.targetName + " (" + share.targetId + ")" : share.ownerName + " (" + share.ownerId + ")";
  const blocked = Array.isArray(share.attempts) && share.attempts.length
    ? `<div class="share-warn">${share.attempts.length} blocked redemption attempt${share.attempts.length === 1 ? "" : "s"} from another account</div>` : "";
  // Only the owner ever sees the full string; the receiver gets enough to
  // recognise it and nothing more.
  const shownKey = isOwner ? share.key : maskPremiumKey(share.key);
  const actions = shareKeyAction(share, me);
  return `<div class="share-row">
    <div class="share-main">
      <div class="share-top"><code>${escapeHtml(shownKey)}</code>
        <span class="status-pill st-${escapeHtml(share.status)}">${escapeHtml(shareStatusText(share, isOwner))}</span>
        <span class="share-dir">${isOwner ? "to" : "from"}</span><span class="share-other">${escapeHtml(other)}</span></div>
      ${share.note ? `<div class="share-note">${escapeHtml(share.note)}</div>` : ""}
      <div class="share-meta">${isOwner ? "Reserved" : "Offered"} ${escapeHtml(fmtDate(share.createdAt))}${blocked}</div>
    </div>
    ${actions ? `<div class="share-actions">${actions}</div>` : ""}
  </div>`;
}

app.get('/backups', requireAuth, (req, res) => {
  const scripts = readDB().filter(script => String(script.ownerId) === String(req.session.user.id));
  res.send(page({req, title: 'Kingmor — Source backups', active: 'backup', body: STUDIO_PAGES.backupPage(scripts, escapeHtml, DISCORD_INVITE), shell: 'app'}));
});

app.get("/profile", requireAuth, (req, res) => {
  const user = req.session.user;
  const me = String(user.id);
  const plan = getUserPlan(me);
  const planEntry = getPlanEntry(me);
  const limit = scriptLimitFor(me);
  const allScripts = readDB();
  const scripts = allScripts.filter((script) => String(script.ownerId) === me);
  const scriptNameById = new Map(allScripts.map((script) => [String(script.id), script.name || String(script.id)]));
  const licenseKeys = readKeys().filter((key) => String(key.userId) === me);
  const devices = licenseKeys.reduce((total, key) =>
    total + (Array.isArray(key.hwids) ? key.hwids.length : (key.hwid ? 1 : 0)), 0);
  const allPremiumKeys = readPremiumKeys();
  const ownedKeys = allPremiumKeys.filter((key) => String(key.createdBy || "") === me && !key.redeemedBy);
  const usedKeys = allPremiumKeys.filter((key) => String(key.redeemedBy || "") === me);
  // Every Premium/Ultra key this account is tied to: the ones it activated and
  // the ones it created (including keys that were handed to someone else).
  const myKeyIndex = new Map();
  for (const key of allPremiumKeys) {
    if (!key || typeof key.key !== "string") continue;
    const activatedByMe = String(key.redeemedBy || "") === me;
    const createdByMe = String(key.createdBy || "") === me;
    if (!activatedByMe && !createdByMe) continue;
    const previous = myKeyIndex.get(key.key);
    myKeyIndex.set(key.key, {
      ...key,
      activatedByMe,
      createdByMe,
      activated: previous ? previous.activatedByMe || activatedByMe : activatedByMe,
    });
  }
  const myKeys = [...myKeyIndex.values()].sort((a, b) => {
    if (a.activated !== b.activated) return a.activated ? -1 : 1;
    return (Date.parse(b.redeemedAt || b.createdAt || "") || 0) - (Date.parse(a.redeemedAt || a.createdAt || "") || 0);
  });
  const myShares = sharesForUser(me);
  const stats = SHARES.summarize(myShares, me);
  const notes = notificationsFor(me).slice().reverse();
  const unread = notes.reduce((total, item) => total + (item && !item.read ? 1 : 0), 0);
  const staffGuilds = staffGuildsFor(me);
  const reserved = new Set(myShares.filter((share) => SHARES.OPEN_STATUSES.includes(share.status)).map((share) => share.key));
  const botConfig = readBotConfig();
  const delegated = [];
  for (const guildId of Object.keys(botConfig || {})) {
    const map = STAFF.roleMapForGuild(botConfig, guildId);
    if (map[me] && map[me].length) delegated.push({ guildId, roles: map[me].length });
  }
  const actionable = myShares
    .filter((share) => ["offered", "claimed", "approved"].includes(share.status))
    .sort((a, b) => (Date.parse(b.updatedAt || "") || 0) - (Date.parse(a.updatedAt || "") || 0));
  const history = myShares
    .filter((share) => !["offered", "claimed", "approved"].includes(share.status))
    .sort((a, b) => (Date.parse(b.updatedAt || "") || 0) - (Date.parse(a.updatedAt || "") || 0))
    .slice(0, 12);

  const durationText = (key) => key.durationMs === null || key.durationMs === undefined
    ? "Lifetime"
    : Math.round(Number(key.durationMs) / 86400000) + " days";

  const myKeyRows = myKeys.map((key) => {
    const reservedShare = myShares.find((share) => share.key === key.key && SHARES.OPEN_STATUSES.includes(share.status));
    const shareable = !key.redeemedBy && key.createdByMe && !reservedShare;
    let state;
    if (key.activatedByMe) state = `<span class="status-pill st-redeemed">Active on your account</span>`;
    else if (key.redeemedBy) state = `<span class="status-pill st-cancelled">Activated elsewhere</span>`;
    else if (reservedShare) state = `<span class="status-pill st-offered">Reserved</span>`;
    else state = `<span class="status-pill st-approved">Unused — ready to give</span>`;
    const stamp = key.redeemedAt || key.createdAt;
    return `<tr>
      <td data-label="Key"><code>${escapeHtml(key.key)}</code></td>
      <td data-label="Plan"><span class="badge prem">${PLAN.planBadge(key.plan || "premium")}</span></td>
      <td data-label="Length">${escapeHtml(durationText(key))}</td>
      <td data-label="Status">${state}</td>
      <td data-label="Date">${stamp ? escapeHtml(fmtDate(stamp)) : "—"}</td>
      <td data-label="Actions" class="key-actions">
        <button class="btn btn-ghost btn-sm" type="button" data-copy="${escapeHtml(key.key)}">Copy</button>
        ${shareable ? `<button class="btn btn-gold btn-sm" type="button" data-share-open="${escapeHtml(key.key)}">Share</button>` : ""}
      </td>
    </tr>`;
  }).join("");
  const accessSource = plan
    ? (myKeys.some((key) => key.activatedByMe)
      ? "Redeemed with a key"
      : "Granted by staff (no key string on file)")
    : "No active plan";

  const shareForms = ownedKeys.filter((key) => !reserved.has(key.key)).map((key) =>
    `<form class="share-form" data-key="${escapeHtml(key.key)}" hidden>
      <div class="share-form-head"><code>${escapeHtml(key.key.slice(-6))}</code><span>Reserve this key for one Discord account</span></div>
      <div class="share-form-grid">
        <label>Receiver Discord ID<input name="target" inputmode="numeric" autocomplete="off" placeholder="e.g. 998877665544332211" required></label>
        <label>Their name <span class="opt">(optional)</span><input name="targetName" maxlength="40" autocomplete="off" placeholder="Friend's username"></label>
        <label>Note <span class="opt">(optional)</span><input name="note" maxlength="160" autocomplete="off" placeholder="What it is for"></label>
        <button class="btn btn-gold" type="submit">Create reservation</button>
      </div>
    </form>`).join("");




  const licenseRows = licenseKeys.slice(0, 12).map((key) => {
    const expired = key.expiry && new Date(key.expiry) < new Date();
    const bound = Array.isArray(key.hwids) ? key.hwids.length : (key.hwid ? 1 : 0);
    const max = Math.max(1, Number(key.maxHwid) || 1);
    const suffix = String(key.key || "").slice(-6);
    return `<tr>
      <td data-label="Script"><b>${escapeHtml(scriptNameById.get(String(key.scriptId)) || String(key.scriptId))}</b></td>
      <td data-label="Key"><code>••••••${escapeHtml(suffix)}</code></td>
      <td data-label="Status"><span class="status-pill ${expired ? "st-cancelled" : "st-redeemed"}">${expired ? "Expired" : "Active"}</span></td>
      <td data-label="Devices">${bound}/${max}</td>
      <td data-label="Expiry">${key.expiry ? escapeHtml(fmtDate(key.expiry)) : "Lifetime"}</td>
    </tr>`;
  }).join("");

  const staffRows = staffGuilds.map((guild) => `<div class="prof-kv">
      <span class="prof-kv-k">${escapeHtml(guild.name || "Server " + guild.id)}</span>
      <span class="prof-kv-v">${guild.roles.length} delegated role${guild.roles.length === 1 ? "" : "s"} · <code>${escapeHtml(guild.id)}</code></span>
    </div>`).join("");
  const delegatedRows = delegated.map((item) => `<div class="prof-kv">
      <span class="prof-kv-k">Server <code>${escapeHtml(item.guildId)}</code></span>
      <span class="prof-kv-v">${item.roles} staff role${item.roles === 1 ? "" : "s"} can run your commands</span>
    </div>`).join("");

  const noteRows = notes.slice(0, 12).map((item) => `<div class="notif${item.read ? "" : " unread"}">
      <span class="notif-ic" aria-hidden="true">${dockGlyph(item.type && item.type.includes("share") ? "profile" : "dashboard")}</span>
      <div class="notif-body">
        <b>${escapeHtml(item.title)}</b>
        <p>${escapeHtml(item.body)}</p>
        <span class="notif-meta">${escapeHtml(fmtDate(item.createdAt))}</span>
      </div>
    </div>`).join("");

  const quick = [
    ["/projects", "Projects", "projects"], ["/team", "Team", "team"], ["/setup", "Bot setup", "setup"],
    ["/developer", "API tokens", "developer"], ["/redeem", "Redeem", "redeem"], ["/guide", "Guide", "guide"],
  ].map(([href, label, glyph]) => `<a class="ql" href="${href}">
      <span class="ql-glyph" aria-hidden="true">${dockGlyph(glyph)}</span><span>${label}</span></a>`).join("");

  const planText = PLAN.planBadge(plan);
  const expiryText = planEntry && planEntry.expiry ? "Active until " + fmtDate(planEntry.expiry) : plan ? "Lifetime access" : "No active plan";
  const avatar = user.avatar
    ? `<img class="prof-avatar" src="${escapeHtml(user.avatar)}" alt="">`
    : `<span class="prof-avatar prof-initial">${escapeHtml(String(user.username || "K").slice(0, 1).toUpperCase())}</span>`;

  const timeline = TIMELINE.buildTimeline({ keys: allPremiumKeys, shares: myShares, userId: me });
  const timelineRows = timeline.length ? timeline.map((event) => {
    const tone = event.tone === "good" ? "t-good" : event.tone === "warn" ? "t-warn" : "t-muted";
    return `<div class="timeline-row ${tone}">
      <span class="timeline-ic">${dockGlyph(event.type === "key_activated" ? "redeem" : event.type === "share_blocked" ? "profile" : "dashboard")}</span>
      <div class="timeline-body">
        <b>${escapeHtml(event.title)}</b>
        <span class="timeline-meta">${escapeHtml(event.detail)} · ${escapeHtml(fmtDate(event.at))}</span>
      </div>
    </div>`;
  }).join("") : `<div class="empty">No activity yet. Key creations, activations, and share reservations appear here.</div>`;

  const body = `
<main class="wrap app-wrap">
  <div class="app-head">
    <div>
      <span class="overline">Workspace / Profile</span>
      <h1>Your <em>profile</em>.</h1>
      <p>Statistics, staff roles and premium keys — with owner-verified sharing.</p>
    </div>
    <div class="app-head-stats">
      <div class="stat"><b>${unread}</b><span>Unread</span></div>
      <div class="stat"><b>${stats.pendingOwner + stats.pendingTarget}</b><span>Waiting</span></div>
    </div>
  </div>

  ${STUDIO_PAGES.appearance(escapeHtml)}

  <section class="card-panel prof-hero">
    ${avatar}
    <div class="prof-ident">
      <div class="prof-name">${escapeHtml(user.username || "Account")} <span class="badge ${plan ? "prem" : "free"}">${planText}</span></div>
      <div class="prof-id">Discord ID ${escapeHtml(me)}</div>
      <div class="prof-sub">${escapeHtml(expiryText)}${planEntry && planEntry.since ? " · member since " + escapeHtml(fmtDate(planEntry.since)) : ""}</div>
    </div>
    <div class="prof-hero-actions">
      <a class="btn btn-gold btn-sm" href="/redeem">Redeem a key</a>
      <a class="btn btn-ghost btn-sm" href="/pricing" data-i18n="Plans">Plans</a>
    </div>
  </section>

  <div class="stats">
    <div class="stat"><b>${scripts.length} / ${planQuotaLabel(limit)}</b><span data-i18n="Script slots">Script slots</span></div>
    <div class="stat"><b>${licenseKeys.length}</b><span>License keys</span></div>
    <div class="stat"><b>${devices}</b><span>Bound devices</span></div>
    <div class="stat"><b>${myKeys.length}</b><span>Premium keys</span></div>
    <div class="stat"><b>${stats.pendingOwner + stats.pendingTarget}</b><span>Key requests</span></div>
    <div class="stat"><b>${staffGuilds.length}</b><span>Staff servers</span></div>
  </div>

  <div class="h-row"><h2 data-i18n="Notifications">Notifications</h2><div class="ln"></div></div>
  <section class="card-panel">
    <div class="panel-head">
      <h2>${unread ? unread + " new" : "All caught up"}</h2>
      ${unread ? `<button class="btn btn-ghost btn-sm" type="button" data-notes-read>Mark all read</button>` : ""}
    </div>
    <div class="notif-list">${noteRows || `<div class="empty">Nothing yet. Key claims and blocked redemption attempts land here.</div>`}</div>
  </section>

  <div class="h-row"><h2>Key sharing</h2><div class="ln"></div></div>
  <section class="card-panel">
    <div class="panel-head"><h2>Reserved keys</h2><span class="badge prem">Owner verified</span></div>
    <p class="prof-hint">A reserved key only activates for the account you name, and only after you verify the request. Anyone else who tries it is blocked and reported here.</p>
    ${shareForms}
    <div class="share-list">
      ${actionable.map((share) => shareRow(share, me)).join("") || `<div class="empty">No open reservations. Share one of your keys below.</div>`}
    </div>
    ${history.length ? `<div class="share-history"><span class="overline">HISTORY</span>${history.map((share) => shareRow(share, me)).join("")}</div>` : ""}
  </section>

  <div class="h-row"><h2>Your plan &amp; access</h2><div class="ln"></div></div>
  <section class="card-panel">
    <div class="panel-head"><h2>Your access</h2><span class="badge ${plan ? "prem" : "free"}">${planText}</span></div>
    <div class="prof-kv"><span class="prof-kv-k">Plan</span><span class="prof-kv-v">${planText}${planEntry && PLAN.rank(planEntry.plan) >= 3 ? " (Ultra API access)" : ""}</span></div>
    <div class="prof-kv"><span class="prof-kv-k">Expires</span><span class="prof-kv-v">${escapeHtml(expiryText)}</span></div>
    <div class="prof-kv"><span class="prof-kv-k">Source</span><span class="prof-kv-v">${escapeHtml(accessSource)}</span></div>
    <div class="prof-kv"><span class="prof-kv-k">Premium keys on file</span><span class="prof-kv-v">${myKeys.length}</span></div>
    ${plan ? "" : `<div class="prof-kv"><span class="prof-kv-k">Get access</span><span class="prof-kv-v"><a href="/pricing">See plans</a> or <a href="/redeem">redeem a key</a></span></div>`}
  </section>

  <section class="card-panel">
    <div class="panel-head"><h2>Your plan activation keys</h2><span class="badge prem">${myKeys.length}</span></div>
    <p class="prof-hint">Every Premium, Ultra and Super Premium key tied to your Discord account — the ones you activated and the ones you created. Copy one to redeem it elsewhere, or share it with an owner-verified reservation.</p>
    ${shareForms}
    <div class="key-table-wrap">
      ${myKeys.length ? `<table class="key-table">
        <thead><tr><th>Key</th><th>Plan</th><th>Length</th><th>Status</th><th>Date</th><th>Actions</th></tr></thead>
        <tbody>${myKeyRows}</tbody></table>`
      : `<div class="empty">No Premium, Ultra or Super Premium key is tied to this account yet.<br>
          Keys you create with <code>/premiumkey</code> in Discord, or that you redeem on the Redeem page, appear here with their plan and expiry.
          ${plan ? "Your current plan was granted directly by staff, so there is no key string on file." : ""}</div>`}
    </div>
  </section>

  <section class="card-panel">
    <div class="panel-head"><h2>Script license keys</h2><span class="badge free">${licenseKeys.length}</span>
      <a class="btn btn-ghost btn-sm" href="/my-keys">Reveal on My keys</a></div>
    <p class="prof-hint">The keys your loaders use for each script. They are masked here on purpose — reveal one on My keys when you need to copy it.</p>
    <div class="key-table-wrap">
      ${licenseKeys.length ? `<table class="key-table">
        <thead><tr><th>Script</th><th>Key</th><th>Status</th><th>Devices</th><th>Expiry</th></tr></thead>
        <tbody>${licenseRows}</tbody></table>`
      : `<div class="empty">No script keys yet. Generate one from the bot panel (Get Script / whitelist) and it appears here.</div>`}
    </div>
  </section>

  <div class="h-row"><h2>Key activity</h2><div class="ln"></div></div>
  <section class="card-panel timeline-panel">
    <div class="panel-head"><h2>Your key history</h2><span class="badge free">${timeline.length}</span></div>
    <p class="prof-hint">Everything your Premium keys and shares have done — created, activated, reserved, verified, blocked — newest first.</p>
    <div class="timeline-list">${timelineRows}</div>
  </section>

  <div class="h-row"><h2>Staff roles</h2><div class="ln"></div></div>
  <div class="prof-cols">
    <section class="card-panel">
      <div class="panel-head"><h2>You are staff in</h2><span class="badge free">${staffGuilds.length}</span></div>
      ${staffRows || `<div class="empty">No staff activity yet. Servers appear here after you run a staff command through the bot with a delegated role.</div>`}
    </section>
    <section class="card-panel">
      <div class="panel-head"><h2>Servers you delegate</h2><span class="badge free">${delegated.length}</span></div>
      ${delegatedRows || `<div class="empty">You have not delegated staff roles in any server yet.</div>`}
    </section>
  </div>

  <div class="h-row"><h2>More of your workspace</h2><div class="ln"></div></div>
  <section class="card-panel"><div class="quick-links">${quick}</div></section>
</main>`;

  const script = `
function shareToast(message, kind) { if (typeof toast === "function") toast(message, kind || "ok"); }
async function sharePost(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload || {}),
  });
  let data = {};
  try { data = await response.json(); } catch (e) {}
  if (!response.ok) throw new Error(data.error || "Request failed");
  return data;
}
document.addEventListener("click", async (event) => {
  const opener = event.target.closest("[data-share-open]");
  if (opener) {
    const key = opener.getAttribute("data-share-open");
    document.querySelectorAll(".share-form").forEach((form) => {
      if (form.getAttribute("data-key") === key) { form.hidden = !form.hidden; if (!form.hidden) form.querySelector("input[name=target]").focus(); }
      else form.hidden = true;
    });
    return;
  }
  const readBtn = event.target.closest("[data-notes-read]");
  if (readBtn) {
    readBtn.disabled = true;
    try { await sharePost("/api/notifications/read", {}); location.reload(); }
    catch (e) { shareToast(e.message, "err"); readBtn.disabled = false; }
    return;
  }
  const copyBtn = event.target.closest("[data-copy]");
  if (copyBtn) {
    try {
      await navigator.clipboard.writeText(copyBtn.getAttribute("data-copy") || "");
      shareToast("Key copied");
    } catch (e) { shareToast("Copy blocked by the browser — select the key text instead", "err"); }
    return;
  }
  const actionBtn = event.target.closest("[data-share]");
  if (actionBtn) {
    const id = actionBtn.getAttribute("data-share");
    const action = actionBtn.getAttribute("data-action");
    if ((action === "decline" || action === "cancel") && !confirm("This closes the reservation. Continue?")) return;
    actionBtn.disabled = true;
    try {
      const data = await sharePost("/api/keys/share/" + encodeURIComponent(id) + "/" + action, {});
      shareToast(action === "redeem" ? "Premium activated" : "Done");
      location.reload();
    } catch (e) { shareToast(e.message, "err"); actionBtn.disabled = false; }
  }
});
document.addEventListener("submit", async (event) => {
  const form = event.target.closest(".share-form");
  if (!form) return;
  event.preventDefault();
  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  try {
    await sharePost("/api/keys/share", {
      key: form.getAttribute("data-key"),
      target: form.querySelector("input[name=target]").value,
      targetName: form.querySelector("input[name=targetName]").value,
      note: form.querySelector("input[name=note]").value,
    });
    shareToast("Reservation created");
    location.reload();
  } catch (e) { shareToast(e.message, "err"); button.disabled = false; }
});
`;
  res.send(page({ req, title: "Kingmor — Profile", active: "profile", body, script, shell: "app" }));
});


app.post("/api/me/hwid/reset", requireAuth, async (req, res) => {
  const userId = String(req.session.user.id);
  const scriptId = String(req.body?.scriptId || "");
  if (!scriptId) return res.status(400).json({ success: false, error: "scriptId required" });
  try {
    const result = await resetBoundHwids(userId, scriptId, true);
    if (!result.success) {
      const status = result.cooldown ? 429 : result.reason.startsWith("No key") ? 404 : 200;
      return res.status(status).json({ ...result, error: result.reason });
    }
    return res.json(result);
  } catch (e) {
    console.error("HWID reset unavailable:", e.message);
    return res.status(503).json({ success: false, error: "HWID reset temporarily unavailable" });
  }
});

app.get("/api/me/keys", requireAuth, (req, res) => {
  const userId = String(req.session.user.id);
  const keys = readKeys().filter((k) => String(k.userId) === userId);
  res.json(keys.map((k) => ({
    key: k.key,
    scriptId: k.scriptId,
    expiry: k.expiry || null,
    hwidBound: !!(k.hwid || (k.hwids && k.hwids.length)),
    devices: Array.isArray(k.hwids) ? k.hwids.length : (k.hwid ? 1 : 0),
    maxHwid: Math.max(1, Number(k.maxHwid) || 1),
  })));
});

// Revealing a key is explicit; use committed state so a revoked key is not
// revealed from a stale web replica. Keys are never embedded in the HTML page.
app.get("/api/me/keys/:ref/reveal", requireAuth, async (req, res) => {
  const ref = String(req.params.ref || "");
  if (!/^[0-9a-f]{64}$/.test(ref)) return res.status(404).json({ error: "Key unavailable" });
  try {
    const uid = String(req.session.user.id);
    const key = (await readCommittedKeys()).find(k => String(k.userId) === uid &&
      keyReference(API_SECRET, k.scriptId, k.key) === ref);
    if (!key) return res.status(404).json({ error: "Key unavailable" });
    return res.json({ key: key.key });
  } catch {
    return res.status(503).json({ error: "Key temporarily unavailable" });
  }
});

// ==================== CUSTOM PROFILE SETTINGS ====================
// User-scoped panel appearance from the shared palette. Atomic JSONB
// merge preserves concurrent fields; profile failures are not reported as success.
app.get("/api/me/profile", requireInternalSecret, async (req, res) => {
  const uid = req.query.userId;
  if (typeof uid !== 'string' || !/^\d{1,22}$/.test(uid)) return res.status(400).json({error: 'Valid userId required'});
  res.set('Cache-Control', 'no-store');
  try {
    const result = await pool.query("SELECT value FROM app_store WHERE key = $1", [`profile:${uid}`]);
    const value = result.rows[0]?.value;
    return res.json({embedColor: (resolveProfileColor(value?.embedColor) || DEFAULT_PROFILE_COLOR).hex,
      displayName: typeof value?.displayName === 'string' ? value.displayName : null});
  } catch { return res.status(503).json({error: 'Profile unavailable'}); }
});

app.post("/api/me/profile", requireInternalSecret, async (req, res) => {
  const {userId: uid, embedColor, displayName} = req.body || {};
  if (typeof uid !== 'string' || !/^\d{1,22}$/.test(uid)) return res.status(400).json({error: 'Valid userId required'});
  const color = embedColor === undefined ? undefined : resolveProfileColor(embedColor);
  if (embedColor !== undefined && !color) {
    return res.status(400).json({error: 'Choose a named color from the profile palette'});
  }
  if (displayName !== undefined && (typeof displayName !== 'string' || !displayName.trim() || displayName.trim().length > 32 || /[\u0000-\u001f\u007f]/.test(displayName))) {
    return res.status(400).json({error: 'Display name must be 1–32 characters'});
  }
  if (embedColor === undefined && displayName === undefined) return res.status(400).json({error: 'No profile changes'});
  res.set('Cache-Control', 'no-store');
  try {
    const patch = {...(color ? {embedColor: color.hex} : {}),
      ...(displayName !== undefined ? {displayName: displayName.trim()} : {})};
    const result = await pool.query(`INSERT INTO app_store (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
      ON CONFLICT (key) DO UPDATE SET value = app_store.value || EXCLUDED.value, updated_at = NOW() RETURNING value`,
      [`profile:${uid}`, JSON.stringify(patch)]);
    const saved = result.rows[0].value;
    return res.json({success: true, profile: {...saved, embedColor: (resolveProfileColor(saved?.embedColor) || DEFAULT_PROFILE_COLOR).hex}});
  } catch {
    console.error('Profile save unavailable');
    return res.status(503).json({error: 'Profile unavailable'});
  }
});

// Export keys for script owner (CSV)
// Owner key dashboard uses script ownership rather than createdBy: legacy keys
// may have been created by a server admin on the owner's behalf.
app.get("/api/owner/keys/:scriptId", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.scriptId);
  try {
    if (!await ownedScriptCommitted(owner, id)) return res.status(404).json({ error: "Script not found" });
    const keys = (await ownerScriptKeys(owner,id)).map(k => ({
      ref: keyReference(API_SECRET, id, k.key), hint: '••••' + normalizeKey(k.key).slice(-4),
      userId: k.userId || null, username: k.username || null, expiry: k.expiry || null,
      createdAt: k.createdAt || null, expired: keyIsExpired(k), devices: boundHwids(k).length,
      maxHwid: Math.max(1, Math.min(5, Number(k.maxHwid) || 1)),
    }));
    const plan = await userPlanCommitted(owner);
    res.set("Cache-Control", "no-store");
    return res.json({ keys, maxCreate: plan === 'free' ? 1 : 50 });
  } catch { return res.status(503).json({ error: "Keys unavailable" }); }
});

app.post("/api/owner/keys/:scriptId", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.scriptId);
  const amount = Number(req.body?.amount), days = Number(req.body?.days);
  try {
    const plan = await userPlanCommitted(owner), limit = plan === 'free' ? 1 : 50;
    if (!Number.isInteger(amount) || amount < 1 || amount > limit || !Number.isInteger(days) || days < 0 || days > 3650) {
      return res.status(400).json({ error: `Amount must be 1–${limit}; duration must be 0–3650 days` });
    }
    if (!await ownedScriptCommitted(owner, id)) return res.status(404).json({ error: "Script not found" });
    const now = new Date(), expiry = days ? new Date(now.getTime() + days * 86400000).toISOString() : null;
    const add = Array.from({ length: amount }, () => ({ key: crypto.randomBytes(16).toString('hex'), scriptId: id,
      userId: null, username: null, hwid: null, hwids: [], maxHwid: 1, expiry,
      createdAt: now.toISOString(), createdBy: owner, redeemedAt: null }));
    await mergeBotKeySnapshot(null, { add, remove: [], reset: [] }, {owner,id});
    recordWorkspaceEvent(owner, id, 'key.created');
    res.set("Cache-Control", "no-store");
    return res.json({ success: true, keys: add.map(k => k.key) });
  } catch { return res.status(503).json({ error: "Could not create keys" }); }
});

app.get("/api/owner/keys/:scriptId/:ref/reveal", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.scriptId);
  try {
    if (!await ownedScriptCommitted(owner, id)) return res.status(404).json({ error: "Script not found" });
    const key = findKeyByReference(await ownerScriptKeys(owner,id), API_SECRET, id, req.params.ref);
    if (!key) return res.status(404).json({ error: "Key not found" });
    res.set("Cache-Control", "no-store");
    return res.json({ key: key.key });
  } catch { return res.status(503).json({ error: "Key unavailable" }); }
});

app.post("/api/owner/keys/:scriptId/:ref/reset", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.scriptId);
  try {
    if (!await ownedScriptCommitted(owner, id)) return res.status(404).json({ error: "Script not found" });
    const key = findKeyByReference(await ownerScriptKeys(owner,id), API_SECRET, id, req.params.ref);
    if (!key) return res.status(404).json({ error: "Key not found" });
    await mergeBotKeySnapshot(null, { add: [], remove: [], reset: [{ scriptId: id, key: key.key }] }, {owner,id});
    recordWorkspaceEvent(owner, id, 'key.reset');
    return res.json({ success: true });
  } catch { return res.status(503).json({ error: "Could not reset device" }); }
});

app.delete("/api/owner/keys/:scriptId/:ref", requireAuth, async (req, res) => {
  const owner = String(req.session.user.id), id = String(req.params.scriptId);
  try {
    if (!await ownedScriptCommitted(owner, id)) return res.status(404).json({ error: "Script not found" });
    const key = findKeyByReference(await ownerScriptKeys(owner,id), API_SECRET, id, req.params.ref);
    if (!key) return res.status(404).json({ error: "Key not found" });
    await mergeBotKeySnapshot(null, { add: [], remove: [{ scriptId: id, key: key.key }], reset: [] }, {owner,id});
    recordWorkspaceEvent(owner, id, 'key.revoked');
    return res.json({ success: true });
  } catch { return res.status(503).json({ error: "Could not revoke key" }); }
});

app.get("/api/scripts/:id/keys/export", requireAuth, async (req, res) => {
  const userId = String(req.session.user.id), scriptId = String(req.params.id);
  let keys;
  try {
    keys = await ownerScriptRead(userId, scriptId, async client => {
      const row = (await client.query("SELECT value FROM app_store WHERE key='keys' FOR SHARE")).rows[0];
      const value = unsealStoreValue('keys',row?.value);
      if (!Array.isArray(value)) throw Error('Keys unavailable');
      return value.filter(k => String(k.scriptId) === scriptId);
    }, true);
  } catch (error) { return res.status(error.status || 503).json({error:error.status ? error.message : 'Keys unavailable'}); }
  res.set('Cache-Control','no-store');
  const lines = ["key,userId,username,hwid,expiry,createdAt,maxHwid"];
  for (const k of keys) {
    lines.push([
      k.key,
      k.userId || "",
      (k.username || "").replace(/,/g, " "),
      k.hwid || "",
      k.expiry || "",
      k.createdAt || "",
      k.maxHwid || 1,
    ].join(","));
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="keys-${scriptId}.csv"`);
  res.send(lines.join("\\n"));
});

// Badge page (marketing)
app.get("/badge", (req, res) => {
  const base = getBaseUrl(req);
  const snippet = `Protected by [Kingmor](${base})`;
  const body = `
<main class="wrap" style="padding:40px 0 60px;max-width:720px">
  <div class="page-head">
    <span class="page-kicker">COMMUNITY / BADGE</span><h1>Made with care.</h1>
    <p>Copy the Kingmor badge into your Discord server description, bio, or product page.</p>
  </div>
  <section class="form">
    <div class="code" id="badgeText">${escapeHtml(snippet)}</div>
    <button class="btn btn-gold" onclick="copyText(document.getElementById('badgeText').innerText)">Copy badge text</button>
    <p style="color:var(--mute);margin-top:18px;font-size:14px">Website: <a href="${base}" style="color:var(--gold)">${base}</a></p>
  </section>
</main>`;
  res.send(page({ req, title: "Kingmor — Badge", active: "badge", body }));
});

// ==================== LOADER ENDPOINT ====================


app.get("/api/maintenance/status", async (req, res) => {
  res.set({'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
  try { return res.json(MAINTENANCE.publicView(await readMaintenanceSettings())); }
  catch { return res.status(503).json({error:'Maintenance status unavailable. Please try again.'}); }
});

app.get("/api/loader/:id.lua", async (req, res) => {
  const scriptId = req.params.id;
  const ip = String(req.ip || req.socket.remoteAddress || "ip");
  const isPack = req.query.pack === "1" || req.query.pack === "true";
  const isSingle = req.query.single === "1";
  const isPartReq = isPack || isSingle;
  const isFreshBootstrap = req.query.__km_boot === "1";

  // Kick/warn snippets exist to be *executed* by the client
  // (`loadstring(game:HttpGet(loader))()`). Roblox's HttpGet, and executors that
  // mirror it, throw on any non-2xx status, so a 403/503 kick never ran: the
  // player saw an HttpError or nothing instead of the reason. Every Lua body is
  // therefore served as 200; the status code carried nothing the client used.
  function sendLua(body) {
    const text = typeof body === "string" ? body : String(body);
    res.status(200);
    res.set({
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Length": Buffer.byteLength(text, "utf8"),
    });
    return res.end(text, "utf8");
  }

  function kickPlayer(reason) {
    return `do local p=game:GetService(${luaByteString('Players')}).LocalPlayer\nif p then p[${luaByteString('Kick')}](p,${luaByteString('[Kingmor] ' + String(reason))}) end end\nreturn`;
  }

  function warnPlayer(reason) {
    return `if type(warn)=="function" then warn(${luaByteString('[Kingmor] ' + String(reason))}) end\nreturn`;
  }

  // Parts have a separate budget for large scripts and shared mobile IPs.
  const rlKey = (isPartReq ? "loaderpart:" : isFreshBootstrap ? "loaderfresh:" : "loader:") + ip + ":" + scriptId;
  if (!rateLimit(rlKey, isPartReq ? 2000 : 90, 60_000)) {
    return sendLua(warnPlayer("Rate limited, retry in a moment"));
  }

  const base = getBaseUrl(req);
  if (!base) return sendLua(warnPlayer("Invalid server origin"));

  const userAgent = (req.headers["user-agent"] || "").toLowerCase();
  const accept = (req.headers.accept || "").toLowerCase();
  const hasKey = typeof req.query.key === "string";
  const hasUid = typeof req.query.uid === "string";
  const isKnownExecutor = userAgent.includes("roblox") || userAgent.includes("lua")
    || userAgent.includes("synapse") || userAgent.includes("krnl")
    || userAgent.includes("fluxus") || userAgent.includes("hydrogen")
    || userAgent.includes("scriptware") || userAgent.includes("electron")
    || userAgent.includes("wave") || userAgent.includes("solara")
    || userAgent.includes("xeno") || userAgent.includes("seliware")
    || userAgent.includes("delta") || userAgent.includes("codex")
    || userAgent.includes("executor") || userAgent.includes("httpget");
  const isBrowserNav = accept.includes("text/html") && !hasKey && !hasUid && !isPartReq && !req.query.raw;
  const isLoaderRequest = !isBrowserNav || isKnownExecutor || hasKey || hasUid || isPartReq || isFreshBootstrap || req.query.raw === "1";

  // The copied command stays exactly loadstring(game:HttpGet("URL"))().
  // If an executor caches that URL, keep only a credential-free entry in it,
  // never a short-lived challenge or a temporary policy refusal. It fetches a
  // fresh secure bootstrap once at startup; that route authorizes as before.
  // Legacy URL credentials/raw requests and payload parts retain their direct
  // path. The extra hop does no database work and authorizes no payload.
  if (isLoaderRequest && !isPartReq && !isFreshBootstrap && !hasKey && !hasUid && req.query.raw !== "1") {
    const freshUrl = base + '/api/loader/' + encodeURIComponent(scriptId) + '.lua?__km_boot=1&n=';
    return sendLua(require('./loader-entry')(freshUrl));
  }

  const needsCommittedKeys = isPartReq || hasKey;
  let state;
  try { state = await readDeliveryState(scriptId, { includeKeys: needsCommittedKeys }); }
  catch (e) {
    console.error("[loader] delivery state unavailable:", e.message);
    return sendLua(kickPlayer("Authorization temporarily unavailable — retry the loader"));
  }
  if (state.settings.maintenance) return sendLua(kickPlayer(KICK.MAINTENANCE));
  let script = state.script;
  if (!script) return sendLua(kickPlayer(KICK.SCRIPT_DELETED));

  let isFreeMode = freeModeFor(state.botconfig, scriptId);

  function validateKey(providedKey) {
    if (isFreeMode) return { ok: true };
    if (!providedKey) return { ok: false, reason: KICK.NO_KEY };
    const keyData = findKeyRecord(state.keys, providedKey, scriptId);
    if (!keyData) {
      console.warn(`[loader] rejected key for scriptId=${scriptId}`);
      return { ok: false, reason: KICK.KEY_INVALID };
    }
    if (keyIsExpired(keyData)) return { ok: false, reason: KICK.KEY_EXPIRED };
    return { ok: true, keyData };
  }

  if (isLoaderRequest) {
    if (!script.enabled) return sendLua(kickPlayer(KICK.SCRIPT_DISABLED));
    const providedKey = typeof req.query.key === "string" ? normalizeKey(req.query.key) : "";

    // A challenge is deliberately not a delivery grant. Every paid part (and
    // the single-shot fallback) requires a server-issued, source-scoped grant
    // and a currently valid key and bound HWID from committed PostgreSQL state.
    if (isPartReq) {
      if ((!script.obfuscated && !isPlainDelivery(script)) || needsProtectedRebuild(script)) return sendLua(kickPlayer("Protection engine update required — run the current loader again"));
      const sess = KMX.readSession(API_SECRET, typeof req.query.dtok === "string" ? req.query.dtok : "");
      if (!sess || !['free', 'paid'].includes(sess.kind) || sess.scriptId !== scriptId ||
          !state.sourceVersion || sess.sourceVersion !== state.sourceVersion || (!script.obfuscated && !isPlainDelivery(script))) {
        return sendLua(kickPlayer(KICK.DELIVERY_EXPIRED));
      }
      const refused = runtimeLeaseRefusal(state, sess, scriptId);
      if (refused) return sendLua(kickPlayer(refused));
      try {
        const plainSource = await readDeliveredProgram(state);
        if (!plainSource) return sendLua(kickPlayer(KICK.SOURCE_MISSING));
        const b64 = deliveryB64For(scriptId, sess.seedHex, sess.psz, plainSource, state.sourceVersion);
        if (isSingle) return sendLua(KMX.singleResponse(b64));
        const rawPart = typeof req.query.part === "string" ? req.query.part : "";
        const partNum = Number(rawPart);
        if (!/^\d+$/.test(rawPart) || !Number.isSafeInteger(partNum) || partNum < 1 || partNum > sess.np) {
          return sendLua(kickPlayer(KICK.BAD_REQUEST));
        }
        return sendLua(KMX.partResponse(b64, partNum, sess.psz));
      } catch (e) {
        console.error("pack part error:", e && e.message ? e.message : e);
        return sendLua(warnPlayer("Delivery temporarily unavailable"));
      }
    }

    if (!isFreeMode && providedKey) {
      const auth = validateKey(providedKey);
      if (!auth.ok) return sendLua(kickPlayer(auth.reason));
      // Refuse before building: a blacklisted owner must not be handed the
      // payload at all, even though the compiled guard would also reject it.
      const banned = blacklistReason(state.blacklist, scriptId, auth.keyData?.userId);
      if (banned) {
        console.warn(`[loader] blacklisted key owner for scriptId=${scriptId}`);
        return sendLua(kickPlayer(banned));
      }
    }

    try {
      if (!state.sourceVersion) return sendLua(kickPlayer("Source Missing"));
      if (!script.obfuscated && !isPlainDelivery(script)) {
        const size = await pool.query("SELECT OCTET_LENGTH(protected_source) AS source_size FROM script_sources WHERE script_id = $1", [scriptId]);
        if (Number(size.rows[0]?.source_size) > MAX_AUTOMATIC_STORED_BYTES) {
          return sendLua(warnPlayer("Protection temporarily unavailable"));
        }
      }
      let plainSource = await readDeliverySource(scriptId, state.sourceVersion);
      if (!plainSource) return sendLua(kickPlayer("Source Missing"));

      // Repair old embedded VM/guard code when the owner's original is stored.
      // Re-read authorization and source state after the transactional publish.
      if (script.obfuscated && await upgradeProtectedBuild(script, state.storedSourceVersion)) {
        state = await readDeliveryState(scriptId, { includeKeys: needsCommittedKeys });
        script = state.script;
        isFreeMode = freeModeFor(state.botconfig, scriptId);
        if (state.settings.maintenance) return sendLua(kickPlayer(KICK.MAINTENANCE));
        if (!script?.enabled || !script.obfuscated || !state.sourceVersion) {
          throw new Error("Protected rebuild was not published");
        }
        if (!isFreeMode && providedKey && !validateKey(providedKey).ok) {
          return sendLua(kickPlayer("Authorization expired"));
        }
        plainSource = await readDeliverySource(scriptId, state.sourceVersion);
        if (!plainSource) throw new Error("Protected rebuild unavailable");
        console.log(`[loader] protected script ${scriptId} rebuilt for compatibility`);
      }

      if (script.obfuscated && needsProtectedRebuild(script)) {
        return sendLua(kickPlayer("Protection engine update required — retry the current loader or ask the owner to rebuild with Obf Kingmor"));
      }

      // Upgrade legacy plaintext on the server before any client can fetch it.
      // Never deliver the original if a safe, bounded rebuild is not possible.
      if (!script.obfuscated && !isPlainDelivery(script)) {
        if (Buffer.byteLength(plainSource, "utf8") > MAX_AUTOMATIC_REBUILD_BYTES || protectedRebuildBusy || activeBuildRequest || activeProtectionChild) {
          return sendLua(warnPlayer("Protection temporarily unavailable"));
        }
        protectedRebuildBusy = true;
        try {
          const build = await protectScriptIsolated(plainSource, "kingmor", scriptId, "kingmor");
          if (!build?.lua || !String(build.lua).trim()) throw new Error("Empty protected build");
          await publishLegacyBuild(scriptId, state.storedSourceVersion, plainSource, build.lua);
          state = await readDeliveryState(scriptId, { includeKeys: needsCommittedKeys });
          script = state.script;
          isFreeMode = freeModeFor(state.botconfig, scriptId);
          if (state.settings.maintenance) return sendLua(kickPlayer(KICK.MAINTENANCE));
          if (!script?.enabled || !script.obfuscated || !state.sourceVersion) {
            throw new Error("Protected build was not published");
          }
          if (!isFreeMode && providedKey && !validateKey(providedKey).ok) {
            return sendLua(kickPlayer("Authorization expired"));
          }
          plainSource = await readDeliverySource(scriptId, state.sourceVersion);
          if (!plainSource) throw new Error("Protected build unavailable");
          console.log(`[loader] legacy script ${scriptId} rebuilt with Obf Kingmor`);
        } finally {
          protectedRebuildBusy = false;
        }
      }

      plainSource = await composePlatformAddition(plainSource, state.addon);
      const guardLua = KINGMOR.buildGuardChunk({ sid: scriptId, base: base, hwid: "", arm: 180 }, { header: "" });
      const built = KMX.buildSecureLoader({
        guardLua, plain: plainSource, userKey: providedKey, freeMode: isFreeMode, platformAddition: state.addon.enabled,
        base, scriptId, sourceVersion: state.sourceVersion, accessRevision: ACCESS.revision(state.botconfig, scriptId), secret: API_SECRET,
        // Only pre-v3 builds use the old global marker-based guard. A v3 build
        // without an original source cannot be rebuilt, but does not use it.
        legacyGuard: (Number(script.guardVersion) || 0) < 3,
      });
      if (!built || !built.lua || !built.lua.trim()) throw new Error("Empty loader");
      // The bootstrap already encoded this exact seed/version. Reuse it on
      // the first authorized download instead of encrypting the payload twice.
      // The existing byte/entry caps still bound this per-replica cache, and
      // part/single requests must independently pass all authorization checks.
      if (!built.inline) {
        const cacheKey = scriptId + "|" + built.seedHex + "|" + state.sourceVersion;
        cacheBounded(deliveryB64Cache, cacheKey, built.b64,
          value => Buffer.byteLength(value, "utf8"), DELIVERY_ENCODED_CACHE_BYTES);
      }
      return sendLua(built.lua);
    } catch (e) {
      console.error("loader endpoint failed:", e && e.message ? e.message : e);
      return sendLua(warnPlayer("Protection temporarily unavailable"));
    }
  }

  // Never look up or disclose a user's key merely from a supplied uid.
  const loaderDisplay = require('./loader-command')(`${base}/api/loader/${scriptId}.lua`);

  return res.status(200).send(page({
    req, title: `Kingmor • ${script.name}`, active: "", bare: true,
    body: `<main class="wrap center"><div class="card" style="text-align:center;width:min(620px,100%)">
      <span class="badge prem">${uiIcon("shield")} Source protected</span>
      <h1 style="margin-top:14px">${escapeHtml(script.name)}</h1>
      <p>Copy the loader below and run it in your executor.</p>
      <div class="code">${escapeHtml(loaderDisplay.replace(/\\\\n/g, "\\n"))}</div>
      <div class="stack"><button class="btn btn-gold btn-block" onclick="copyText(LOADER)" data-i18n="Copy loader">Copy loader</button></div>
    </div></main>`,
    script: `var LOADER=${JSON.stringify(loaderDisplay.replace(/\\n/g, "\n").replace(/\\\\n/g, "\n"))};`,
  }));
});

// ==================== DUMP GUARD REPORTS ====================
// Called by the client guard when it detects a dump-source attempt.
const guardHits = [];
app.get("/api/guard/report", (req, res) => {
  const ip = String(req.ip || req.socket.remoteAddress || "ip");
  const type = String(req.query.t || "unknown").slice(0, 64);
  const sid = String(req.query.sid || "").slice(0, 80);
  // Older guards may still send an HWID. Do not retain or log the raw value.
  const legacyHwid = String(req.query.h || "").slice(0, 512);
  const hwid = legacyHwid ? "ref:" + crypto.createHmac("sha256", API_SECRET)
    .update("kingmor-guard-hwid\0").update(legacyHwid).digest("hex").slice(0, 12) : "";
  const ok = rateLimit("guard:" + ip, 30, 60_000);
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  if (!ok) return res.type("application/json").send('{"ok":false}');
  guardHits.unshift({ at: new Date().toISOString(), type, sid, hwid, ip });
  if (guardHits.length > 300) guardHits.length = 300;
  console.warn(`[guard] dump detected type=${type} sid=${sid} hwid=${hwid} ip=${ip}`);
  alertAdmin("Dump source detected", [
    ["Type", type], ["Script", sid || "-"], ["HWID", hwid || "-"], ["IP", ip],
  ]).catch(() => {});
  return res.type("application/json").send('{"ok":true}');
});

app.get("/api/admin/guard", isAdmin, (req, res) => {
  res.json({ hits: guardHits.slice(0, 100) });
});

// ==================== FILES LOADER (redirect) ====================
app.get("/files/loaders/:id.lua", (req, res) => {
  res.redirect(`/api/loader/${req.params.id}.lua`);
});

// ==================== FREEMODE ====================


// ==================== INTERNAL STORE SYNC (bot.js and PostgreSQL) ====================
const INTERNAL_STORE_NAMES = new Set([
  "keys", "botconfig", "blacklist", "premium", "premium_keys",
  "hwid_cooldowns", "obf_usage", "teams", "guilds", "scripts", "bot_stats",
]);

function storeFileFor(name) {
  const map = {
    keys: KEYS_FILE,
    botconfig: BOT_CONFIG_FILE,
    blacklist: BLACKLIST_FILE,
    bot_stats: BOT_STATS_FILE,
    premium: PREMIUM_FILE,
    premium_keys: PREMIUM_KEYS_FILE,
    key_shares: KEY_SHARES_FILE,
    notifications: NOTIFICATIONS_FILE,
    staff_seen: STAFF_SEEN_FILE,
    renewal_reminders: RENEWAL_FILE,
    hwid_cooldowns: HWID_COOLDOWN_FILE,
    obf_usage: OBF_USAGE_FILE,
    teams: TEAMS_FILE,
    guilds: GUILDS_FILE,
    scripts: DB_FILE,
  };
  return map[name] || null;
}

// A bot only needs to know whether legacy local keys should be migrated at
// startup. Avoid sending the entire committed key store to every bot process.
app.get("/api/internal/key-store-status", requireInternalSecret, async (req, res) => {
  try {
    const keys = await readCommittedKeys();
    return res.json({ empty: keys.length === 0 });
  } catch { return res.status(503).json({ error: "Key store unavailable" }); }
});

app.get("/api/internal/owner-key-summary", requireInternalSecret, async (req, res) => {
  const ownerId = typeof req.query.ownerId === "string" ? req.query.ownerId : "";
  const guildId = req.query.guildId;
  if (!validWebhookId(guildId) || !/^[A-Za-z0-9_-]{1,128}$/.test(ownerId) || ["__proto__", "prototype", "constructor"].includes(ownerId)) {
    return res.status(400).json({ error: "Invalid owner" });
  }
  try {
    const [{ scripts, config }, keys] = await Promise.all([readCommittedGuildCatalog(), readCommittedKeys()]);
    const ids = new Set(scripts.filter(s => String(s.ownerId) === ownerId && GUILD_SCOPE.isInGuild(s, guildId, config)).map(s => String(s.id)));
    const shown = [];
    let total = 0, used = 0;
    for (const entry of keys) {
      if (String(entry?.createdBy || "") !== ownerId || !ids.has(String(entry.scriptId))) continue;
      total++;
      if (entry.userId) used++;
      if (shown.length < 25) shown.push(entry);
    }
    return res.json({ keys: shown, total, used, unused: total - used });
  } catch { return res.status(503).json({ error: "Key store unavailable" }); }
});

app.get("/api/internal/store/:name", requireInternalSecret, async (req, res) => {
  const name = String(req.params.name || "");
  if (!INTERNAL_STORE_NAMES.has(name)) return res.status(400).json({ error: "Unknown store" });
  if (name === "keys") {
    try { return res.json(await readCommittedKeys()); }
    catch (e) { return res.status(503).json({ error: "Key store unavailable" }); }
  }
  if (name === 'botconfig' || name === 'teams') {
    // Access-policy reads may reach a different replica from the writer. Do
    // not publish stale delegations, panels or deleted teams back to a bot.
    res.set('Cache-Control', 'no-store');
    try {
      await dbWriteQueue;
      if (!databaseReady) throw Error('Store unavailable');
      const value = unsealStoreValue(name, (await pool.query('SELECT value FROM app_store WHERE key=$1', [name])).rows[0]?.value);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Store unavailable');
      return res.json(value);
    } catch { return res.status(503).json({ error: name === 'teams' ? 'Team store unavailable' : 'Config store unavailable' }); }
  }
  const file = storeFileFor(name);
  const fallback = STORE_DEFAULTS[name];
  return res.json(readJSON(file, fallback));
});

app.post("/api/internal/store/:name", requireInternalSecret, async (req, res) => {
  const name = String(req.params.name || "");
  if (!INTERNAL_STORE_NAMES.has(name)) return res.status(400).json({ error: "Unknown store" });
  if (name === 'teams') return res.status(409).json({ error: 'Team snapshots are read-only; use the Team API' });
  if (name === "keys" && req.body?.changes !== undefined) {
    const input = req.body.changes;
    if (!input || typeof input !== "object" || ![input.add, input.remove, input.reset].every(Array.isArray) ||
        input.add.length + input.remove.length + input.reset.length > 5000) {
      return res.status(400).json({ error: "Invalid key changes" });
    }
    const identity = k => JSON.stringify([String(k?.scriptId || ""), normalizeKey(k?.key)]);
    const all = [...input.add, ...input.remove, ...input.reset];
    if (all.some(k => !k || typeof k !== "object" || Array.isArray(k) || typeof k.key !== "string" ||
      !normalizeKey(k.key) || k.key.length > 256 || typeof k.scriptId !== "string" || !k.scriptId || k.scriptId.length > 128) ||
      new Set(all.map(identity)).size !== all.length) {
      return res.status(400).json({ error: "Invalid or overlapping key changes" });
    }
    const changes = {
      add: input.add.map(k => ({ ...k, key: normalizeKey(k.key) })),
      remove: input.remove,
      reset: input.reset,
    };
    try {
      const keys = await mergeBotKeySnapshot(null, changes);
      return res.json(req.body.includeKeys === false ? { success: true } : { success: true, keys });
    } catch (e) {
      if (e.code === "KEY_REVOKED") return res.status(409).json({ error: "A revoked key cannot be reintroduced; issue a new key" });
      console.error("Key changes failed:", e.message);
      return res.status(503).json({ error: "Key changes unavailable" });
    }
  }
  if (req.body == null || req.body.data === undefined) {
    return res.status(400).json({ error: "Body must be { data: ... }" });
  }
  const data = req.body.data;
  const expected = STORE_DEFAULTS[name];
  if (Array.isArray(expected) && !Array.isArray(data)) {
    return res.status(400).json({ error: "Expected array data" });
  }
  if (expected && !Array.isArray(expected) && (typeof data !== "object" || data === null || Array.isArray(data))) {
    return res.status(400).json({ error: "Expected object data" });
  }
  const file = storeFileFor(name);
  try {
    if (name === "keys") await mergeBotKeySnapshot(data);
    else await writeJSON(file, data);
  } catch (e) {
    if (e.code === "KEY_REVOKED") return res.status(409).json({ error: "A revoked key cannot be reintroduced; refresh the bot and issue a new key" });
    if (e.code === "KEY_SNAPSHOT_UNSAFE") return res.status(409).json({ error: "Outdated bot cannot safely modify keys; update the bot" });
    console.error(`Store sync failed for ${name}:`, e.message);
    return res.status(503).json({ error: "Store sync unavailable" });
  }
  console.log(`Store synced from bot: ${name}`);
  res.json({ success: true, name });
});

// Convenience: list keys for a script (debug / bot)
app.get("/api/keys/internal", requireInternalSecret, async (req, res) => {
  const scriptId = req.query.scriptId ? String(req.query.scriptId) : null;
  try {
    const keys = await readCommittedKeys();
    return res.json(scriptId ? keys.filter(k => String(k.scriptId) === scriptId) : keys);
  } catch (e) { return res.status(503).json({ error: "Key store unavailable" }); }
});

// Guild-scoped Discord access operations. The bot authenticates its manager;
// the server also rechecks the committed guild/panel/script association while
// holding the key or blacklist row, so stale selections cannot cross projects.
// Optional explicit report from the bot: the same record the guild-access
// endpoint derives on its own, usable when the bot knows roles up front.
app.post("/api/internal/staff-seen", requireInternalSecret, async (req, res) => {
  const userId = String(req.body?.userId || "");
  const guildId = String(req.body?.guildId || "");
  const roles = STAFF.sanitizeRoleIds(req.body?.roles ?? req.body?.actorRoles);
  if (!SHARES.isValidUserId(userId) || !STAFF.isSnowflake(guildId) || !roles.length) {
    return res.status(400).json({ error: "Invalid staff record" });
  }
  await recordStaffSeen({ userId, guildId, roles, guildName: req.body?.guildName });
  res.set("Cache-Control", "no-store");
  res.json({ success: true });
});

async function mutateGuildAccess({ action, guildId, scriptId, actorId, actorRoles, userIds, userId, roleId, key, durationMs, reason, operationId, amount }) {
  const operation = dbWriteQueue.then(async () => {
    const storeName = ['blacklist', 'unblacklist'].includes(action) ? 'blacklist' : 'keys';
    const previous = memoryStore[storeName], snapshot = JSON.stringify(previous);
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query('BEGIN');
      const sr = await client.query("SELECT value FROM app_store WHERE key = 'scripts' FOR SHARE");
      const cr = await client.query("SELECT value FROM app_store WHERE key = $1 FOR SHARE", ['botconfig']);
      const scripts = sr.rows[0]?.value, config = unsealStoreValue('botconfig', cr.rows[0]?.value);
      if (!Array.isArray(scripts) || !config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Panel configuration unavailable');
      const script = scripts.find(s => String(s.id) === scriptId);
      const committedPanel = script && committedGuildPanel(config, guildId, script);
      if (!GUILD_SCOPE.canManage({ script, guildId, actorId, actorRoles, config })) {
        const error = new Error('Script is not yours or delegated to you in this server'); error.code = 'SCOPE'; throw error;
      }
      let grantBlacklist = [];
      if (action === 'grant') {
        const br = await client.query("SELECT value FROM app_store WHERE key = $1 FOR SHARE", ['blacklist']);
        grantBlacklist = unsealStoreValue('blacklist', br.rows[0]?.value);
        if (!Array.isArray(grantBlacklist)) throw new Error('Blacklist unavailable');
      }
      const row = await client.query("SELECT value FROM app_store WHERE key = $1 FOR UPDATE", [storeName]);
      let entries = unsealStoreValue(storeName, row.rows[0]?.value);
      if (!Array.isArray(entries)) throw new Error('Access store unavailable');
      if (action === 'compensate') {
        const existing = await client.query('SELECT guild_id, script_id, actor_id, duration_ms, result FROM guild_access_operations WHERE operation_id=$1', [operationId]);
        if (existing.rowCount) {
          const saved = existing.rows[0];
          if (saved.guild_id !== guildId || saved.script_id !== scriptId || saved.actor_id !== actorId || Number(saved.duration_ms) !== durationMs) {
            const error = new Error('Operation ID already used'); error.code = 'INPUT'; throw error;
          }
          await client.query('COMMIT'); committed = true;
          return { ...saved.result, replayed: true };
        }
      }
      let result;
      if (action === 'generate') {
        const now = Date.now(), expiry = durationMs === null ? null : new Date(now + durationMs).toISOString();
        const generated = [], known = new Set(entries.map(k => normalizeKey(k.key)));
        for (let i = 0; i < amount; i++) {
          let secret; do { secret = crypto.randomBytes(20).toString('hex'); } while (known.has(secret));
          known.add(secret); generated.push(secret);
          entries.push({ key: secret, hwid: null, hwids: [], maxHwid: 1, userId: null, username: null, scriptId,
            hwidGeneration: crypto.randomBytes(16).toString('hex'), redeemedAt: null, expiry,
            createdAt: new Date(now).toISOString(), createdBy: actorId });
        }
        result = { generated };
      } else if (action === 'grant') {
        const now = Date.now();
        if (durationMs !== null && now + durationMs > 8640000000000000) {
          const error = new Error('Invalid duration'); error.code = 'INPUT'; throw error;
        }
        const expiry = durationMs === null ? null : new Date(now + durationMs).toISOString();
        const createdAt = new Date(now).toISOString();
        const known = new Set(entries.map(k => normalizeKey(k.key)));
        // Include a conservative, committed expiration for each user so a
        // delayed Discord notice cannot announce a key that already expired.
        const activeUsers = new Map();
        for (const entry of entries) {
          if (entry.userId == null || String(entry.scriptId) !== scriptId || keyIsExpired(entry)) continue;
          const id = String(entry.userId), until = entry.expiry ? new Date(entry.expiry).toISOString() : null;
          const previous = activeUsers.get(id);
          if (!activeUsers.has(id) || (previous !== null && (until === null || Date.parse(until) > Date.parse(previous)))) {
            activeUsers.set(id, until);
          }
        }
        const blockedUsers = new Set(grantBlacklist.filter(b => b && b.type !== 'role' && b.userId != null &&
          (!b.scriptId || String(b.scriptId) === scriptId)).map(b => String(b.userId)));
        const roleBlacklistIds = [...new Set(grantBlacklist.filter(b => b && b.type === 'role' && b.roleId != null &&
          (!b.scriptId || String(b.scriptId) === scriptId)).map(b => String(b.roleId)))];
        const addedUserIds = [], skippedUserIds = [], blockedUserIds = [], additions = [], accessUntil = [];
        for (const id of userIds) {
          if (blockedUsers.has(id)) { blockedUserIds.push(id); continue; }
          if (activeUsers.has(id)) {
            skippedUserIds.push(id);
            accessUntil.push({ userId: id, expiresAt: activeUsers.get(id) });
            continue;
          }
          let secret;
          do { secret = crypto.randomBytes(20).toString('hex'); } while (known.has(secret));
          known.add(secret);
          additions.push({ key: secret, hwid: null, hwids: [], maxHwid: 1,
            hwidGeneration: crypto.randomBytes(16).toString('hex'), userId: id, username: null,
            scriptId, redeemedAt: createdAt, expiry, createdAt, createdBy: actorId });
          addedUserIds.push(id);
          accessUntil.push({ userId: id, expiresAt: expiry });
        }
        if (additions.length) {
          const refs = additions.map(k => keyReference(API_SECRET, scriptId, k.key));
          const revoked = await client.query('SELECT key_ref FROM delivery_revoked_keys WHERE key_ref = ANY($1::text[])', [refs]);
          if (revoked.rows.length) throw new Error('Generated key collision');
          entries.push(...additions);
        }
        result = { addedUserIds, skippedUserIds, blockedUserIds, accessUntil, roleBlacklistIds,
          panelChannelId: committedPanel && script.enabled ? String(committedPanel.channelId) : null };
      } else if (action === 'blacklist') {
        const matches = b => String(b.scriptId || '') === scriptId && (userId
          ? b.type !== 'role' && String(b.userId) === userId : b.type === 'role' && String(b.roleId) === roleId);
        const already = entries.some(matches);
        if (!already) entries.push({ type: userId ? 'user' : 'role', ...(userId ? { userId } : { roleId }),
          scriptId, reason: reason || 'No reason provided', blacklistedBy: actorId, blacklistedAt: new Date().toISOString() });
        let revoked = 0;
        if (userId) {
          const keyRow = await client.query("SELECT value FROM app_store WHERE key = 'keys' FOR UPDATE");
          const keys = unsealStoreValue('keys', keyRow.rows[0]?.value);
          if (!Array.isArray(keys)) throw new Error('Key store unavailable');
          const removed = keys.filter(k => String(k.scriptId) === scriptId && String(k.userId) === userId);
          revoked = removed.length;
          if (removed.length) {
            const refs = removed.map(k => keyReference(API_SECRET, scriptId, k.key));
            await client.query(`INSERT INTO delivery_revoked_keys (key_ref)
              SELECT UNNEST($1::text[]) ON CONFLICT (key_ref) DO UPDATE SET revoked_at = NOW()`, [refs]);
            const removedSet = new Set(removed), remaining = keys.filter(k => !removedSet.has(k));
            await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='keys'", [JSON.stringify(sealStoreValue('keys', remaining))]);
            // Publish only after COMMIT below.
            result = { already, revoked, remainingKeys: remaining, previousKeys: memoryStore.keys, previousKeysSnapshot: JSON.stringify(memoryStore.keys) };
          }
        }
        if (!result) result = { already, revoked };
      } else if (action === 'reset') {
        const bound = entries.filter(k => String(k.scriptId) === scriptId && String(k.userId) === userId && boundHwids(k).length);
        for (const k of bound) {
          k.hwid = null; k.hwids = []; k.lastHwidReset = new Date().toISOString();
          k.hwidGeneration = crypto.randomBytes(16).toString('hex');
        }
        result = { resetCount: bound.length };
      } else if (action === 'revoke') {
        const removed = entries.filter(k => String(k.scriptId) === scriptId &&
          (key ? normalizeKey(k.key) === key : String(k.userId) === userId));
        if (removed.length) {
          const refs = removed.map(k => keyReference(API_SECRET, scriptId, k.key));
          await client.query(`INSERT INTO delivery_revoked_keys (key_ref)
            SELECT UNNEST($1::text[]) ON CONFLICT (key_ref) DO UPDATE SET revoked_at = NOW()`, [refs]);
          const removeSet = new Set(removed);
          entries = entries.filter(k => !removeSet.has(k));
        }
        result = { removed: removed.length, freeMode: freeModeFor(config, scriptId) };
        if (userId) {
          // A buyer role may be shared by several scripts. Only suggest removing
          // it if the user has no remaining active key using the same role.
          const guild = config[guildId] || {};
          const roleFor = id => guild.buyerRoles?.[id] || guild.buyerRole || null;
          const buyerRoleId = roleFor(scriptId);
          if (buyerRoleId) {
            result.buyerRoleId = String(buyerRoleId);
            result.sharedRoleAccess = entries.some(k => String(k.userId) === userId &&
              !keyIsExpired(k) && String(roleFor(String(k.scriptId))) === String(buyerRoleId));
          }
        }
      } else if (action === 'compensate') {
        const candidates = entries.filter(k => String(k.scriptId) === scriptId);
        const timed = candidates.filter(k => !!k.expiry);
        // Validate every date before changing any key; lifetime keys stay lifetime.
        const expiries = timed.map(k => new Date(k.expiry).getTime() + durationMs);
        if (expiries.some(ms => !Number.isFinite(ms) || ms > 8640000000000000)) {
          const error = new Error('Cannot extend an invalid or overflowing expiry'); error.code = 'INPUT'; throw error;
        }
        timed.forEach((k, i) => { k.expiry = new Date(expiries[i]).toISOString(); });
        result = { extended: timed.length, lifetime: candidates.length - timed.length };
      } else {
        const remaining = entries.filter(b => !(String(b.scriptId || '') === scriptId &&
          (userId ? b.type !== 'role' && String(b.userId) === userId : b.type === 'role' && String(b.roleId) === roleId)));
        result = { removed: entries.length - remaining.length };
        entries = remaining; // Legacy global entries require an explicit admin migration, not a guild command.
      }
      await client.query('UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key=$2',
        [JSON.stringify(sealStoreValue(storeName, entries)), storeName]);
      if (action === 'compensate') {
        await client.query(`INSERT INTO guild_access_operations (operation_id, guild_id, script_id, actor_id, duration_ms, result)
          VALUES ($1,$2,$3,$4,$5,$6::jsonb)`, [operationId, guildId, scriptId, actorId, durationMs, JSON.stringify(result)]);
      }
      await client.query('COMMIT'); committed = true;
      if (memoryStore[storeName] === previous && JSON.stringify(previous) === snapshot) memoryStore[storeName] = entries;
      if (result.remainingKeys) {
        if (memoryStore.keys === result.previousKeys && JSON.stringify(result.previousKeys) === result.previousKeysSnapshot) memoryStore.keys = result.remainingKeys;
        delete result.remainingKeys; delete result.previousKeys; delete result.previousKeysSnapshot;
      }
      return result;
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(e => { if (!['INPUT', 'SCOPE', 'PLAN'].includes(e.code)) console.error('Guild access update failed:', e.message); });
  return operation;
}

app.post('/api/internal/guild-access', requireInternalSecret, async (req, res) => {
  const { action, guildId, scriptId, actorId, userIds, userId, roleId, durationMs, reason, operationId, amount } = req.body || {};
  const actorRoles = STAFF.sanitizeRoleIds(req.body?.actorRoles);
  const key = typeof req.body?.key === 'string' ? normalizeKey(req.body.key) : '';
  const safeId = id => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id) &&
    !['__proto__', 'prototype', 'constructor'].includes(id);
  if (!['grant', 'generate', 'revoke', 'reset', 'blacklist', 'unblacklist', 'compensate'].includes(action) || !safeId(guildId) || !safeId(scriptId) || !safeId(actorId) ||
      (action === 'compensate' && (!safeId(operationId) || !Number.isSafeInteger(durationMs) || durationMs < 86400000 || durationMs > 36500 * 86400000)) ||
      (action === 'generate' && (!Number.isInteger(amount) || amount < 1 || amount > 50 ||
        !(durationMs === null || (Number.isSafeInteger(durationMs) && durationMs >= 86400000 && durationMs <= 36500 * 86400000)))) ||
      (action === 'reset' && !safeId(userId)) ||
      (action === 'grant' && (!Array.isArray(userIds) || !userIds.length || userIds.length > 250 ||
        new Set(userIds).size !== userIds.length || userIds.some(id => !safeId(id)) ||
        !(durationMs === null || (Number.isSafeInteger(durationMs) && durationMs >= 1000)))) ||
      (action === 'revoke' && ((!!userId === !!key) || (userId && !safeId(userId)) || key.length > 256)) ||
      (['blacklist', 'unblacklist'].includes(action) && ((!!userId === !!roleId) || (userId && !safeId(userId)) || (roleId && !safeId(roleId)))) ||
      (action === 'blacklist' && reason !== undefined && (typeof reason !== 'string' || reason.length > 256))) {
    return res.status(400).json({ error: 'Invalid access operation' });
  }
  // Remember delegated staff activity so the Profile tab can show "you are
  // staff in these servers" without ever guessing guild membership.
  const delegatedHere = STAFF.allRoles(STAFF.roleMapForGuild(readBotConfig(), guildId));
  const matchingRoles = actorRoles.filter((roleId) => delegatedHere.has(roleId));
  if (matchingRoles.length) {
    recordStaffSeen({
      userId: actorId,
      guildId,
      roles: matchingRoles,
      guildName: typeof req.body?.guildName === "string" ? req.body.guildName : "",
    }).catch(() => {});
  }
  try {
    const result = await mutateGuildAccess({ action, guildId, scriptId, actorId, actorRoles, userIds, userId, roleId, key, durationMs, reason, operationId, amount });
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ...result });
  } catch (e) {
    if (e.code === 'SCOPE' || e.code === 'PLAN') return res.status(403).json({ error: e.message });
    if (e.code === 'INPUT') return res.status(400).json({ error: e.message });
    return res.status(503).json({ error: 'Access storage unavailable' });
  }
});

// Owner-scoped staff roles: "this Discord role may manage every script owner X
// has in this server". Stored inside botconfig so the bot and the website read
// the same committed rules. Only the bot calls this, after it has checked the
// invoker in Discord (the owner themselves, or a guild administrator).
app.post('/api/internal/staff-roles', requireInternalSecret, async (req, res) => {
  const action = String(req.body?.action || 'list');
  const guildId = String(req.body?.guildId || '');
  const ownerId = String(req.body?.ownerId || '');
  const roleId = String(req.body?.roleId || '');
  const actorId = String(req.body?.actorId || '');
  const isAdmin = req.body?.admin === true;
  if (!['add', 'remove', 'list'].includes(action) ||
      !/^[0-9]{1,22}$/.test(guildId) || !/^[0-9]{1,22}$/.test(ownerId) || !/^[0-9]{1,22}$/.test(actorId) ||
      (action !== 'list' && !/^[0-9]{1,22}$/.test(roleId)) ||
      // Only the owner can hand out access to their own scripts; a guild admin
      // may do it on the owner's behalf (used for team hand-over).
      (actorId !== ownerId && !isAdmin)) {
    return res.status(400).json({ error: 'Invalid staff role update' });
  }
  // Delegation is a paid feature of the owner's committed plan. Removal/list
  // stay available after expiry; an admin may still repair another owner's
  // delegation. Never authorize a fresh grant from a replica's warm plan cache.
  const previous = memoryStore.botconfig, snapshot = JSON.stringify(previous);
  let committed = false, updated = null, client = null;
  try {
    client = databaseReady ? await getDatabaseClient() : null;
    if (!client) throw new Error('Database temporarily unavailable');
    await client.query('BEGIN');
    if (action === 'add' && !isAdmin) {
      const plans = (await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE")).rows[0]?.value;
      if (!plans || typeof plans !== 'object' || Array.isArray(plans)) throw Error('Plan store unavailable');
      if (projectPlanFromStore(plans, ownerId) === 'free') return res.status(403).json({ error: 'Staff roles require Premium, Ultra or Super Premium on the script owner plan' });
    }
    const row = await client.query("SELECT value FROM app_store WHERE key = 'botconfig' FOR UPDATE");
    const config = unsealStoreValue('botconfig', row.rows[0]?.value);
    if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Bot configuration unavailable');
    const map = STAFF.roleMapForGuild(config, guildId);
    let next = map;
    if (action === 'add') {
      const result = STAFF.withRole(map, ownerId, roleId);
      if (result.error) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: result.error, roles: STAFF.rolesForOwner(map, ownerId) });
      }
      next = result.map;
    } else if (action === 'remove') {
      next = STAFF.withoutRole(map, ownerId, roleId).map;
    }
    if (action !== 'list') {
      const guild = config[guildId] && typeof config[guildId] === 'object' && !Array.isArray(config[guildId])
        ? { ...config[guildId] } : {};
      if (Object.keys(next).length) guild.staffRoles = next;
      else delete guild.staffRoles;
      updated = { ...config, [guildId]: guild };
      await client.query("UPDATE app_store SET value = $1::jsonb, updated_at = NOW() WHERE key = 'botconfig'",
        [JSON.stringify(sealStoreValue('botconfig', updated))]);
    }
    await client.query('COMMIT');
    committed = true;
    if (updated && memoryStore.botconfig === previous && JSON.stringify(previous) === snapshot) memoryStore.botconfig = updated;
    res.set('Cache-Control', 'no-store');
    return res.json({ success: true, ownerId, roles: STAFF.rolesForOwner(next, ownerId) });
  } catch (err) {
    console.error('Staff role update failed:', err.message);
    return res.status(503).json({ error: 'Staff roles are temporarily unavailable' });
  } finally {
    if (client) {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  }
});

// Only the authenticated bot can claim keys. A success response is sent only
// after the PostgreSQL transaction commits, so retries by the same user are safe.
app.post("/api/keys/redeem", requireInternalSecret, async (req, res) => {
  const { key, userId, username, roleIds } = req.body || {};
  if (typeof key !== "string" || !normalizeKey(key) || key.length > 256 ||
      typeof userId !== "string" || !userId || userId.length > 64 ||
      typeof username !== "string" || username.length > 128 ||
      !(roleIds === null || (Array.isArray(roleIds) && roleIds.length <= 300 &&
        roleIds.every(id => typeof id === "string" && id.length > 0 && id.length <= 64)))) {
    return res.status(400).json({ code: "INVALID_REQUEST" });
  }
  try {
    const result = await redeemDiscordKey({ key: normalizeKey(key), userId, username, roleIds });
    if (result.success) return res.json(result);
    const status = {
      INVALID_KEY: 404, EXPIRED_KEY: 410, KEY_USED: 409, ALREADY_HAS_ACCESS: 409,
      BLACKLISTED_USER: 403, BLACKLISTED_ROLE: 403, MAINTENANCE: 503, ROLE_CHECK_UNAVAILABLE: 503,
    }[result.code] || 503;
    return res.status(status).json(result);
  } catch (err) {
    console.error("Key redeem failed:", err.message);
    return res.status(503).json({ code: "UNAVAILABLE" });
  }
});

app.post("/api/keys/sync", requireInternalSecret, async (req, res) => {
  const keys = req.body?.keys;
  if (!Array.isArray(keys)) return res.status(400).json({ error: "keys array required" });
  // Normalize all keys to lowercase for consistent matching
  const normalized = keys.map(k => ({
    ...k,
    key: normalizeKey(k.key),
    scriptId: k.scriptId != null ? String(k.scriptId) : k.scriptId,
    userId: k.userId != null ? String(k.userId) : k.userId,
  }));
  try { await mergeBotKeySnapshot(normalized); }
  catch (e) {
    if (e.code === "KEY_REVOKED") return res.status(409).json({ error: "A revoked key cannot be reintroduced; issue a new key" });
    if (e.code === "KEY_SNAPSHOT_UNSAFE") return res.status(409).json({ error: "Outdated bot cannot safely modify keys; update the bot" });
    console.error("Key sync failed:", e.message);
    return res.status(503).json({ error: "Key sync unavailable" });
  }
  console.log(`Keys synced from bot: ${normalized.length} total`);
  res.json({ success: true, count: normalized.length });
});

// This is the only writer allowed to change the key requirement. Commit one
// global script policy, clear all legacy guild flags and rotate grant scope.
function changeFreeMode({guildId,scriptId,userId,enabled}) {
  const operation = dbWriteQueue.then(async () => {
    if (!databaseReady) throw Error('Access policy storage unavailable');
    const previous=memoryStore.botconfig, snapshot=JSON.stringify(previous);
    const client=await getDatabaseClient();let committed=false;
    try {
      await client.query('BEGIN');
      const scripts=(await client.query("SELECT value FROM app_store WHERE key='scripts' FOR SHARE")).rows[0]?.value;
      if (!Array.isArray(scripts)) throw Error('Script store unavailable');
      const script=scripts.find(item=>String(item?.id)===scriptId);
      const revoked=await client.query('SELECT script_id FROM delivery_revoked_scripts WHERE script_id=$1',[scriptId]);
      if (!script || revoked.rows.length) throw Object.assign(Error('Script not found'),{code:'NOT_FOUND'});
      if (String(script.ownerId)!==userId) throw Object.assign(Error('Forbidden'),{code:'FORBIDDEN'});
      // Closing keyless access must remain available after a plan expires.
      if (enabled) {
        const plans=(await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE")).rows[0]?.value;
        if (!plans || typeof plans!=='object' || Array.isArray(plans)) throw Error('Plan store unavailable');
        if (projectPlanFromStore(plans,userId)==='free') throw Object.assign(Error('Premium required'),{code:'PLAN'});
      }
      const row=await client.query("SELECT value FROM app_store WHERE key='botconfig' FOR UPDATE");
      const current=unsealStoreValue('botconfig',row.rows[0]?.value);
      if (!current || typeof current!=='object' || Array.isArray(current)) throw Error('Access policy unavailable');
      if (!GUILD_SCOPE.isInGuild(script,guildId,current)) throw Object.assign(Error('Script is not linked to this server'),{code:'FORBIDDEN'});
      const next=ACCESS.setPolicy(current,{guildId,scriptId,userId,enabled});
      await client.query("UPDATE app_store SET value=$1::jsonb, updated_at=NOW() WHERE key='botconfig'",[JSON.stringify(sealStoreValue('botconfig',next.config))]);
      await client.query('COMMIT');committed=true;
      if (memoryStore.botconfig===previous && JSON.stringify(previous)===snapshot) memoryStore.botconfig=next.config;
      return next.entry;
    } finally {
      if (!committed) {try {await client.query('ROLLBACK');}catch {}}
      client.release();
    }
  });
  dbWriteQueue=operation.catch(()=>{});
  return operation;
}

app.get("/api/freemode/:guildId/:scriptId", requireInternalSecret, async (req,res)=>{
  const {guildId,scriptId}=req.params;
  if (!STAFF.isSnowflake(guildId) || !validWebhookId(scriptId)) return res.status(400).json({error:'Valid guildId and scriptId required'});
  res.set('Cache-Control','no-store');
  try {
    await dbWriteQueue;
    const row=await pool.query("SELECT value FROM app_store WHERE key='botconfig'");
    const config=unsealStoreValue('botconfig',row.rows[0]?.value);
    if (!config || typeof config!=='object' || Array.isArray(config)) throw Error('Config unavailable');
    return res.json({freeMode:freeModeFor(config,scriptId),requiresConfirmation:!ACCESS.revision(config,scriptId)});
  } catch {return res.status(503).json({error:'Access policy unavailable'});}
});

app.post("/api/freemode/update", requireInternalSecret, async (req,res)=>{
  const {guildId,scriptId,userId,enabled}=req.body||{};
  res.set('Cache-Control','no-store');
  if (!STAFF.isSnowflake(guildId) || !validWebhookId(scriptId) || !STAFF.isSnowflake(userId) || typeof enabled!=='boolean') {
    return res.status(400).json({error:'Valid guildId, scriptId, owner userId and boolean enabled required'});
  }
  try {
    const policy=await changeFreeMode({guildId,scriptId,userId,enabled});
    return res.json({success:true,freeMode:policy.freeMode,policy});
  } catch (error) {
    const status={NOT_FOUND:404,FORBIDDEN:403,PLAN:403}[error.code]||503;
    return res.status(status).json({error:status===503?'Access policy unavailable':error.message});
  }
});

// ==================== ADMIN API ====================

app.get("/api/admin/guilds", isAdmin, (req, res) => {
  res.json(readJSON(GUILDS_FILE, []));
});

// Multiple bot clients and web replicas can publish simultaneously. Lock the
// shared stats row and merge just this bot, so one update cannot erase another.
async function commitBotPresence(id, presence) {
  const operation = dbWriteQueue.then(async () => {
    const previousStats = memoryStore.bot_stats, previousGuilds = memoryStore.guilds;
    const client = await getDatabaseClient();
    let committed = false;
    try {
      await client.query("BEGIN");
      const result = await client.query("SELECT value FROM app_store WHERE key = $1 FOR UPDATE", ["bot_stats"]);
      const stats = result.rows[0]?.value;
      if (!stats || typeof stats !== "object" || Array.isArray(stats)) throw new Error("Bot stats unavailable");
      stats[id] = { ...presence, updatedAt: new Date().toISOString() };
      const merged = new Map();
      for (const bot of getBotCatalog()) {
        const entry = stats[bot.id];
        if (!entry || !Array.isArray(entry.guilds)) continue;
        for (const guild of entry.guilds) if (guild?.id) merged.set(String(guild.id), guild);
      }
      const guilds = Array.from(merged.values());
      await client.query("UPDATE app_store SET value = $2::jsonb, updated_at = NOW() WHERE key = $1", ["bot_stats", JSON.stringify(stats)]);
      await client.query("UPDATE app_store SET value = $2::jsonb, updated_at = NOW() WHERE key = $1", ["guilds", JSON.stringify(guilds)]);
      await client.query("COMMIT");
      committed = true;
      if (memoryStore.bot_stats === previousStats) memoryStore.bot_stats = stats;
      if (memoryStore.guilds === previousGuilds) memoryStore.guilds = guilds;
      return stats[id];
    } finally {
      if (!committed) { try { await client.query("ROLLBACK"); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(err => console.error("Bot presence persistence failed:", err.message));
  return operation;
}

app.post("/api/admin/guilds/update", requireInternalSecret, async (req, res) => {
  const { guilds, botId, botName, botUser, clientId, actualClientId, online, commandsReady, storeReady } = req.body || {};
  const id = String(botId || PRIMARY_BOT_ID);
  if (!getBotCatalog().some(bot => bot.id === id) || !Array.isArray(guilds) || guilds.length > 100000 ||
      guilds.some(g => !g || typeof g.id !== "string" || !/^\d{1,20}$/.test(g.id) ||
        typeof g.name !== "string" || Array.from(g.name).length > 100) ||
      new Set(guilds.map(g => g.id)).size !== guilds.length) {
    return res.status(400).json({ error: "Invalid bot presence" });
  }
  const presence = {
    guildCount: guilds.length,
    guilds: guilds.map(g => ({ id: g.id, name: g.name, memberCount: Number(g.memberCount) || 0, available: g.available !== false, botMember: BOT_IDENTITY.member(g.botMember) })),
    botUser: BOT_IDENTITY.user(botUser, actualClientId),
    botName: typeof botName === "string" ? Array.from(botName).slice(0, 100).join("") : null,
    clientId: typeof clientId === "string" ? clientId : null,
    actualClientId: typeof actualClientId === "string" ? actualClientId : null,
    online: online === true,
    commandsReady: commandsReady === true,
    storeReady: storeReady === true,
  };
  try {
    await commitBotPresence(id, presence);
    res.json({ success: true, botId: id, guildCount: guilds.length });
  } catch (err) {
    console.error("Bot presence update unavailable:", err.message);
    res.status(503).json({ error: "Bot presence temporarily unavailable" });
  }
});

app.get("/api/admin/scripts", isAdmin, async (req, res) => {
  const db = readDB();
  try {
    // Fetch on demand rather than loading every source during server startup.
    const scripts = [];
    for (const script of db) scripts.push({ ...script, source: await readProtectedSource(script) });
    return res.json(scripts);
  } catch {
    return res.status(503).json({ error: "Sources temporarily unavailable" });
  }
});

app.get("/api/admin/users/scripts", isAdmin, (req, res) => {
  const db = readDB();
  const grouped = {};
  for (const s of db) {
    if (!grouped[s.ownerId]) {
      grouped[s.ownerId] = { ownerId: s.ownerId, ownerUsername: s.ownerUsername, scripts: [] };
    }
    grouped[s.ownerId].scripts.push({
      id: s.id, name: s.name, enabled: s.enabled,
      createdAt: s.createdAt, updatedAt: s.updatedAt,
    });
  }
  res.json(Object.values(grouped));
});

app.get("/api/admin/premium", isAdmin, (req, res) => {
  res.json(readPremium());
});

app.get("/api/admin/premiumkeys", isAdmin, (req, res) => {
  res.json(readPremiumKeys());
});

// ==================== PUBLIC PAGES ====================

function tutorialVideo() {
  return `<div class="tour-card">
    <div class="tour-bar"><span class="tour-bar-dots" aria-hidden="true"><i></i><i></i><i></i></span><span class="tour-bar-title">KINGMOR / QUICK START</span><span>01 — 03</span></div>
    <video class="tour-video" controls playsinline preload="metadata" poster="/kingmor-tour-poster.webp" aria-label="Kingmor quick-start tutorial, no sound">
      <source src="/kingmor-quickstart.mp4" type="video/mp4">
      <track kind="captions" src="/kingmor-quickstart.en.vtt" srclang="en" label="English" default>
      Your browser cannot play this video. Read the written steps in the guide instead.
    </video>
    <div class="tour-footer"><div><b>From idea to protected script</b><span>Quick-start tutorial · no sound</span></div><a href="/guide" class="text-link">Full guide <span aria-hidden="true">${uiIcon("external")}</span></a></div>
  </div>`;
}

app.get("/", (req, res) => {
  const db = readDB();
  const user = req.session && req.session.user;
  const nScripts = db.length;
  const nUsers = new Set(db.map(s => s.ownerId).filter(Boolean)).size;
  const nKeys = readKeys().length;
  const nGuilds = readJSON(GUILDS_FILE, []).length;
  const liveNumbers = nScripts || nUsers || nKeys || nGuilds ? `
  <div class="wrap metrics-band" aria-label="Kingmor platform totals">
    <div><b>${nScripts.toLocaleString("en-US")}</b><span>protected scripts</span></div>
    <div><b>${nUsers.toLocaleString("en-US")}</b><span>creators</span></div>
    <div><b>${nKeys.toLocaleString("en-US")}</b><span>keys issued</span></div>
    <div><b>${nGuilds.toLocaleString("en-US")}</b><span>Discord servers</span></div>
  </div>` : "";
  const body = `
<main>
  <section class="home-hero">
    <div class="wrap hero-grid"><div class="hero-copy">
      <span class="hero-eyebrow"><i></i> A WORKSPACE FOR LUA CREATORS</span>
      <h1>Less friction.<br><em>More creating.</em></h1>
      <p class="hero-lead">Write something worth protecting. Build, license and deliver your scripts in one focused workspace.</p>
      <div class="hero-actions"><a class="btn btn-gold" href="${user ? '/dashboard' : '/login'}">${user ? 'Open workspace' : 'Start building for free'} ${uiIcon('external')}</a><a class="text-link" href="/guide">Read the docs ${uiIcon('external')}</a></div>
      <div class="hero-proof"><span>${uiIcon('check')} Lua &amp; Luau</span><span>${uiIcon('check')} Discord native</span><span>${uiIcon('check')} Your rules</span></div>
    </div><div class="hero-terminal" aria-label="Illustrative Lua workflow, not a live build">
      <div class="release-board"><div class="release-board-label"><span>THE NEXT CHAPTER</span><b>YOUR WORK, TOGETHER.</b></div><div class="release-main"><div class="release-main-top"><span class="release-file">.lua</span><div><h3>something_great.lua</h3><small>Your next release · illustrated preview</small></div><span class="release-ready">● READY</span></div><pre><span>-- Your idea. Your rules.</span>
<b>local</b> next_chapter = {
  author = <b>"you"</b>,
  possibilities = <b>"endless"</b>
}
<b>return</b> next_chapter</pre><div class="release-pipeline"><span><i>✓</i> PROTECT</span><span>──</span><span><i>✓</i> DELIVER</span><span>──</span><span><i>✓</i> KEEP CREATING</span></div></div><div class="release-sticker"><span>✳</span> A home for<br>your next big idea.</div></div><p class="terminal-caption">A little less busywork. A lot more possibility.</p>
    </div></div>
  </section>
  <div class="capability-strip"><div class="wrap strip-in"><span class="strip-label">THE TOOLKIT</span><span class="strip-item">${UI_ICONS.shield} Script protection</span><span class="strip-item">${UI_ICONS.key} Key management</span><span class="strip-item">${UI_ICONS.layers} Discord panels</span><span class="strip-item">${UI_ICONS.monitor} Device access</span></div></div>

  <section class="landing-section wrap" id="features">
    <div class="section-heading"><div><span class="overline">LESS FRICTION. MORE CREATING.</span><h2>From your editor<br>to your community.</h2></div><p>Protection, access and delivery belong together. Keep the tools close and the busywork out of your way.</p></div>
    <div class="bento">
      <article class="feature-card wide"><div class="feature-large-content"><span class="feature-icon">${UI_ICONS.shield}</span><h3>Built to protect your work.</h3><p>Use Obf Kingmor for polymorphic builds and native hot callbacks. Prefer readable source? Choose No Obfuscate without giving up access control.</p></div>
        <div class="access-preview" aria-label="Illustrative access preview"><div class="access-top"><span>Access overview</span><small>PREVIEW</small></div><div class="access-row"><span class="mini-avatar">${uiIcon("layers")}</span><span class="mini-label"><b>your_script.lua</b><br>Protected build</span><span class="status-chip" data-i18n="Active">Active</span></div><div class="access-row"><span class="mini-avatar">${uiIcon("check")}</span><span class="mini-label"><b>Access check</b><br>Key &amp; device</span><span class="status-chip">Verified</span></div></div>
      </article>
      <article class="feature-card"><span class="feature-icon">${UI_ICONS.key}</span><h3>Keys made simple.</h3><p>Generate time-limited or lifetime keys, manage access, and revoke it when you need to.</p><span class="feature-tag">KEYS / ACCESS</span></article>
      <article class="feature-card"><span class="feature-icon">${UI_ICONS.layers}</span><h3>Right in Discord.</h3><p>Give your community a panel to redeem keys, get their loader, and manage device resets.</p><span class="feature-tag">PANEL / COMMUNITY</span></article>
      <article class="feature-card"><span class="feature-icon">${UI_ICONS.monitor}</span><h3>Device-aware access.</h3><p>Bind keys to devices and let buyers request a reset with a cooldown when they switch.</p><span class="feature-tag">HWID / RESET</span></article>
      <article class="feature-card"><span class="feature-icon">${UI_ICONS.spark}</span><h3>More room to create.</h3><p>Use the standalone obfuscator, organize your workflow, and upgrade when you need more space.</p><span class="feature-tag">TOOLS / WORKSPACE</span></article>
    </div>
  </section>
  ${liveNumbers}
  <section class="workflow" id="how-it-works"><div class="wrap landing-section workflow-grid">
    <div class="workflow-copy"><span class="overline">FROM CODE TO COMMUNITY</span><h2>Ready in a few<br>simple steps.</h2><p>No complicated setup. Start in the dashboard, then bring your workflow to Discord.</p>
      <div class="step-list"><div class="step-line"><span class="step-num">01</span><div><b>Connect your account</b><p>Sign in with Discord and choose a bot.</p></div></div><div class="step-line"><span class="step-num">02</span><div><b>Protect your script</b><p>Upload your Lua file or paste your code.</p></div></div><div class="step-line"><span class="step-num">03</span><div><b>Share with your community</b><p>Set up a Discord panel and manage access.</p></div></div></div>
      <a class="text-link" href="/guide">See the complete guide <span aria-hidden="true">${uiIcon("external")}</span></a>
    </div>${tutorialVideo()}
  </div></section>
  <section class="faq-home"><div class="wrap landing-section faq-home-grid" id="faq"><div><span class="overline">GOOD TO KNOW</span><h2>A few things<br>worth knowing.</h2><p class="intro">A little more detail before you get started.</p></div>
    <div class="faq"><details><summary>Can I try Kingmor for free?</summary><p>Yes. The Free plan includes ${SCRIPT_LIMIT.free} script slots and ${PANEL_LIMIT.free} panels. You can compare all plans on the pricing page.</p></details><details><summary>How do I share a script with buyers?</summary><p>Invite the bot, choose your own uploaded script with /setuppanel, then whitelist users or generate keys. New uploads are detected by owner automatically; no manual bind is needed. Buyers use the panel to retrieve their loader.</p></details><details><summary>Can I change or revoke access?</summary><p>Yes. You can disable a script, revoke keys and reset device bindings. Changes are checked by the server on future deliveries.</p></details><details><summary>Can protection make client-side code impossible to copy?</summary><p>No client-side protection can guarantee that. Obf Kingmor delivers a compiled build, but code on a user's device can still be analyzed. No Obfuscate intentionally delivers readable source to authorized clients.</p></details></div>
  </div></section>
  <div class="wrap"><section class="final-cta"><div><span class="overline">YOUR NEXT BUILD STARTS HERE</span><h2>Your next release, handled.</h2><p>Less time managing delivery. More time writing Lua.</p></div><a class="btn btn-gold" href="${user ? "/dashboard" : "/login"}">${user ? "Go to dashboard" : "Get started for free"} <span aria-hidden="true">${uiIcon("external")}</span></a></section></div>
</main>`;
  res.send(page({ req, title: "Kingmor — Your Lua. Under your control.", active: "home", body }));
});

app.get("/guide", (req, res) => {
  const body = `
<main class="wrap" style="padding-bottom:80px">
  <div class="guide-hero"><span class="overline">THE KINGMOR GUIDE</span><h1>Your first protected<br>script starts here.</h1><p>From your first sign-in to sharing your loader. Watch the short walkthrough or follow along below.</p></div>
  <div class="guide-grid"><div>${tutorialVideo()}
    <details class="guide-transcript"><summary>Read the tutorial transcript</summary><ol><li>Sign in with Discord and select the bot you want to use.</li><li>Open the dashboard, enter a script name, and paste or upload your Lua source.</li><li>Choose Obf Kingmor or No Obfuscate, then select Publish script.</li><li>Invite the selected bot to your server. Run /setuppanel with a title and description, then choose your own upload by name. Kingmor verifies committed ownership and associates a new upload with this server automatically. No manual bind is needed; existing server associations are not moved.</li><li>Use /whitelist or /genkey. Your users can get their loader from the Discord panel.</li></ol></details>
    <div class="h-row"><h2>Step by step</h2><div class="ln"></div></div>
    <div class="guide-steps"><article class="guide-step"><div class="guide-step-head"><span class="step-num">01</span><h2>Connect Discord</h2></div><p><a href="/login" style="color:var(--gold)">Sign in</a> with the Discord account you use to manage scripts. Choose a bot, then invite that same bot to your server.</p></article>
      <article class="guide-step"><div class="guide-step-head"><span class="step-num">02</span><h2>Protect your Lua</h2></div><p>In the <a href="/dashboard" style="color:var(--gold)">dashboard</a>, give your script a name and paste or upload its source. Choose <b>Obf Kingmor</b> or <b>No Obfuscate</b>, then select <b>Publish script</b>. Obf Kingmor is available on every plan; unsupported syntax is reported without silently downgrading. Both Dashboard modes require the authorized loader. No Obfuscate intentionally gives authorized clients readable source; it does not disable key/HWID checks or revocation.</p><p>Standalone <a href="/obf" style="color:var(--gold)">Obf Kingmor</a> builds run offline, without a runtime session. Licensing, HWID, blacklist and deleted-script revocation are provided by Dashboard Protect, not standalone output.</p></article>
      <article class="guide-step"><div class="guide-step-head"><span class="step-num">03</span><h2>Open access for your community</h2></div><p>In your Discord server, run <code>/setuppanel</code> with a title and description. Your own new uploads appear automatically when you use the same Discord account as the website—no bind command needed. Select a script by name to create its first server association; already-linked scripts are not moved. Use Next for more than 25 scripts, then use <code>/whitelist</code> or <code>/genkey</code>. Buyers can use <b>Get Script</b> in the panel or <code>/script</code>, with a plain <b>Mobile View</b> for easier copying. <code>/keydrop</code> counts from 1 to 10 before posting a saved, redeemable key for an owned script’s panel.</p><p>Choose a script by name when a command asks for one; the bot lists only scripts linked to the current server. Management also requires ownership or a role delegated by that owner through <code>/manager role</code>. A panel never grants access to another owner’s management commands. Use <code>duration</code> for whitelist values such as <code>1s</code>, <code>1min</code>, <code>1h</code>, <code>1d</code>, <code>1w</code>, <code>1m</code>, <code>1y</code>, or <code>lifetime</code>. A month is 30 days and a year is 365 days. Role targeting applies to current members only and requires Discord's Server Members Intent.</p></article></div>
  </div><aside class="guide-aside"><div class="box"><span class="overline">KEEP IT PRIVATE</span><h3>Your key is yours.</h3><p>Never post your personal key, session token, or source in a public channel. If a key is exposed, revoke it and issue a new one.</p></div><div class="box"><span class="overline">NEED A HAND?</span><h3>We're here to help.</h3><p>Ask the community or reach the team through the Kingmor Discord server.</p><a class="btn btn-ghost btn-sm" style="margin-top:18px" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Join Discord ${uiIcon("external")}</a></div><div class="box"><span class="overline">EXPLORE</span><h3>Make it your workspace.</h3><p>See your plan, use the standalone obfuscator, or manage keys from one place.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px"><a class="btn btn-ghost btn-sm" href="/pricing">Compare plans</a><a class="btn btn-ghost btn-sm" href="/dashboard">Dashboard</a></div></div></aside></div>
</main>`;
  res.send(page({ req, title: "Kingmor — Getting started", active: "guide", body }));
});

app.get("/pricing", (req, res) => {
  const user = req.session && req.session.user;
  const body = `
<main class="wrap">
  <div class="page-head">
    <span class="page-kicker">A PLAN FOR EVERY CREATOR</span>
    <h1>Room to build.<br>Room to grow.</h1>
    <p>Start free, find your flow, and upgrade when you need a little more room.</p>
  </div>
  ${planCards(user)}

  <div class="buy">
    <div class="box">
      <h3>How to get Premium</h3>
      <ol>
        <li>Join the <b>Kingmor Discord</b> server.</li>
        <li>Open a <b>ticket</b> and tell staff you want <b>Premium</b> (${PREMIUM_PRICE_IDR} / ${PREMIUM_PRICE_USD}), <b>Ultra</b> (${ULTRA_PRICE_IDR} / ${ULTRA_PRICE_USD}), or <b>Super Premium</b> (ask staff for pricing).</li>
        <li>Pay with the method staff gives you (QRIS, PayPal, etc.).</li>
        <li>Staff sends you a <b>Premium key</b>.</li>
        <li>Log in here and enter it on the <a href="/redeem" style="color:var(--gold)" data-i18n="Redeem">Redeem</a> page. Premium turns on instantly.</li>
      </ol>
      <div style="margin-top:18px;display:flex;gap:10px;flex-wrap:wrap">
        <a class="btn btn-discord btn-sm" href="${DISCORD_INVITE}" target="_blank" rel="noopener">Join Discord</a>
        <a class="btn btn-gold btn-sm" href="/redeem">Redeem a key</a>
      </div>
    </div>
    <div class="box faq">
      <h3>Questions</h3>
      <details><summary>Is the lifetime whitelist really free?</summary><p>Yes. Free accounts can whitelist users for any duration, including lifetime. The free limit is on scripts and panels, not on whitelist length.</p></details>
      <details><summary>What happens when Premium expires?</summary><p>Your scripts keep working. You just can't upload new ones above the free limit, create more than the free panel limit, or use Premium-only commands until you redeem another key.</p></details>
      <details><summary>Can I stack keys?</summary><p>Yes. Redeeming a key while Premium is active adds its duration to your current expiry. A lifetime key never expires.</p></details>
      <details><summary>Can I share a key?</summary><p>Each Premium key can be redeemed once, by one Discord account.</p></details>
    </div>
  </div>
</main>`;
  res.send(page({ req, title: "Kingmor — Pricing", active: "pricing", body }));
});

// ==================== PRIVACY & TERMS (DISCORD BOT VERIFICATION) ====================

const CANONICAL_PUBLIC_ORIGIN = PUBLIC_BASE_URL && PUBLIC_BASE_URL !== "https://kingmor.test"
  ? PUBLIC_BASE_URL
  : "https://kingmor.up.railway.app";

function legalVerificationAside(active) {
  const privacyUrl = `${CANONICAL_PUBLIC_ORIGIN}/privacy`;
  const termsUrl = `${CANONICAL_PUBLIC_ORIGIN}/terms`;
  return `<aside class="guide-aside" style="min-width:0">
    <div class="box">
      <span class="overline">DISCORD BOT VERIFICATION</span>
      <h3>Developer Portal URLs.</h3>
      <p>Paste these public HTTPS links into the Discord Developer Portal under <b>General Information</b> when verifying your Discord bot.</p>
      <div class="code" id="privacy-verification-url">${escapeHtml(privacyUrl)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-gold btn-sm" type="button" onclick="copyText('${escapeHtml(privacyUrl)}')">Copy Privacy URL</button>
        <a class="btn btn-ghost btn-sm" href="/privacy"${active === "privacy" ? ' aria-current="page"' : ""}>Open Privacy</a>
      </div>
      <div class="code" id="terms-verification-url">${escapeHtml(termsUrl)}</div>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button class="btn btn-gold btn-sm" type="button" onclick="copyText('${escapeHtml(termsUrl)}')">Copy Terms URL</button>
        <a class="btn btn-ghost btn-sm" href="/terms"${active === "terms" ? ' aria-current="page"' : ""}>Open Terms</a>
      </div>
    </div>
    <div class="box">
      <span class="overline">DATA &amp; SUPPORT</span>
      <h3>Need help or deletion?</h3>
      <p>Delete scripts or revoke keys anytime in the dashboard or via bot commands, or open a support ticket in the official Kingmor Discord server.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">
        <a class="btn btn-ghost btn-sm" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Join Discord ${uiIcon("external")}</a>
        <a class="btn btn-ghost btn-sm" href="${SECOND_DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Second Discord ${uiIcon("external")}</a>
      </div>
    </div>
    <div class="box">
      <span class="overline">WORKSPACE</span>
      <h3>Explore Kingmor.</h3>
      <p>Read the setup walkthrough, compare plans, or manage your protected scripts.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px">
        <a class="btn btn-ghost btn-sm" href="/guide" data-i18n="Documentation">Documentation</a>
        <a class="btn btn-ghost btn-sm" href="/pricing">Plans &amp; pricing</a>
        <a class="btn btn-ghost btn-sm" href="/dashboard">Dashboard</a>
      </div>
    </div>
  </aside>`;
}

function renderPrivacyPage(req, res) {
  const body = `
<main class="wrap" style="padding-bottom:80px">
  <div class="guide-hero">
    <span class="overline">LEGAL / PRIVACY POLICY</span>
    <h1>Privacy Policy.</h1>
    <p>Effective date: November 27, 2026 · How the Kingmor Discord bot and web workspace collect, use, protect, and delete information.</p>
  </div>
  <div class="guide-grid">
    <div style="min-width:0">
      <div class="h-row"><h2>Data practices</h2><div class="ln"></div></div>
      <div class="guide-steps">
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">01</span><h2>Information we collect</h2></div>
          <p><b>Discord account &amp; server metadata:</b> When you sign in with Discord OAuth2 or run slash commands and panel interactions with a Kingmor bot (such as <code>/setuppanel</code>, <code>/whitelist</code>, <code>/genkey</code>, <code>/script</code>, <code>/getrole</code>, <code>/reset-hwid</code>, or <code>/profile</code>), we process your Discord user ID, username, avatar hash, server (guild) ID, configured role IDs, and command parameters needed to fulfill the action. To show the bot picker, we also sync the bot’s own Discord username, display name and avatar hash, plus its own server nickname/avatar where available; server-specific appearances are returned only for servers in your signed-in server list.</p>
          <p><b>Changelog read status:</b> We keep the latest displayed update ID with your signed-in account so the same announcement does not repeat on another visit or device. The website also uses local browser storage (or session storage when needed) for guest and local deduplication. This is an update preference, not cross-site advertising or reading analytics. Guest status is specific to that browser/site and can reset when you clear or block storage; account status remains until replaced by a newer update or deleted with your account.</p>
          <p><b>Scripts &amp; workspace configuration:</b> Creators who publish or obfuscate Lua/Luau code provide script names, source code, build mode (<code>Obf Kingmor</code> or <code>No Obfuscate</code>), project groupings, and optional saved versions.</p>
          <p><b>License keys &amp; device bindings:</b> To enforce creator-defined access rules, Kingmor stores issued license keys, expiration timestamps, redemption status, bound device/client identifiers (<code>HWID</code> values submitted by the authorized loader), and HWID reset cooldown timestamps.</p>
          <p><b>Optional webhooks, API tokens &amp; activity counters:</b> Server managers may optionally save a Discord webhook URL via <code>/setlogs</code> or <code>/setwebhook</code>. Paid workspaces may create Developer API tokens (stored only as HMAC-SHA256 digests) and retain bounded daily authorization/audit counters.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">02</span><h2>Information we do not collect</h2></div>
          <p><b>No Discord message content:</b> Kingmor bots operate through official Discord slash commands, buttons, select menus, and modals. The bots do not read, log, or store ordinary chat messages in your servers.</p>
          <p><b>No stored OAuth access tokens or passwords:</b> Your Discord OAuth2 access token is used once during sign-in to verify your account and check which guilds match the bot picker, and is never persisted in our database.</p>
          <p><b>No raw credentials in analytics:</b> Workspace activity counters and <code>/setlogs</code> command-attempt logs record action names and timestamps without storing raw keys, raw Developer API tokens, Lua source code, or client IP addresses.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">03</span><h2>How we use &amp; protect data</h2></div>
          <p>We use collected information solely to authenticate your workspace session, compile and deliver authorized Lua/Luau scripts, validate license keys and HWID bindings, assign buyer roles configured by server managers, and protect the service against abuse.</p>
          <p>Uploaded script sources and version backups are encrypted at rest using authenticated <code>AES-256-GCM</code> (<code>KM2</code> envelopes). Sensitive PostgreSQL stores (<code>keys</code>, <code>premium_keys</code>, <code>botconfig</code>, and <code>key_shares</code>) are sealed with domain-separated <code>AES-256-GCM</code> keys. Session cookies are <code>HttpOnly</code>, <code>SameSite=Lax</code>, and <code>Secure</code> over HTTPS.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">04</span><h2>Data sharing &amp; third parties</h2></div>
          <p>Kingmor does not sell, rent, or trade personal data to advertisers or third parties. Data is exchanged only with Discord's official APIs to execute bot interactions, manage configured roles, or send embeds to Discord webhook URLs explicitly configured by the script owner or server administrator.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">05</span><h2>Data retention, deletion &amp; your rights</h2></div>
          <p><b>Self-service removal:</b> Script owners can delete any script immediately from the <a href="/dashboard" style="color:var(--gold)">dashboard</a> or with <code>/deletescript</code>, permanently deleting its stored source, versions, project membership, and associated keys from the active database. Server administrators can remove panels via <code>/deletepanel</code>, revoke access with <code>/revoke</code> or <code>/unwhitelist</code>, and disable webhook logging with <code>/setlogs disable:true</code>.</p>
          <p><b>Bounded retention &amp; deletion requests:</b> Workspace activity and audit records older than 90 days are automatically pruned, and account notifications are capped at 40 entries per user. To request a copy or complete deletion of your Discord account metadata, keys, or HWID bindings, open a support ticket in the official <a href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer" style="color:var(--gold)">Kingmor Discord server</a>.</p>
        </article>
      </div>
    </div>
    ${legalVerificationAside("privacy")}
  </div>
</main>`;
  res.send(page({ req, title: "Kingmor — Privacy Policy", active: "privacy", body }));
}

function renderTermsPage(req, res) {
  const body = `
<main class="wrap" style="padding-bottom:80px">
  <div class="guide-hero">
    <span class="overline">LEGAL / TERMS OF SERVICE</span>
    <h1>Terms of Service.</h1>
    <p>Effective date: November 27, 2026 · Rules and conditions for using the Kingmor Discord bot, web workspace, obfuscator, and script loader.</p>
  </div>
  <div class="guide-grid">
    <div style="min-width:0">
      <div class="h-row"><h2>Platform terms</h2><div class="ln"></div></div>
      <div class="guide-steps">
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">01</span><h2>Acceptance &amp; Discord compliance</h2></div>
          <p>By signing in to Kingmor, inviting a Kingmor Discord bot to your server, publishing scripts, or redeeming and running a Kingmor loader, you agree to these Terms of Service and our <a href="/privacy" style="color:var(--gold)">Privacy Policy</a>.</p>
          <p>You must also comply with Discord's Terms of Service, Community Guidelines, and Developer Policy whenever interacting with Kingmor bots, panels, webhooks, or OAuth2 sign-in.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">02</span><h2>Creator ownership &amp; acceptable use</h2></div>
          <p><b>Your code remains yours:</b> Creators retain ownership of the Lua/Luau source code they upload. You grant Kingmor a limited permission solely to compile, encrypt, store, and deliver your scripts to authorized clients according to the access settings you configure.</p>
          <p><b>Prohibited conduct:</b> You may not use Kingmor or its Discord bots to upload, obfuscate, or distribute malware, credential stealers, phishing payloads, illegal content, or code designed to attack or overload Kingmor, Discord, or third-party infrastructure. Attempting to bypass key/HWID verification, forge runtime leases, or abuse API/bot rate limits will result in revocation and blacklisting.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">03</span><h2>Plans, license keys &amp; communities</h2></div>
          <p>Kingmor provides Free, Premium, Ultra, and Super Premium workspace plans with the script, Discord panel, project, and standalone obfuscator limits shown on the <a href="/pricing" style="color:var(--gold)" data-i18n="Pricing">Pricing</a> page. Premium upgrade keys are single-use per Discord account and may only be transferred before activation using the verified Profile key-share flow.</p>
          <p>Script creators independently manage their own community panels, buyer whitelists, key durations, and HWID reset cooldowns. Kingmor is a software workspace and is not a party to sales or disputes between third-party script creators and their buyers.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">04</span><h2>Protection scope &amp; availability</h2></div>
          <p><code>Obf Kingmor</code> compiles Lua/Luau into a polymorphic register/native build, while <code>No Obfuscate</code> intentionally delivers readable source behind the same key, HWID, and revocation checks. No client-side software protection can guarantee that code delivered to a user's device is impossible to inspect or analyze.</p>
          <p>The workspace, loaders, and Discord bots are provided on an "as is" and "as available" basis. Maintenance windows, security updates, or script revision changes may require users to re-run their loader.</p>
        </article>
        <article class="guide-step">
          <div class="guide-step-head"><span class="step-num">05</span><h2>Termination &amp; contact</h2></div>
          <p>You may stop using Kingmor and delete your scripts or remove the bot from your server at any time. Kingmor reserves the right to disable scripts, revoke keys, or blacklist accounts/roles that violate these Terms or threaten platform stability.</p>
          <p>For support, verification inquiries, or abuse reports, contact the Kingmor team through the official <a href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer" style="color:var(--gold)">Kingmor Discord server</a>.</p>
        </article>
      </div>
    </div>
    ${legalVerificationAside("terms")}
  </div>
</main>`;
  res.send(page({ req, title: "Kingmor — Terms of Service", active: "terms", body }));
}

for (const route of ["/privacy", "/privacy-policy", "/privacy.html"]) {
  app.get(route, renderPrivacyPage);
}
for (const route of ["/terms", "/tos", "/terms-of-service", "/terms.html"]) {
  app.get(route, renderTermsPage);
}

// ==================== REDEEM ====================

app.get("/redeem", requireAuth, (req, res) => {
  const user = req.session.user;
  const userId = String(user.id);
  const prem = isPremium(userId);
  const entry = readPremium()[userId];
  const planRow = prem
    ? (entry && entry.expiry ? `Premium until ${fmtDate(entry.expiry)}` : "Premium (lifetime)")
    : (entry && entry.expiry ? `Expired on ${fmtDate(entry.expiry)}` : "Free");

  const body = `
<main class="wrap center"><div class="card">
  <span class="page-kicker">YOUR WORKSPACE / UPGRADE</span><h1>Unlock more.</h1>
  <p>Enter the key you received from Kingmor staff. Duration is added to your account right away.</p>
  <div class="kv">
    <div><span data-i18n="Account">Account</span><b>${escapeHtml(user.username)}</b></div>
    <div><span data-i18n="Current plan">Current plan</span><b>${escapeHtml(planRow)}</b></div>
    <div><span data-i18n="Script slots">Script slots</span><b>${scriptLimitFor(userId)}</b></div>
  </div>
  <div class="stack">
    <input id="rk" class="mono" aria-label="Premium key" placeholder="KINGMOR-XXXXXX-XXXXXX-XXXXXX" autocomplete="off" spellcheck="false">
    <button class="btn btn-gold btn-block" id="rb" onclick="redeem()">Redeem key</button>
    <a class="btn btn-ghost btn-block" href="/pricing">Where do I get a key?</a>
  </div>
</div></main>`;

  const script = `
$('rk').addEventListener('keydown',function(e){if(e.key==='Enter')redeem();});
async function redeem(){
  var key=$('rk').value.trim();
  if(!key){toast('Enter your Premium key','err');return;}
  var b=$('rb');b.disabled=true;b.textContent='Redeeming...';
  try{
    var r=await fetch('/api/premium/redeem',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({key:key})});
    var d=await r.json();
    if(!r.ok){toast(d.error||'Redeem failed','err');b.disabled=false;b.textContent='Redeem key';return;}
    var planName=d.plan==='super_premium'?'Super Premium':d.plan==='ultra'?'Ultra':d.plan==='trial'?'Trial':'Premium';
    toast(d.lifetime?(planName+' activated: lifetime'):(planName+' activated until '+d.expiry.slice(0,10)),'ok');
    setTimeout(function(){location.href='/dashboard';},1400);
  }catch(e){toast('Server error','err');b.disabled=false;b.textContent='Redeem key';}
}`;
  res.send(page({ req, title: "Kingmor — Redeem Premium", active: "redeem", body, script, bare: true, shell: "app" }));
});

// ==================== DASHBOARD ====================


// ==================== STANDALONE OBF TOOL ====================

// ==================== TEAM (Premium+) ====================
app.get("/team", requireAuth, (req, res) => {
  const userId = String(req.session.user.id);
  if (!isPremium(userId)) {
    const body = `
<main class="wrap" style="padding:40px 0 60px">
  <div class="page-head"><span class="page-kicker">YOUR WORKSPACE / COLLABORATE</span><h1>Better together.</h1>
    <p>Collaborate on scripts with your friends. <b>Premium, Ultra or Super Premium</b> required.</p>
  </div>
  <section class="form" style="text-align:center;padding:40px">
    <p style="color:var(--mute);margin-bottom:18px">Unlock Team workspace with Premium.</p>
    <a class="btn btn-gold" href="/redeem">Redeem Premium / Ultra</a>
    <a class="btn btn-ghost" href="/pricing" style="margin-left:8px">See pricing</a>
  </section>
</main>`;
    return res.send(page({ req, title: "Kingmor — Team", active: "team", body, shell: "app" }));
  }
  const body = `
<style>
.team-card{border:1px solid var(--line2);border-radius:14px;padding:16px;margin-bottom:14px;overflow-wrap:anywhere}
.team-heading,.team-actions,.team-controls{display:flex;gap:8px;flex-wrap:wrap}.team-heading{justify-content:space-between;gap:12px}.team-controls{align-items:flex-start}
.team-delete{color:var(--bad)}.team-username{font-size:12px;color:var(--mute)}
.team-heading .badge{margin-left:8px}.team-id,.team-scripts{font-size:13px;color:var(--mute);margin-top:8px}
.team-card h3{font-size:13px;margin:14px 0 8px}.team-members{margin:0 0 0 18px}.team-actions{margin-top:12px}
.team-actions input,.team-actions select{flex:1;min-width:0;width:180px;max-width:100%}
</style>
<main id="teamWorkspace" class="wrap" data-user-id="${escapeHtml(userId)}" style="padding:40px 0 60px">
  <div class="page-head"><span class="page-kicker">YOUR WORKSPACE / COLLABORATE</span><h1>Better together.</h1>
    <p>Create a team, invite friends by Discord user ID, and share scripts for collaboration.</p></div>
  <form id="createTeamForm" class="form stack-form" style="margin-bottom:22px">
    <h2 style="font-size:16px;margin:0 0 12px">Create team</h2>
    <label class="l" for="teamName">Team name</label>
    <input id="teamName" placeholder="e.g. Peak Dev" maxlength="40" required style="width:100%;margin-bottom:10px">
    <button type="submit" class="btn btn-gold">Create</button>
  </form>
  <form id="joinTeamForm" class="form stack-form" style="margin-bottom:22px">
    <h2 style="font-size:16px;margin:0 0 12px">Join with invite</h2>
    <label class="l" for="joinTeamId">Team ID</label>
    <input id="joinTeamId" placeholder="Paste team id from invite" required maxlength="128" style="width:100%;margin-bottom:10px">
    <button type="submit" class="btn btn-ghost">Join team</button>
  </form>
  <section class="form stack-form">
    <div class="team-heading" style="margin-bottom:14px"><h2 style="font-size:16px;margin:0">Your teams</h2>
      <button id="refreshTeams" type="button" class="btn btn-ghost btn-sm">Refresh list</button></div>
    <div id="teamList" aria-live="polite" aria-busy="true"><p style="color:var(--mute)">Loading…</p></div>
  </section>
</main><script src="/team.js?v=${encodeURIComponent(PACKAGE_VERSION)}" defer></script>`;
  res.send(page({ req, title: "Kingmor — Team", active: "team", body, shell: "app" }));
});

function teamError(status, message) { return Object.assign(new Error(message), { status }); }
function teamMember(team, userId) {
  return String(team.ownerId) === userId || (Array.isArray(team.members) && team.members.map(String).includes(userId));
}
function requireTeam(teams, id, userId, ownerOnly = false) {
  const team = Object.hasOwn(teams, id) && teams[id];
  if (!team || typeof team !== 'object' || Array.isArray(team)) throw teamError(404, 'Team not found');
  if (ownerOnly ? String(team.ownerId) !== userId : !teamMember(team, userId)) {
    throw teamError(403, ownerOnly ? 'Only the team owner can do this' : 'Not a member. Ask the team owner to invite your Discord user ID first');
  }
  return team;
}
function teamApi(work) {
  return async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try { return res.json(await work(req, String(req.session.user.id))); }
    catch (error) { return res.status(error.status || 503).json({ error: error.status ? error.message : 'Team storage temporarily unavailable. Please try again.' }); }
  };
}
async function committedTeamState(userId) {
  await dbWriteQueue;
  if (!databaseReady) throw Error('Team storage unavailable');
  const result = await pool.query(`SELECT
    (SELECT value FROM app_store WHERE key='teams') AS teams,
    (SELECT value FROM app_store WHERE key='premium') AS premium,
    (SELECT value FROM app_store WHERE key='scripts') AS scripts`);
  const state = result.rows[0];
  if (!state?.teams || typeof state.teams !== 'object' || Array.isArray(state.teams) ||
      !state.premium || typeof state.premium !== 'object' || Array.isArray(state.premium) || !Array.isArray(state.scripts)) throw Error('Team storage unavailable');
  if (projectPlanFromStore(state.premium, userId) === 'free') throw teamError(403, 'Premium required');
  return state;
}
// Row locks protect quotas/invites across replicas. No optimistic success or
// mutation of the shared cache before PostgreSQL confirms COMMIT.
function teamTransaction(userId, work, { writeScripts = false, writeTeams = true } = {}) {
  const operation = dbWriteQueue.then(async () => {
    const previous = memoryStore.teams, snapshot = JSON.stringify(previous);
    const previousScripts = memoryStore.scripts, scriptsSnapshot = JSON.stringify(previousScripts);
    const client = await getDatabaseClient(); let committed = false;
    try {
      await client.query('BEGIN');
      // Always scripts before teams, including delete, matching other script
      // writers. Deletion must commit BOTH stores, not the old either/or path.
      const scripts = writeScripts ? (await client.query("SELECT value FROM app_store WHERE key='scripts' FOR UPDATE")).rows[0]?.value : null;
      const teams = (await client.query("SELECT value FROM app_store WHERE key='teams' FOR UPDATE")).rows[0]?.value;
      const premium = (await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE")).rows[0]?.value;
      if (!teams || typeof teams !== 'object' || Array.isArray(teams) || !premium || typeof premium !== 'object' || Array.isArray(premium) || (writeScripts && !Array.isArray(scripts))) throw Error('Team storage unavailable');
      const plan = projectPlanFromStore(premium, userId);
      if (plan === 'free') throw teamError(403, 'Premium required');
      const result = await work(teams, scripts, plan);
      if (writeScripts) await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      if (writeTeams) await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='teams'", [JSON.stringify(teams)]);
      await client.query('COMMIT'); committed = true;
      if (memoryStore.teams === previous && JSON.stringify(previous) === snapshot) memoryStore.teams = teams;
      if (writeScripts && memoryStore.scripts === previousScripts && JSON.stringify(previousScripts) === scriptsSnapshot) memoryStore.scripts = scripts;
      return result;
    } finally {
      if (!committed) { try { await client.query('ROLLBACK'); } catch {} }
      client.release();
    }
  });
  dbWriteQueue = operation.catch(() => {});
  return operation;
}

const resolveTeamPeople = createTeamIdentityResolver({ query: (...args) => pool.query(...args), http: axios,
  token: BOT_TOKEN || getBotCatalog().filter(bot => bot.id !== PRIMARY_BOT_ID)
    .map(bot => process.env['BOT_TOKEN_' + bot.id]).find(Boolean) || '' });
app.get('/api/teams', requireAuth, teamApi(async (req, userId) => {
  const { teams, scripts } = await committedTeamState(userId);
  const visible = Object.values(teams).filter(t => t && teamMember(t, userId));
  const visibleIds = new Set(visible.map(t => String(t.id)));
  const membersOf = t => Array.isArray(t.members) ? t.members.map(String) : [];
  const people = await resolveTeamPeople(visible.flatMap(t => [t.ownerId, ...membersOf(t)]), req.session.user,
    scripts.filter(s => visibleIds.has(String(s.teamId))));
  return { teams: visible.map(t => ({
    id: t.id, name: t.name, ownerId: t.ownerId, members: membersOf(t), createdAt: t.createdAt,
    owner: people.get(String(t.ownerId)), memberProfiles: membersOf(t).map(id => people.get(id)),
  })) };
}));
app.post('/api/teams', requireAuth, teamApi(async (req, userId) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
  if (!name) throw teamError(400, 'Team name required');
  return teamTransaction(userId, (teams, _scripts, plan) => {
    const max = plan === 'super_premium' ? Infinity : PLAN.rank(plan) >= 3 ? 10 : 3;
    if (Object.values(teams).filter(t => t && String(t.ownerId) === userId).length >= max) throw teamError(403, `Max ${max} teams on your plan`);
    const id = generateId(), team = { id, name, ownerId: userId, members: [], createdAt: new Date().toISOString() };
    teams[id] = team;
    return { success: true, team };
  });
}));
app.patch('/api/teams/:id', requireAuth, teamApi(async (req, userId) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim().slice(0, 40) : '';
  if (!name) throw teamError(400, 'Name required');
  return teamTransaction(userId, teams => {
    const team = requireTeam(teams, req.params.id, userId, true);
    team.name = name; return { success: true, team };
  });
}));
app.delete('/api/teams/:id', requireAuth, teamApi(async (req, userId) => {
  return teamTransaction(userId, (teams, scripts) => {
    const team = requireTeam(teams, req.params.id, userId, true);
    let detachedScripts = 0;
    for (const script of scripts) if (String(script.teamId) === String(team.id)) {
      delete script.teamId; detachedScripts++;
    }
    delete teams[req.params.id];
    return { success: true, deletedTeamId: String(team.id), detachedScripts };
  }, { writeScripts: true });
}));
app.post('/api/teams/:id/invite', requireAuth, teamApi(async (req, userId) => {
  const target = String(req.body?.userId || '').trim();
  if (!/^\d{5,30}$/.test(target)) throw teamError(400, 'Invalid Discord user ID');
  if (target === userId) throw teamError(400, 'Cannot invite yourself');
  return teamTransaction(userId, teams => {
    const team = requireTeam(teams, req.params.id, userId, true);
    const members = Array.isArray(team.members) ? team.members.map(String) : [];
    if (members.includes(target)) return { success: true, already: true };
    if (members.length >= 20) throw teamError(403, 'Team member limit (20)');
    team.members = [...members, target]; return { success: true, team };
  });
}));
app.post('/api/teams/:id/join', requireAuth, teamApi(async (req, userId) => {
  const { teams } = await committedTeamState(userId);
  requireTeam(teams, req.params.id, userId); // An ID is not an invitation.
  return { success: true, already: true };
}));
app.get('/api/teams/:id/scripts', requireAuth, teamApi(async (req, userId) => {
  const { teams, scripts } = await committedTeamState(userId);
  const team = requireTeam(teams, req.params.id, userId);
  const shared = scripts.filter(s => String(s.teamId) === String(team.id));
  const people = await resolveTeamPeople(shared.map(s => s.ownerId), req.session.user, shared);
  return { scripts: shared.map(s => ({
    id: s.id, name: s.name, ownerId: s.ownerId, ownerUsername: people.get(String(s.ownerId)).username,
    ownerDisplayName: people.get(String(s.ownerId)).displayName, enabled: s.enabled,
  })) };
}));
app.post('/api/teams/:id/share', requireAuth, teamApi(async (req, userId) => {
  return teamTransaction(userId, (teams, scripts) => {
    const team = requireTeam(teams, req.params.id, userId);
    const script = scripts.find(s => String(s.id) === String(req.body?.scriptId || ''));
    if (!script) throw teamError(404, 'Script not found');
    if (String(script.ownerId) !== userId && !isAdminId(userId)) throw teamError(403, 'Only the script owner can share it');
    script.teamId = team.id;
    return { success: true };
  }, { writeScripts: true, writeTeams: false });
}));


// Engine chooser shared by /obf and the dashboard Protect forms: the same
// card and description everywhere, plus a hidden <select> that
// keeps the existing form code (modeEl.value) working unchanged.
const OBF_ENGINES = [{id:'kingmor',name:'Kingmor Protection',tag:'OWN ENGINE',note:'Compact native/register hybrid · verified VM fallback'}];
const OBF_ENGINE_DESC = {none:'Loadstring only. Source stays readable to authorized clients. Key/HWID checks and revocation stay enabled.',kingmor:'Kingmor Protection — Kingmor compiler, pooled/encrypted constants, compact compressed image and native hot callbacks. Server-authenticated delivery and revocable runtime sessions; signing secrets stay on the server.'};
function engineCardsHtml(delivery = false) {
  return `<button type="button" class="engine on" data-engine="kingmor" aria-pressed="true"><span class="engine-head"><b>Kingmor Protection</b><span class="new-tag">Kingmor-VM</span></span><span class="engine-note">Polymorphic build · optimized callbacks</span></button>` +
    (delivery ? `<button class="engine" type="button" data-engine="none" aria-pressed="false"><span class="engine-head"><b>No Obfuscate</b><span class="pill">LOADSTRING</span></span><span class="engine-note">Readable source · authorized delivery</span></button>` : '');
}
// Radio-style wiring for any engine card list backed by a hidden <select>.
const ENGINE_PICKER_JS = `
var __kmEnginePaint={};
function wireEnginePicker(listId,selectId,descId,descMap){
  var list=document.getElementById(listId),sel=document.getElementById(selectId),desc=document.getElementById(descId);
  if(!list||!sel)return;
  function paint(){
    var id=sel.value;
    Array.prototype.forEach.call(list.querySelectorAll('.engine'),function(el){
      el.classList.toggle('on',el.dataset.engine===id);el.setAttribute('aria-pressed',String(el.dataset.engine===id));
    });
    if(desc)desc.textContent=(descMap&&descMap[id])||'';
  }
  __kmEnginePaint[listId]=paint;
  Array.prototype.forEach.call(list.querySelectorAll('.engine'),function(el){
    el.addEventListener('click',function(){
      sel.value=el.dataset.engine;paint();
    });
  });
  paint();
}
function repaintEnginePicker(listId){var f=__kmEnginePaint[listId];if(f)f();}
`;

app.get("/obf", requireAuth, (req, res) => {
  const userId = String(req.session.user.id);
  const premium = isPremium(userId);
  const ultra = isUltra(userId);
  const plan = getUserPlan(userId) || "free";
  const limit = obfLimitFor(userId);
  const used = getObfUsed(userId);
  const unlimited = !Number.isFinite(limit);
  const left = unlimited ? Infinity : Math.max(0, limit - used);
  const leftLabel = unlimited ? "∞" : String(left);

  const engineButtons = engineCardsHtml();

  res.send(page({
    req,
    title: "Kingmor Protection",
    active: "obf",
    shell: "app",
    body: `
<main class="wrap app-wrap" style="padding-bottom:60px">
  <div class="app-head">
    <div><span class="overline">WORKSPACE / OBFUSCATOR</span><h1>Kingmor Protection</h1>
      <p>Build with <b>Kingmor Protection</b>: protected code stored encrypted on the server, with authenticated delivery and runtime sessions.</p></div>
    <div class="app-head-stats">
      <div class="stat"><b>${used}/${planQuotaLabel(limit)}</b><span>OBF used</span></div>
      <div class="stat"><b>${leftLabel}</b><span>Remaining</span></div>
      <div class="stat"><b>${PLAN.planBadge(plan)}</b><span>Active plan</span></div>
    </div>
  </div>

  ${left <= 0 ? `<div class="alert" style="margin-bottom:18px">
    <b>OBF quota used up.</b> Free ${OBF_LIMIT.free} · Premium ${OBF_LIMIT.premium} · Ultra ${OBF_LIMIT.ultra} · Super Premium ∞.
    <a class="btn btn-gold btn-sm" href="/redeem">Redeem key</a></div>` : ""}

  <div class="obf-grid">
    <section class="card-panel editor-panel">
      <div class="panel-head"><h2>Source</h2>
        <div class="file-row"><label class="btn btn-ghost btn-sm" for="obfFile">Choose a .lua file</label>
        <input id="obfFile" type="file" accept=".lua,.txt,text/plain"><span id="obfFileName">No file selected</span></div>
      </div>
      <textarea id="obfSource" spellcheck="false" class="code-editor" aria-label="Lua source" placeholder="-- paste your Lua source here"></textarea>
      <div class="editor-foot"><span id="obfSize">0 lines</span><button class="btn btn-ghost btn-sm" type="button" onclick="$('obfSource').value=''">Clear</button></div>
    </section>

    <aside class="obf-side">
      <section class="card-panel">
        <div class="panel-head"><h2>Engine</h2><span class="pill">1 engine</span></div>
        <div class="engine-list" id="engineList">${engineButtons}</div>
        <p id="obfModeDesc" class="engine-desc" aria-live="polite"></p>
      </section>

      <section class="card-panel">
        <div class="panel-head"><h2>Build</h2></div>
        <label class="l" for="obfName">File name</label>
        <input id="obfName" placeholder="script_obf" value="script_obf">
        <input type="hidden" id="obfMacro" value="kingmor">
        <button class="btn btn-gold btn-block" id="obfBtn" onclick="runObf()" style="margin-top:14px" ${left <= 0 ? "disabled" : ""}>
          ${left <= 0 ? "Quota used up" : "Obfuscate &amp; download"}
        </button>
        <p class="hint">${uiIcon("shield")} Online authentication is required. The download contains a loader, not your source or the server signing secret. Anyone holding the loader can run it while enabled; use Dashboard Protect for customer keys and HWID limits.</p>
      </section>
    </aside>
  </div>

  <section class="card-panel" style="margin-top:18px">
    <div class="panel-head"><h2>Your builds</h2><span class="pill" id="buildCount">—</span></div>
    <div class="builds" id="buildList"><div class="empty">Loading builds…</div></div>
    <p class="hint" style="margin-top:12px">${uiIcon("shield")} New builds require server authorization and can be revoked here. Older offline downloads must be rebuilt; they cannot gain auth retroactively. Authentication controls normal delivery and execution; it cannot guarantee resistance to deobfuscation or a modified client.</p>
  </section>
</main>
`,
    script: `
var MAX=${MAX_SOURCE_BYTES};
var PLAN=${JSON.stringify(plan)};
var DESC=${JSON.stringify(OBF_ENGINE_DESC)};
var selected='kingmor';
function setEngine(id){
  var el=document.querySelector('.engine[data-engine="'+id+'"]');
  if(!el)return;
  selected=id;
  document.querySelectorAll('.engine').forEach(function(x){x.classList.toggle('on',x.dataset.engine===id);});
  var d=document.getElementById('obfModeDesc'); if(d)d.textContent=DESC[id]||'';
  return true;
}
document.querySelectorAll('.engine').forEach(function(el){
  el.addEventListener('click',function(){ setEngine(el.dataset.engine); });
});
setEngine(selected);
var src=document.getElementById('obfSource');
function syncSize(){var el=document.getElementById('obfSize');if(!el)return;var v=src.value||'',lines=0;for(var i=0;i<v.length;i++){if(v.charCodeAt(i)===10)lines++;}el.textContent=(v?lines+1:0)+' lines · '+v.length+' characters';}
src.addEventListener('input',syncSize); syncSize();
function readObfFile(input){
  var f=input.files&&input.files[0]; if(!f)return;
  if(f.size>MAX){toast('Maximum '+(MAX/1024/1024)+' MB','err');input.value='';return;}
  document.getElementById('obfFileName').textContent=f.name;
  var r=new FileReader(); r.onload=function(){ src.value=String(r.result||''); syncSize(); }; r.readAsText(f);
}
document.getElementById('obfFile').addEventListener('change',function(){ readObfFile(this); });
async function runObf(){
  var source=src.value;
  if(!source.trim()){toast('Paste or choose a Lua script first','err');return;}
  var name=(document.getElementById('obfName').value||'script_obf').trim().replace(/[^a-zA-Z0-9._-]+/g,'_')||'script_obf';
  var b=document.getElementById('obfBtn'); b.disabled=true; b.textContent='Building…';
  try{
    var r=await fetch('/api/obf',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({source:source,name:name,mode:selected,macro:(document.getElementById('obfMacro')||{}).value||'kingmor'})});
    if(!r.ok){
      var d={}; try{d=await r.json()}catch(e){}
      toast(d.error||('OBF failed ('+r.status+')'),'err');
      setEngine('kingmor');
      b.disabled=false; b.textContent='Obfuscate & download'; return;
    }
    var blob=await r.blob();
    var cd=r.headers.get('Content-Disposition')||'';
    var m=cd.match(/filename="?([^";]+)"?/i);
    var fname=m?m[1]:(name+'.lua');
    var a=document.createElement('a'); a.href=URL.createObjectURL(blob); a.download=fname;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(a.href);
    toast('Build complete · '+(r.headers.get('X-KM-Version')||selected),'ok');
    b.disabled=false; b.textContent='Obfuscate & download';
    loadBuilds();
  }catch(e){ toast('Server error','err'); b.disabled=false; b.textContent='Obfuscate & download'; }
}
async function loadBuilds(){
  var box=document.getElementById('buildList'), count=document.getElementById('buildCount');
  try{
    var r=await fetch('/api/obf/builds',{cache:'no-store'}), d=await r.json();
    if(!r.ok) throw new Error();
    var rows=(d.builds||[]);
    if(count) count.textContent=rows.length+' build';
    if(!rows.length){ box.innerHTML='<div class="empty">No builds yet. Obfuscate your first script.</div>'; return; }
    box.innerHTML='';
    rows.forEach(function(x){
      var row=document.createElement('div'); row.className='build-row';
      var main=document.createElement('div'); main.className='build-main';
      var nm=document.createElement('b'); nm.textContent=x.name||'script_obf'; main.appendChild(nm);
      var meta=document.createElement('span'); meta.className='build-meta';
      meta.textContent=(x.authRequired?'Kingmor Protection · server auth':x.engine==='kingmor'?'Kingmor Protection · older offline file':(x.engine||x.mode).toUpperCase()+' · legacy')+' · '+(x.createdAt?new Date(x.createdAt).toLocaleString():'—');
      main.appendChild(meta);
      row.appendChild(main);
      var state=document.createElement('span');
      state.className='key-state'+(x.revoked?' expired':''); state.textContent=x.revoked?'Revoked':x.authRequired?'Authenticated':x.engine==='kingmor'?'Older offline':'Legacy session';
      row.appendChild(state);
      if(!x.revoked&&(x.authRequired||x.engine!=='kingmor')){
        var btn=document.createElement('button'); btn.className='btn btn-ghost btn-sm'; btn.textContent='Revoke';
        btn.addEventListener('click',async function(){
          btn.disabled=true;
          try{
            var rr=await fetch('/api/obf/builds/'+encodeURIComponent(x.id)+'/revoke',{method:'POST',headers:{'Content-Type':'application/json','X-Kingmor-Workspace':'1'},body:'{}'});
            var dd={}; try{dd=await rr.json()}catch(e){}
            if(!rr.ok){toast(dd.error||'Could not revoke','err');btn.disabled=false;return;}
            toast('Build revoked','ok'); loadBuilds();
          }catch(e){toast('Server error','err');btn.disabled=false;}
        });
        row.appendChild(btn);
      }
      box.appendChild(row);
    });
  }catch(e){
    box.innerHTML='<div class="empty">Build list unavailable.</div>';
  }
}
loadBuilds();
`
  }));
});

// Historical standalone sessions only. New OBF artifacts use the shared
// signed delivery/runtime-lease flow, not this legacy secret/session protocol.
// Existing offline files cannot acquire authentication retroactively.
app.get("/api/obf/session", async (req, res) => {
  res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
  pruneObfSessions();
  const id = String(req.query.b || "").trim().slice(0, 64);
  const hwid = String(req.query.h || "").trim().slice(0, 96);
  if (!/^[a-f0-9]{8,64}$/.test(id)) return res.status(400).json({ ok: false, error: "invalid build" });
  if (!obfSessionAllowed("ip:" + req.ip, 30, 60_000) || !obfSessionAllowed("b:" + id, 60, 60_000)) {
    return res.status(429).json({ ok: false, error: "rate limited" });
  }
  let builds;
  try { builds = readObfBuilds(); } catch { return res.status(503).json({ ok: false, error: "unavailable" }); }
  const entry = builds && typeof builds === "object" ? builds[id] : null;
  if (!entry) return res.status(404).json({ ok: false, error: "unknown build" });
  if (entry.engine === "kingmor" || entry.authRequired === false) return res.status(410).json({ok:false,error:"Obf Kingmor builds are offline and do not use runtime sessions"});
  if (entry.revoked) return res.status(403).json({ ok: false, error: "build revoked" });
  // Enforce the historical paid-only entitlement for already-issued builds.
  if (entry.engine === "xking" && !legacyPaidObfPlan(getUserPlan(String(entry.owner || "")))) {
    return res.status(403).json({ ok: false, error: "xkingmor requires premium, ultra or super premium" });
  }
  const token = crypto.randomBytes(18).toString("hex");
  const exp = Date.now() + OBF_SESSION_TTL_MS;
  obfSessions.set(token, { build: id, hwid, exp });
  // Record usage without storing the device identifier in clear.
  entry.lastSeen = new Date().toISOString();
  entry.uses = (Number(entry.uses) || 0) + 1;
  if (hwid && hwid !== "unknown") {
    entry.devices = Array.isArray(entry.devices) ? entry.devices : [];
    const tag = crypto.createHash("sha256").update(hwid).digest("hex").slice(0, 12);
    if (!entry.devices.includes(tag) && entry.devices.length < 20) entry.devices.push(tag);
  }
  builds[id] = entry;
  Promise.resolve(writeObfBuilds(builds)).catch(() => {});
  return res.json({ ok: true, t: token, c: obfDigest(entry.secret, token), exp });
});

app.get("/api/obf/builds", requireAuth, async (req, res) => {
  res.set('Cache-Control','no-store');
  const userId = String(req.session.user.id);
  try {
    const rows = (await pool.query('SELECT build_id,name,created_at,revoked_at FROM obf_artifacts WHERE owner_id=$1 ORDER BY created_at DESC,build_id DESC LIMIT 200', [userId])).rows;
    const all = readObfBuilds();
    const legacy = Object.keys(all).filter(id => String(all[id]?.owner || '') === userId).map(id => ({
      id, mode:all[id].mode || 'legacy',engine:all[id].engine || 'legacy',name:all[id].name || '',
      createdAt:all[id].createdAt || null,revoked:!!all[id].revoked,authRequired:all[id].authRequired === true,
      uses:Number(all[id].uses) || 0,devices:Array.isArray(all[id].devices) ? all[id].devices.length : 0,
    }));
    return res.json({builds:[...rows.map(OBF_ARTIFACTS.publicEntry),...legacy].sort((a,b)=>String(b.createdAt||'').localeCompare(String(a.createdAt||''))).slice(0,200),protectedByKingmor:true});
  } catch { return res.status(503).json({error:'Build history temporarily unavailable. Please retry.'}); }
});

app.post("/api/obf/builds/:id/revoke", requireAuth, requireWorkspaceMutation, async (req, res) => {
  res.set('Cache-Control','no-store');
  const userId = String(req.session.user.id), id = String(req.params.id || '');
  if (!/^[a-f0-9]{8,64}$/.test(id)) return res.status(400).json({error:'Invalid build id'});
  if (OBF_ARTIFACTS.ID.test(id)) {
    try {
      const result = await pool.query('UPDATE obf_artifacts SET revoked_at=COALESCE(revoked_at,NOW()) WHERE build_id=$1 AND owner_id=$2 RETURNING build_id', [id,userId]);
      if (!result.rows.length) return res.status(404).json({error:'Build not found'});
      invalidateScriptDelivery(OBF_ARTIFACTS.scriptId(id));
      return res.json({success:true,revoked:true});
    } catch { return res.status(503).json({error:'Could not save revocation; retry.'}); }
  }
  const all = readObfBuilds(), entry = all[id];
  if (!entry || String(entry.owner || '') !== userId) return res.status(404).json({error:'Build not found'});
  if (entry.engine === 'kingmor' || entry.authRequired === false) return res.status(409).json({error:'This older offline file cannot be revoked remotely. Rebuild it to use server authentication.'});
  entry.revoked = true; entry.revokedAt = new Date().toISOString(); all[id] = entry;
  try { await writeObfBuilds(all); } catch { return res.status(503).json({error:'Could not save; retry'}); }
  for (const [token,sess] of obfSessions) if (sess.build === id) obfSessions.delete(token);
  return res.json({success:true,revoked:true});
});

app.post("/api/obf/migrate-v13", requireAuth, (req, res) => {
  res.status(410).json({error:'The legacy batch migration has been retired. Saved Protect scripts upgrade transactionally from their stored original when loaded; standalone builds must be regenerated with Obf Kingmor.'});
});

app.post("/api/obf", requireAuth, async (req, res) => {
  const userId = String(req.session.user.id);
  const { source, name } = req.body || {};
  const mode = normObfMode(req.body && req.body.mode);
  if (!source || typeof source !== "string" || !source.trim()) {
    return res.status(400).json({ error: "Lua source is required" });
  }
  if (!mode) return res.status(400).json({ error: "Only Obf Kingmor is available; legacy engines have been removed" });
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) {
    return res.status(413).json({ error: `File too large. Maximum ${MAX_SOURCE_BYTES / (1024 * 1024)} MB.` });
  }

  let plan, limit, used;
  try {
    plan = await userPlanCommitted(userId);
    limit = OBF_LIMIT[plan];
    const result = await pool.query("SELECT value FROM app_store WHERE key = $1", ['obf_usage']);
    const usage = result.rows[0]?.value;
    if (!usage || typeof usage !== 'object' || Array.isArray(usage)) throw new Error('OBF usage unavailable');
    used = Number(usage[userId]?.count) || 0;
  } catch { return res.status(503).json({ error: 'OBF quota temporarily unavailable' }); }
  const quotaError = q => res.status(403).json({
    error: `OBF quota reached (${q.used}/${q.limit}). Free ${OBF_LIMIT.free} · Premium ${OBF_LIMIT.premium} · Ultra ${OBF_LIMIT.ultra} · Super Premium unlimited.`,
    used:q.used, limit:q.limit, premium:q.plan !== 'free', plan:q.plan,
  });
  if (used >= limit) return quotaError({ used, limit, plan });

  const runtimeBase = getBaseUrl(req);
  if (!runtimeBase) return res.status(503).json({error:'Authenticated delivery is temporarily unavailable.'});
  const obfId = crypto.randomBytes(32).toString('hex'), artifactScriptId = OBF_ARTIFACTS.scriptId(obfId);
  let out;
  let outMeta = null;
  try {
    // Ignore caller-supplied script/gate IDs. Every download gets its own
    // server-selected identity and compiled live-permit gate.
    const _r1 = await protectScriptIsolated(source, mode, artifactScriptId, req.body.macro, res, {});
    out = _r1.lua;
    outMeta = _r1.meta;
  } catch (e) {
    console.error("Obf Kingmor standalone compilation failed");
    if (replyProtectionResourceError(res, e)) return;
    return res.status(422).json(kingmorCompileResponse(e, 'no weaker fallback was generated and no OBF quota was used'));
  }
  if (!out || !String(out).trim()) {
    return res.status(500).json({ error: "Obfuscation produced empty output" });
  }

  let quota;
  try { quota = await consumeObfQuota(userId, {id:obfId,name:String(name || 'script_obf').slice(0,80),
    source:protectSource(out,artifactScriptId),revision:crypto.randomBytes(16).toString('hex')}); }
  catch { return res.status(503).json({error:'Could not save the authenticated build and quota; no output was delivered.'}); }
  if (!quota.allowed) return quotaError(quota);
  const newCount = quota.used; limit = quota.limit;
  // The download is a cache-safe entry, not the protected payload or a server
  // secret. Every execution must obtain fresh signed grants/parts and a live
  // runtime permit from committed server state. Possession of this random URL
  // permits execution; use Dashboard keys for per-customer licensing/HWID caps.
  out = '-- Kingmor authenticated OBF — network access required\n' + require('./loader-entry')(
    runtimeBase + '/api/loader/' + artifactScriptId + '.lua?__km_boot=1&n=');
  const safe = String(name || "script_obf").replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 80) || "script_obf";
  const filename = safe.endsWith(".lua") ? safe : safe + ".lua";

  console.log(`OBF authenticated build saved (${newCount}/${Number.isFinite(limit) ? limit : "unlimited"})`);

  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.setHeader("X-KM-Version", String((outMeta && outMeta.version) || ""));
  res.setHeader("X-KM-Engine", String((outMeta && outMeta.engine) || ""));
  res.setHeader("X-KM-Macro", String((outMeta && outMeta.macro) || ""));
  res.setHeader("X-KM-Build", String((outMeta && outMeta.build) || ""));
  res.setHeader("X-Obf-Used", String(newCount));
  res.setHeader("X-Obf-Limit", Number.isFinite(limit) ? String(limit) : "unlimited");
  res.setHeader("X-Obf-Build", obfId);
  res.setHeader("X-Obf-Auth", "server-session-v1");
  return res.send(out);
});

app.get("/api/tag", (req, res) => {
  const info = KINGMOR.decodeTag(req.query.t);
  if (!info) return res.status(400).json({ error: "Invalid tag" });
  return res.json({ ok: true, version: info.v, engine: info.e, macro: info.m, build: info.b, at: info.t, note: info.n || null });
});

app.get('/setup', requireAuth, (req, res) => {
  const bot = String(req.session.selectedBot || '');
  const body=`<main class="wrap" style="padding-bottom:80px" id="setup-wizard" data-selected-bot="${escapeHtml(bot)}">
    <div class="page-head"><span class="overline">GET STARTED / BOT SETUP</span><h1>Set up your bot.</h1><p>Follow these steps, then test the panel in Discord. You do not need to share a bot token with the dashboard.</p></div>
    <div class="guide-grid"><div class="step-list">
      <article class="guide-step"><div class="guide-step-head"><span class="step-num">01</span><h2>Connect Discord</h2></div><p>Allow your server list so the picker can check which bots are in your servers. Reconnect after joining or creating a server.</p><a class="btn btn-ghost btn-sm" href="/auth/discord?scan=1">Refresh server list</a></article>
      <article class="guide-step"><div class="guide-step-head"><span class="step-num">02</span><h2>Connect your bot</h2></div><p>The picker detects bots already in your server and continues automatically. Invite only if one is missing; new invites require Manage Server. Command registration and data sync can finish separately.</p><a class="btn btn-gold btn-sm" href="/select-bot">Open bot picker</a><p id="setup-status" aria-live="polite">Checking selected bot…</p></article>
      <article class="guide-step"><div class="guide-step-head"><span class="step-num">03</span><h2>Protect a script</h2></div><p>Upload your Lua source in the dashboard. Obf Kingmor is available on every plan; unsupported syntax is reported rather than silently downgraded.</p><a class="btn btn-ghost btn-sm" href="/dashboard">Open dashboard</a></article>
      <article class="guide-step"><div class="guide-step-head"><span class="step-num">04</span><h2>Create and test a panel</h2></div><p>In the script’s own Discord server, run <code>/setuppanel</code>. Your own new uploads appear automatically—no bind command needed. Ownership is checked when you choose a script; its first server association is saved with the panel. Scripts already linked elsewhere are not moved. Delegated staff only see scripts already assigned to this server. Use Next for more than 25 choices or search by name with the optional <code>script</code> option. Then use <code>/genkey</code> or <code>/whitelist</code>. Delegate staff with <code>/manager role role:@Role</code>; they only manage that owner’s scripts linked here. Test Redeem Key and Get Script. If a step fails, run <code>/panelcheck</code> &mdash; it reports whether the bot can reach the website, whether API_SECRET matches, whether its data is loaded, and whether the channel allows panel embeds.</p><a class="btn btn-ghost btn-sm" href="/guide">Read troubleshooting</a></article>
    </div><aside class="guide-aside"><div class="box"><span class="overline">BOT HEALTH</span><h3>Check before sharing.</h3><p>Heartbeat and command registration do not prove Discord permissions or every button works. Test a real panel after setup.</p></div><div class="box"><span class="overline">DISCORD BOT VERIFICATION</span><h3>Privacy &amp; Terms URLs.</h3><p>Need to verify your Discord bot in the Discord Developer Portal? Copy the official Privacy Policy and Terms of Service links below.</p><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:16px"><a class="btn btn-ghost btn-sm" href="/privacy">Privacy Policy</a><a class="btn btn-ghost btn-sm" href="/terms">Terms of Service</a></div></div></aside></div></main>`;
  const script=`
(async function(){var out=document.getElementById('setup-status'),id=document.getElementById('setup-wizard').dataset.selectedBot;if(!id){out.textContent='No bot selected yet.';return;}
 try{var r=await fetch('/api/bot-stats',{cache:'no-store'}),d=await r.json();if(!r.ok)throw new Error();var entry=(d.stats||{})[id];if(!entry){out.textContent='Selected bot status unavailable.';return;}var matches=(entry.matches||[]).filter(function(m){return m.available;});
 out.textContent=d.needsDiscordGuilds?'Reconnect Discord to check the selected bot in your servers.':'Selected bot: '+entry.state+' · '+matches.length+' matching server(s).';
 }catch(e){out.textContent='Bot scan unavailable; try the picker again.';}})();`;
  res.send(page({req,title:'Kingmor — Bot setup',active:'setup',body,script,shell:'app'}));
});

app.get('/analytics', requireAuth, (req, res) => {
  const body=`<main class="wrap" style="padding-bottom:80px"><div class="page-head"><span class="overline">WORKSPACE / INSIGHTS</span><h1>Activity.</h1><p>Approximate authorization and workspace activity, without raw keys, HWIDs, tokens, source, or IP addresses.</p></div>
    <div class="alert gold">Free shows today; Premium shows 30 days and an audit list; Ultra and Super Premium show 90 days. Authorization checks are not proof that a script executed successfully. Events can be missed during outages.</div>
    <div class="h-row"><h2>Daily counters</h2><div class="ln"></div><a class="btn btn-ghost btn-sm" href="/dashboard">Dashboard</a></div><div class="key-table-wrap box"><table class="key-table"><thead><tr><th>Date</th><th>Script ID</th><th>Activity</th><th>Count</th></tr></thead><tbody id="metrics-rows"></tbody></table></div>
    <div class="h-row"><h2>Recent audit</h2><div class="ln"></div></div><div class="key-table-wrap box"><table class="key-table"><thead><tr><th>Time</th><th>Script ID</th><th>Activity</th><th>Actor</th></tr></thead><tbody id="audit-rows"></tbody></table></div></main>`;
  const script=`
function analyticsRow(target,values){var tr=document.createElement('tr'),labels=target.id==='metrics-rows'?['Date','Script ID','Activity','Count']:['Time','Script ID','Activity','Actor'];values.forEach(function(v,i){var td=document.createElement('td');td.dataset.label=labels[i];td.textContent=v;tr.appendChild(td);});target.appendChild(tr);}
(async function(){try{var r=await fetch('/api/analytics',{cache:'no-store'}),d=await r.json();if(!r.ok){toast(d.error||'Analytics unavailable','err');return;}var m=document.getElementById('metrics-rows'),a=document.getElementById('audit-rows');
 d.metrics.forEach(function(v){analyticsRow(m,[new Date(v.day).toLocaleDateString(),v.scriptId||'Workspace',v.action,String(v.count)]);});
 d.audit.forEach(function(v){analyticsRow(a,[new Date(v.at).toLocaleString(),v.scriptId||'Workspace',v.action,v.actor]);});
 if(!d.metrics.length)analyticsRow(m,['—','—','No activity yet','0']);if(!d.audit.length)analyticsRow(a,['—','—',d.plan==='free'?'Audit requires Premium':'No audited activity yet','—']);
 }catch(e){toast('Analytics unavailable','err');}})();`;
  res.send(page({req,title:'Kingmor — Activity',active:'analytics',body,script,shell:'app'}));
});

app.get('/developer', requireAuth, (req, res) => {
  const body = `<main class="wrap" style="padding-bottom:80px"><div class="page-head"><span class="overline">WORKSPACE / DEVELOPER</span><h1>Developer API.</h1><p>Create a scoped token for your own scripts. Premium includes one active token; Ultra includes five; Super Premium has no commercial token-count cap.</p></div>
    <div class="alert gold">The token is shown once. Never place it in a loader, public repository, browser app, or Discord message. Use it only from a trusted server.</div>
    <div class="form stack-form"><label class="l" for="dev-label">Token name</label><input id="dev-label" maxlength="60" placeholder="Production integration">
      <label class="l" for="dev-days">Expires in days (Premium max 90, Ultra / Super Premium max 365)</label><input id="dev-days" type="number" min="1" max="365" value="30">
      <div><label><input class="dev-scope" type="checkbox" value="scripts:read" style="width:auto"> scripts:read</label> &nbsp;
      <label><input class="dev-scope" type="checkbox" value="keys:read" style="width:auto"> keys:read</label> &nbsp;
      <label><input class="dev-scope" type="checkbox" value="keys:write" style="width:auto"> keys:write</label></div>
      <button class="btn btn-gold" id="dev-create">Create token</button><pre class="code" id="dev-new-token" hidden></pre></div>
    <div class="h-row"><h2>Your tokens</h2><div class="ln"></div><a class="btn btn-ghost btn-sm" href="/dashboard">Dashboard</a></div><div id="dev-tokens" class="scripts"></div>
    <div class="h-row"><h2>Endpoints</h2><div class="ln"></div></div>
    <p style="color:var(--mute)">Send <code>Authorization: Bearer &lt;token&gt;</code>. Keys are returned only when created; list responses contain references rather than raw keys.</p>
    <div class="code">GET /api/v1/scripts  [scripts:read]\nGET /api/v1/scripts/:id/keys  [keys:read]\nPOST /api/v1/scripts/:id/keys  [keys:write; JSON: amount, days]\nDELETE /api/v1/scripts/:id/keys/:ref  [keys:write]</div></main>`;
  const script = `
async function devLoad(){try{var r=await fetch('/api/developer/tokens',{cache:'no-store'}),d=await r.json(),list=document.getElementById('dev-tokens');if(!r.ok)throw new Error(d.error);list.textContent='';
  if(!d.tokens.length){var empty=document.createElement('div');empty.className='empty';empty.textContent='No tokens yet.';list.appendChild(empty);}
  d.tokens.forEach(function(t){var card=document.createElement('div');card.className='box';card.style.padding='18px';var h=document.createElement('b');h.textContent=t.label;card.appendChild(h);var p=document.createElement('p');p.style.color='var(--mute)';p.textContent=t.scopes.join(', ')+' · '+(t.revokedAt?'Revoked':'Expires '+new Date(t.expiresAt).toLocaleDateString());card.appendChild(p);
  if(!t.revokedAt){var b=document.createElement('button');b.className='btn btn-ghost btn-sm';b.style.marginTop='10px';b.textContent='Revoke';b.onclick=async function(){if(!confirm('Revoke this token?'))return;try{var r=await fetch('/api/developer/tokens/'+encodeURIComponent(t.id),{method:'DELETE'});if(!r.ok)throw new Error();await devLoad();}catch(e){toast('Could not revoke token','err');}};card.appendChild(b);}list.appendChild(card);});
  }catch(e){toast('Could not load tokens','err');}}
document.getElementById('dev-create').onclick=async function(){var b=this,scopes=Array.from(document.querySelectorAll('.dev-scope:checked')).map(function(x){return x.value;});b.disabled=true;
 try{var r=await fetch('/api/developer/tokens',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({label:document.getElementById('dev-label').value,days:Number(document.getElementById('dev-days').value),scopes:scopes})}),d=await r.json();if(!r.ok){toast(d.error||'Could not create token','err');return;}var out=document.getElementById('dev-new-token');out.textContent='Copy now; it will not be shown again:\\n'+d.token;out.hidden=false;await devLoad();}catch(e){toast('Could not create token','err');}finally{b.disabled=false;}};
devLoad();`;
  res.send(page({ req, title:'Kingmor — Developer API', active:'developer', body, script, shell:'app' }));
});

app.get("/projects", requireAuth, (req, res) => {
  const body = `<main class="wrap" style="padding-bottom:80px"><div class="page-head"><span class="overline">WORKSPACE / PROJECTS</span><h1>Project hub.</h1><p>Organize your scripts. Every paid plan can issue one key for all scripts in a project.</p></div>
    <div class="alert gold">A project key covers the scripts in the project when it is created. Adding or removing scripts later does not change previously issued keys; revoke them explicitly if needed.</div>
    <div class="form stack-form"><label class="l" for="project-name">New project</label><input id="project-name" maxlength="60" placeholder="Project name"><button class="btn btn-gold" id="project-create">Create project</button><pre class="code" id="project-new-keys" hidden></pre></div>
    <div class="h-row"><h2>Your projects</h2><div class="ln"></div><a class="btn btn-ghost btn-sm" href="/dashboard">Dashboard</a></div><div id="projects-list" class="scripts"></div></main>`;
  const script = `
async function projectRequest(url,method,body){var opt={method:method,cache:'no-store'};if(body){opt.headers={'Content-Type':'application/json'};opt.body=JSON.stringify(body);}var r=await fetch(url,opt),d=await r.json();if(!r.ok)throw new Error(d.error||'Project action failed');return d;}
function projectButton(title,fn){var b=document.createElement('button');b.type='button';b.className='btn btn-ghost btn-sm';b.textContent=title;b.onclick=fn;return b;}
async function projectAction(fn){try{await fn();await loadProjects();}catch(e){toast(e.message||'Project action failed','err');}}
async function loadProjects(){
  try{var both=await Promise.all([projectRequest('/api/projects','GET'),projectRequest('/api/scripts','GET')]);var data=both[0],scripts=both[1],list=document.getElementById('projects-list');list.textContent='';
    if(!data.projects.length){var empty=document.createElement('div');empty.className='empty';empty.textContent='No projects yet.';list.appendChild(empty);}
    data.projects.forEach(function(p){var card=document.createElement('article');card.className='box';card.style.padding='20px';
      var title=document.createElement('h3');title.textContent=p.name;card.appendChild(title);
      var sub=document.createElement('p');sub.style.color='var(--mute)';sub.textContent=p.scripts.length+' script(s)';card.appendChild(sub);
      p.scripts.forEach(function(s){var row=document.createElement('div');row.style.marginTop='10px';var name=document.createElement('span');name.textContent=s.name+' ';row.appendChild(name);row.appendChild(projectButton('Remove',function(){if(confirm('Remove this script from the project? Existing keys stay valid.'))projectAction(function(){return projectRequest('/api/projects/'+encodeURIComponent(p.id)+'/scripts/'+encodeURIComponent(s.id),'DELETE');});}));card.appendChild(row);});
      var select=document.createElement('select');select.style.marginTop='14px';scripts.filter(function(s){return !p.scripts.some(function(m){return m.id===s.id;});}).forEach(function(s){var o=document.createElement('option');o.value=s.id;o.textContent=s.name;select.appendChild(o);});card.appendChild(select);
      var actions=document.createElement('div');actions.style.cssText='display:flex;gap:8px;flex-wrap:wrap;margin-top:12px';
      actions.appendChild(projectButton('Add script',function(){if(!select.value){toast('No scripts to add','err');return;}projectAction(function(){return projectRequest('/api/projects/'+encodeURIComponent(p.id)+'/scripts','POST',{scriptId:select.value});});}));
      actions.appendChild(projectButton('Create project key',function(){if(data.plan==='free'){toast('Project keys require Premium, Ultra or Super Premium','err');return;}var days=prompt('Duration in days (0 is lifetime)','0');if(days===null)return;var amount=prompt('How many keys? (1–50)','1');if(amount===null)return;projectAction(async function(){var d=await projectRequest('/api/projects/'+encodeURIComponent(p.id)+'/keys','POST',{days:Number(days),amount:Number(amount)});var out=document.getElementById('project-new-keys');out.textContent='Keep these keys private. Each covers '+d.scriptCount+' script(s):\\n'+d.keys.join('\\n');out.hidden=false;});}));
      actions.appendChild(projectButton('Delete project',function(){if(confirm('Delete this project? Scripts and previously issued keys remain.'))projectAction(function(){return projectRequest('/api/projects/'+encodeURIComponent(p.id),'DELETE');});}));card.appendChild(actions);list.appendChild(card);
    });
  }catch(e){toast('Could not load projects','err');}
}
document.getElementById('project-create').onclick=function(){var name=document.getElementById('project-name').value.trim();if(!name)return;projectAction(async function(){await projectRequest('/api/projects','POST',{name:name});document.getElementById('project-name').value='';});};
loadProjects();`;
  res.send(page({ req, title: "Kingmor — Projects", active: "projects", body, script, shell: "app" }));
});

app.get("/manage-keys/:id", requireAuth, async (req, res) => {
  let script;
  try { script = await ownedScriptCommitted(String(req.session.user.id), String(req.params.id)); }
  catch { return res.status(503).send("Keys temporarily unavailable"); }
  if (!script) return res.status(404).send("Script not found");
  const endpoint = '/api/owner/keys/' + encodeURIComponent(String(script.id));
  const body = `<main class="wrap" style="padding-bottom:80px" id="keys-app" data-endpoint="${escapeHtml(endpoint)}">
    <div class="page-head"><span class="overline">OWNER / ACCESS</span><h1>Manage keys.</h1><p>${escapeHtml(script.name)} · Keys are hidden until you choose Reveal.</p></div>
    <div class="form stack-form"><label class="l" for="key-days">Duration in days (0 for lifetime)</label><input id="key-days" type="number" min="0" max="3650" value="0">
    <label class="l" for="key-amount">Amount (Free 1, paid plans up to 50 per request)</label><input id="key-amount" type="number" min="1" max="50" value="1">
    <button class="btn btn-gold" id="make-keys" type="button">Create keys</button><pre class="code" id="created-keys" hidden></pre></div>
    <div class="h-row"><h2>Issued keys</h2><div class="ln"></div><a class="btn btn-ghost btn-sm" href="/dashboard">Dashboard</a></div>
    <div class="key-table-wrap box"><table class="key-table"><thead><tr><th>Key</th><th>Buyer</th><th>Status</th><th>Devices</th><th>Actions</th></tr></thead><tbody id="owner-key-rows"></tbody></table></div></main>`;
  const scriptJs = `
var keysBase=document.getElementById('keys-app').dataset.endpoint;
function keyButton(label,action){var b=document.createElement('button');b.className='btn btn-ghost btn-sm';b.type='button';b.textContent=label;b.onclick=action;return b;}
async function keyAction(ref,action){
  if(action!=='reveal'&&!confirm(action==='reset'?'Reset devices for this key?':'Revoke this key permanently?'))return;
  try{var r=await fetch(keysBase+'/'+encodeURIComponent(ref)+(action==='reveal'?'/reveal':action==='reset'?'/reset':''),{method:action==='reveal'?'GET':action==='reset'?'POST':'DELETE',cache:'no-store'});var d=await r.json();
    if(!r.ok){toast(d.error||'Action failed','err');return;}
    if(action==='reveal')prompt('Keep this key private:',d.key);else{toast('Done','ok');await loadOwnerKeys();}
  }catch(e){toast('Action failed','err');}
}
async function loadOwnerKeys(){
  try{var r=await fetch(keysBase,{cache:'no-store'}),d=await r.json();if(!r.ok){toast(d.error||'Could not load keys','err');return;}
    document.getElementById('key-amount').max=String(d.maxCreate);
    var rows=document.getElementById('owner-key-rows');rows.textContent='';
    d.keys.forEach(function(k){var tr=document.createElement('tr');
      [k.hint,k.username||k.userId||'Unclaimed',k.expired?'Expired':(k.expiry?'Until '+new Date(k.expiry).toLocaleDateString():'Lifetime'),String(k.devices)+' / '+String(k.maxHwid)].forEach(function(s,i){var td=document.createElement('td');td.dataset.label=['Key','Buyer','Status','Devices'][i];td.textContent=s;tr.appendChild(td);});
      var actions=document.createElement('td');actions.dataset.label='Actions';actions.className='owner-key-actions';['reveal','reset','revoke'].forEach(function(a){actions.appendChild(keyButton(a[0].toUpperCase()+a.slice(1),function(){keyAction(k.ref,a);}));});tr.appendChild(actions);rows.appendChild(tr);
    });
    if(!d.keys.length){var tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=5;td.textContent='No keys yet.';tr.appendChild(td);rows.appendChild(tr);}
  }catch(e){toast('Could not load keys','err');}
}
document.getElementById('make-keys').onclick=async function(){
  var b=this;b.disabled=true;try{var r=await fetch(keysBase,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({days:Number(document.getElementById('key-days').value),amount:Number(document.getElementById('key-amount').value)})});var d=await r.json();
    if(!r.ok){toast(d.error||'Could not create keys','err');return;}var out=document.getElementById('created-keys');out.textContent='New keys — keep private:\\n'+d.keys.join('\\n');out.hidden=false;await loadOwnerKeys();
  }catch(e){toast('Could not create keys','err');}finally{b.disabled=false;}
};
loadOwnerKeys();`;
  res.send(page({ req, title: "Kingmor — Manage keys", active: "dashboard", body, script: scriptJs, shell: "app" }));
});

// ==================== DISCORD JOIN GATE ====================
app.get("/discord-join", requireAuth, (req, res) => {
  const user = req.session.user;
  const avatar = user.avatar
    ? `<img class="prof-avatar" src="${escapeHtml(user.avatar)}" alt="">`
    : `<span class="prof-avatar prof-initial">${escapeHtml(String(user.username || "K").slice(0, 1).toUpperCase())}</span>`;
  res.send(`<!doctype html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Join Discord — Kingmor</title>${FAVICON}${FONTS}<style>${CSS}</style></head>
<body><main class="wrap app-wrap">
  <div class="app-head"><div><span class="overline">Join our Discord</span><h1>Join the Kingmor Discord server</h1><p>To use the Kingmor workspace, you must be a member of our official Discord server.</p></div></div>
  <section class="card-panel" style="max-width:480px;margin:24px auto">
    <div class="panel-head"><h2>Discord Membership Required</h2></div>
    ${avatar}
    <div class="prof-kv" style="margin-top:12px"><span class="prof-kv-k" data-i18n="Account">Account</span><span class="prof-kv-v">${escapeHtml(user.username || "Unknown")}</span></div>
    <p class="prof-hint">Join the server at <a href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer" style="color:var(--gold);font-weight:600">discord.gg/YBTvkmyfr</a>.</p>
    <div class="discord-join-step">
      <b>Step 1</b><p>Join the Kingmor Discord server using the link above.</p>
    </div>
    <div class="discord-join-step">
      <b>Step 2</b><p>Click below to verify your membership. The main bot will scan whether you are in the server.</p>
    </div>
    <button id="verifyBtn" class="btn btn-gold btn-block" style="margin-top:12px">Verify Discord Membership</button>
    <div id="verifyMsg" style="margin-top:10px;font-size:12px;text-align:center;min-height:20px"></div>
    <hr style="margin:18px 0;border:none;border-top:1px solid var(--line2)">
    <form method="POST" action="/api/discord-join" style="margin-top:10px"><button class="btn btn-ghost btn-block" type="submit">Confirm manually (skip auto-scan)</button></form>
    <div class="discord-join-step">
      <b>After you verify</b><p>You can also join our second Discord server at <a href="${SECOND_DISCORD_INVITE}" target="_blank" rel="noopener noreferrer" style="color:var(--gold);font-weight:600">discord.gg/Q5gc4WTpt</a>. Joining it is optional, skip it if you do not want to.</p>
    </div>
    <script>
      document.getElementById("verifyBtn").addEventListener("click", async () => {
        const btn = document.getElementById("verifyBtn");
        const msg = document.getElementById("verifyMsg");
        btn.disabled = true;
        btn.textContent = "Scanning…";
        try {
          const r = await fetch("/api/discord-verify", { method: "GET", credentials: "include" });
          const data = await r.json();
          if (r.ok && data.success) {
            msg.style.color = "var(--ok)";
            msg.textContent = "Verified! Redirecting…";
            setTimeout(() => { location.href = data.redirect || "/dashboard"; }, 600);
          } else {
            msg.style.color = "var(--bad)";
            msg.textContent = data.error || "Verification failed.";
            btn.disabled = false;
            btn.textContent = "Verify Discord Membership";
          }
        } catch (err) {
          msg.style.color = "var(--bad)";
          msg.textContent = "Verification error. Try manual confirm.";
          btn.disabled = false;
          btn.textContent = "Verify Discord Membership";
        }
      });
    </script>
  </section>
  <div style="text-align:center;margin-top:24px"><a class="text-link" href="/auth/discord">Sign out</a> · <a class="text-link" href="${DISCORD_INVITE}" target="_blank" rel="noopener noreferrer">Open Discord invite</a></div>
</main></body></html>`);
});

app.post("/api/discord-join", requireAuth, async (req, res) => {
  // Manual confirmation: verify via Discord bot API before granting access
  const verified = await verifyDiscordMembership(req.session.user.id);
  if (!verified) {
    return res.status(403).json({ error: "You are not a member of the Kingmor Discord server. Please join first." });
  }
  req.session.discordJoined = true;
  req.session.discordJoinedGuildId = KINGMOR_GUILD_ID;
  await saveSession(req);
  res.json({ success: true, redirect: "/dashboard" });
});

app.get("/api/discord-verify", requireAuth, async (req, res) => {
  // Auto-verify: bot checks if the user is in the Kingmor Discord server
  const verified = await verifyDiscordMembership(req.session.user.id);
  if (verified) {
    req.session.discordJoined = true;
    req.session.discordJoinedGuildId = KINGMOR_GUILD_ID;
    await saveSession(req);
    return res.json({ success: true, redirect: "/dashboard" });
  }
  res.status(403).json({ error: "Not a member of the Kingmor Discord server." });
});

/**
 * Verifies Discord guild membership using the unnumbered main bot token via Discord REST API.
 * Returns true if the user is a member of KINGMOR_GUILD_ID.
 */
async function verifyDiscordMembership(userId) {
  if (!BOT_TOKEN || !KINGMOR_GUILD_ID) return false;
  try {
    const memberRes = await axios.get(
      `https://discord.com/api/v10/guilds/${encodeURIComponent(KINGMOR_GUILD_ID)}/members/${encodeURIComponent(String(userId))}`,
      { headers: { Authorization: `Bot ${BOT_TOKEN}` }, timeout: 8000 }
    );
    return memberRes.status === 200 && !!memberRes.data;
  } catch (err) {
    // 404 = not a member; other errors = treat as not verified
    return false;
  }
}

// Apply Discord join gate to all page routes (not API/auth/static)
// The requireAuth middleware already redirects to /discord-join when needed,
app.get("/dashboard", requireAuth, (req, res) => {
  const db = readDB();
  const user = req.session.user;
  const userId = String(user.id);
  const base = getBaseUrl(req);
  const scripts = db.filter((s) => String(s.ownerId) === userId);
  const totalKeys = readKeys().filter((k) => k.createdBy === userId).length;
  const premium = isPremium(userId);
  const pdata = readPremium()[userId] || null;
  const limit = scriptLimitFor(userId);
  const reached = scripts.length >= limit;
  const pct = Math.min(100, Math.round((scripts.length / limit) * 100));
  const planName = planLabel(userId);
  const planText = premium
    ? (pdata && pdata.expiry ? `${planName} · until ${fmtDate(pdata.expiry)}` : `${planName} · lifetime`)
    : "Free plan";

  const botConfig = readBotConfig();
  const cards = scripts.map((s) => {
    const loaderUrl = `${base}/api/loader/${s.id}.lua`;
    const loaderCode = require('./loader-command')(loaderUrl);
    const upd = s.updatedAt ? fmtDate(s.updatedAt) : "-";
    // Presentation only. A verified owner's first panel selection associates
    // a new upload automatically; neither a bot choice nor a page view binds.
    const guildId = GUILD_SCOPE.guildForScript(s, botConfig);

    const discordNote = guildId
      ? `Linked server ID: ${escapeHtml(guildId)}. This script appears in /setuppanel only there, for you or staff you delegated. It cannot be moved to another server by a picker.`
      : 'Ready for Discord. Sign in with this same account and choose your script in /setuppanel. We verify your ownership and create the first server association automatically—no bind command needed.';
    return `
<article class="sc" data-script-name="${escapeHtml(String(s.name || '').toLowerCase())}">
  <div class="sc-header"><span class="sc-ic" aria-hidden="true">.lua</span>
    <button class="dots" onclick="toggleMenu('${s.id}')" aria-label="Actions for ${escapeHtml(s.name)}" aria-expanded="false" aria-controls="menu-${s.id}">${uiIcon('more')}</button></div>
  <div class="sc-info"><a class="sc-name" href="/manage-keys/${encodeURIComponent(s.id)}">${escapeHtml(s.name)}</a>
    <div class="sc-up">${escapeHtml(s.id)} · ${escapeHtml(upd)}</div></div>
  <details class="script-discord" data-discord-link="${guildId ? 'linked' : 'unassigned'}">
    <summary>Discord: ${guildId ? 'server linked' : 'ready for setup'}</summary>
    <p>${discordNote}</p>
    <div class="script-link-actions"><button class="btn btn-ghost btn-sm" type="button" onclick="copyText(${escapeHtml(JSON.stringify(s.id))})">Copy script ID</button>
      <a class="text-link" href="/setup">Panel setup</a></div>
  </details>
  <div class="sc-footer"><span class="sc-st ${s.enabled ? 'on' : 'off'}">${s.enabled ? 'Active' : 'Disabled'}</span>
    <span class="script-mode">${isPlainDelivery(s) ? 'Loadstring' : 'Kingmor Protection'}</span>
    <button class="btn btn-ghost btn-sm" onclick="copyText(${escapeHtml(JSON.stringify(loaderCode))})" data-i18n="Copy loader">Copy loader</button></div>
  <div class="menu" id="menu-${s.id}">
    <button onclick="openEdit('${s.id}')" data-i18n="Edit source">Edit source</button>
    <button onclick="openVersions('${s.id}')" data-i18n="Version history">Version history</button>
    <button type="button" data-transfer-script="${escapeHtml(s.id)}" data-transfer-name="${escapeHtml(s.name)}" data-i18n="Transfer script">Transfer script</button>
    <a href="/backups">Save source backup</a>
    <a href="/manage-keys/${encodeURIComponent(s.id)}" data-i18n="Manage keys">Manage keys</a>
    <button onclick="copyText(${escapeHtml(JSON.stringify(loaderCode))})" data-i18n="Copy loader">Copy loader</button>
    <button onclick="window.open(${escapeHtml(JSON.stringify(loaderUrl))},'_blank')">Open loader page</button>
    <a href="/api/scripts/${s.id}/keys/export" style="display:block;padding:8px 12px;color:inherit;text-decoration:none">Export keys (CSV)</a>
    <button onclick="toggleScript('${s.id}')">${s.enabled ? "Disable" : "Enable"}</button>
    <button class="del" onclick="deleteScript('${s.id}')" data-i18n="Delete">Delete</button>
  </div>
</article>`;
  }).join("");

  const limitAlert = reached
    ? `<div class="alert ${premium ? "" : "gold"}"><span>${premium
        ? `You're using all ${limit} Premium script slots. Delete a script to upload another.`
        : `You're using ${scripts.length}/${limit} free script slots. Redeem a Premium key to get ${SCRIPT_LIMIT.premium}.`}</span>${premium ? "" : `<a class="btn btn-gold btn-sm" href="/redeem">Redeem key</a>`}</div>`
    : "";

  const protectedScripts = scripts.filter(s => s.enabled && !isPlainDelivery(s)).length;
  const activityRows = scripts.length ? scripts.map(s => `<tr>
    <td><a class="cc-script-name" href="/manage-keys/${encodeURIComponent(s.id)}">${escapeHtml(s.name)}</a><small>${escapeHtml(s.id)}</small></td>
    <td><b data-run-script="${escapeHtml(s.id)}">0</b><small>runs / min</small></td>
    <td>${escapeHtml(s.updatedAt ? fmtDate(s.updatedAt) : '—')}</td>
    <td><span class="cc-status${s.enabled ? ' is-on' : ''}"><i></i>${s.enabled ? (isPlainDelivery(s) ? 'Active' : 'Protected') : 'Disabled'}</span></td>
  </tr>`).join('') : `<tr><td colspan="4" class="cc-empty">No scripts yet. Create your first one to see activity here.</td></tr>`;
  const selectedBot = getBotCatalog().find(bot => bot.id === String(req.session.selectedBot || PRIMARY_BOT_ID)) || getBotCatalog()[0];
  const body = `
<main class="wrap cc-main">
  <section class="cc-welcome">
    <div><span class="cc-eyebrow">WORKSPACE OVERVIEW</span><h1>Good morning, ${escapeHtml(user.globalName || user.username || 'creator')}.</h1>
      <p>Your script network is steady. Here's what's moving.</p></div>
    <button class="btn btn-gold cc-create" type="button" onclick="showComposer()">+ New script</button>
  </section>
  ${limitAlert}
  <div class="stats cc-stats" aria-label="Workspace summary">
    <div class="stat cc-stat cc-stat-live"><span class="cc-stat-icon">${uiIcon('bolt')}</span><b><span id="scriptRunsMinute" aria-live="polite">0</span><small> / min</small></b><span>Successful script runs</span><small class="cc-stat-note">Rolling last 60 seconds</small></div>
    <div class="stat cc-stat"><span class="cc-stat-icon">${uiIcon('shield')}</span><b>${protectedScripts.toLocaleString('en-US')}</b><span>Protected scripts</span><small class="cc-stat-note">Currently enabled</small></div>
    <div class="stat cc-stat"><span class="cc-stat-icon">${uiIcon('key')}</span><b>${totalKeys.toLocaleString('en-US')}</b><span>Access keys created</span><small class="cc-stat-note">For your scripts</small></div>
  </div>
  <div class="cc-main-grid">
    <section class="card-panel cc-chart" aria-label="Script runs per minute">
      <div class="cc-panel-head"><div><h2>Script runs per minute</h2><p>Successful authorizations across the last 60 seconds</p></div><span class="cc-live-label"><i></i>Live</span></div>
      <div class="cc-chart-total"><b id="chartRunsMinute">0</b><small>runs / min</small></div>
      <svg class="cc-wave" viewBox="0 0 600 160" preserveAspectRatio="none" role="img" aria-label="Live script run activity over the last minute"><defs><linearGradient id="cc-wave-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="var(--accent)" stop-opacity=".24"/><stop offset="1" stop-color="var(--accent)" stop-opacity="0"/></linearGradient></defs><path class="cc-wave-area" d="M10 145 L590 145 L590 145 Z"/><path class="cc-wave-line" d="M10 145 L590 145"/><circle class="cc-wave-point" cx="590" cy="145" r="4"/></svg>
      <div class="cc-chart-ticks"><span>−60 sec</span><span>−40 sec</span><span>−20 sec</span><span>Now</span></div>
    </section>
    <aside class="card-panel cc-globe" aria-label="Kingmor network reach"><div class="cc-panel-head"><div><h2>Global reach</h2><p>Protection for every release</p></div><span class="cc-globe-label">KINGMOR</span></div>
      <div class="cc-globe-stage"><i class="cc-orbit cc-orbit-one"></i><i class="cc-orbit cc-orbit-two"></i><div class="cc-planet"><svg viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="43"/><ellipse cx="60" cy="60" rx="20" ry="43"/><path d="M18 60h84M27 39h66M27 81h66M60 17v86"/></svg></div><i class="cc-node cc-node-one"></i><i class="cc-node cc-node-two"></i><i class="cc-node cc-node-three"></i></div>
      <div class="cc-globe-foot"><span>Ready when you are</span><a href="/setup">Connect your Discord bot ${uiIcon('external')}</a></div>
    </aside>
  </div>
  <section class="card-panel cc-activity">
    <div class="cc-activity-head"><div><h2>Recent script activity</h2><p>Your scripts and their current run rate</p></div><a href="#scriptLibrary">View all scripts <span aria-hidden="true">↗</span></a></div>
    <div class="cc-table-wrap"><table class="cc-table"><thead><tr><th>Script</th><th>Runs per minute</th><th>Last updated</th><th>Status</th></tr></thead><tbody>${activityRows}</tbody></table></div>
  </section>
  <details class="cc-library-details" id="scriptLibrary"${!scripts.length ? ' open' : ''}>
    <summary><span><b>Manage scripts</b><small>${scripts.length} ${scripts.length === 1 ? 'script' : 'scripts'} in your workspace</small></span><i aria-hidden="true">+</i></summary>
    <section class="library" aria-label="Script library">
      <div class="library-toolbar"><h2>Your scripts <span class="library-count">${scripts.length.toString().padStart(2,'0')}</span></h2><input id="scriptSearch" type="search" aria-label="Find a script" placeholder="Find a script…" data-i18n-placeholder="Find a script…"></div>
      <div class="scripts">${cards || `<div class="empty" style="grid-column:1/-1">Your library is empty. Add your first .lua file below.</div>`}</div>
      <p id="searchEmpty" class="empty" hidden>No scripts match this search.</p>
      <details class="deploy-panel" id="newScript"${!scripts.length ? ' open' : ''}>
        <summary>New script <span>source / build / deliver</span></summary>
        <div class="deploy-grid">
          <div class="deploy-editor"><label class="l" for="scriptName">Script name</label><input id="scriptName" placeholder="My next release">
            <div class="editor-filebar"><span>source.lua</span><div class="file-row"><label class="btn btn-ghost btn-sm" for="fileInput">Import file</label><input id="fileInput" type="file" accept=".lua,.txt,text/plain"><span id="fileName">.lua / .txt</span></div></div>
            <textarea id="scriptSource" aria-label="Lua source code" spellcheck="false" placeholder="-- Your next idea, written in Lua"></textarea>
          </div>
          <div class="deploy-settings"><label class="l">Build mode</label><div class="engine-list" id="upEngineList">${engineCardsHtml(true)}</div>
            <p class="engine-desc" id="upEngineDesc" aria-live="polite"></p>
            <select id="scriptObfMode" hidden aria-label="Obfuscation engine"><option value="kingmor" selected>Kingmor Protection</option><option value="none">No Obfuscate</option></select>
            <input type="hidden" id="upMacro" value="kingmor">
            <button class="btn btn-gold btn-block" id="upBtn" onclick="uploadScript()" ${reached ? 'disabled' : ''}>${reached ? 'Script limit reached' : 'Publish script'} ${uiIcon('external')}</button>
            <p class="hint">${uiIcon('shield')}Key/HWID authorization stays active in both modes.</p>
            <p class="hint">After publishing, choose your own upload in /setuppanel. Ownership is verified and its first server association is created automatically. Selecting a bot does not link a script.</p>
          </div>
        </div>
      </details>
    </section>
  </details>
</main>

<div class="modal-bg" id="editModal">
  <div class="modal" role="dialog" aria-modal="true" aria-labelledby="editTitle">
    <h3 id="editTitle">Edit script</h3>
    <label class="l" for="editName">Script name</label>
    <input id="editName" placeholder="Script name">
    <label class="l">Source code</label>
    <div class="file-row" style="margin-bottom:10px">
      <label class="btn btn-ghost btn-sm" for="editFileInput">Replace with file</label>
      <input id="editFileInput" type="file" accept=".lua,.txt,text/plain">
      <span id="editFileName">No file selected</span>
    </div>
    <textarea id="editSource" spellcheck="false" aria-label="Script source code" placeholder="Paste your Lua source here"></textarea>
    <label class="l" style="margin-top:10px">Build mode</label>
    <div class="engine-list" id="editEngineList">${engineCardsHtml(true)}</div>
    <p class="engine-desc" id="editEngineDesc" aria-live="polite"></p>
    <select id="editObfMode" hidden aria-label="Obfuscation engine"><option value="kingmor" selected>Kingmor Protection</option><option value="none">No Obfuscate</option></select>
    <input type="hidden" id="editObfMacro" value="kingmor">
    <div id="editObfNote" style="display:none;margin-bottom:10px">
      <span style="color:var(--mute);font-size:12px">This script is currently obfuscated. Saving re-runs the mode selected above.</span>
    </div>
    <div class="modal-act">
      <button class="btn btn-ghost" onclick="closeEdit()" data-i18n="Cancel">Cancel</button>
      <button class="btn btn-gold" id="editSaveBtn" onclick="saveEdit()" data-i18n="Save changes">Save changes</button>
    </div>
  </div>
</div>`;

  const script = `
function showComposer(){var library=$('scriptLibrary'),panel=$('newScript');if(library)library.open=true;panel.open=true;panel.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});$('scriptName').focus({preventScroll:true});}
$('scriptSearch').addEventListener('input',function(){var query=this.value.toLowerCase().trim(),shown=0;document.querySelectorAll('[data-script-name]').forEach(function(card){card.hidden=card.dataset.scriptName.indexOf(query)===-1;if(!card.hidden)shown++;});$('searchEmpty').hidden=!query||shown>0;});
var ENG_DESC=${JSON.stringify(OBF_ENGINE_DESC)};
function drawRunWave(values){var svg=document.querySelector('.cc-wave');if(!svg)return;var points=(Array.isArray(values)?values:[]).slice(-6);while(points.length<6)points.unshift(0);var max=Math.max(1,...points),coords=points.map(function(v,i){return [12+i*115,142-Math.min(1,Math.max(0,Number(v)||0)/max)*98];}),line='M '+coords[0][0]+' '+coords[0][1];for(var i=1;i<coords.length;i++){var prev=coords[i-1],current=coords[i],mid=(prev[0]+current[0])/2;line+=' Q '+prev[0]+' '+prev[1]+' '+mid+' '+((prev[1]+current[1])/2);}var last=coords[coords.length-1],prior=coords[coords.length-2];line+=' Q '+prior[0]+' '+prior[1]+' '+last[0]+' '+last[1];var area=line+' L 587 150 L 12 150 Z',areaNode=svg.querySelector('.cc-wave-area'),lineNode=svg.querySelector('.cc-wave-line'),pointNode=svg.querySelector('.cc-wave-point');areaNode.setAttribute('d',area);lineNode.setAttribute('d',line);pointNode.setAttribute('cx',last[0]);pointNode.setAttribute('cy',last[1]);}
async function refreshScriptRuns(){try{var response=await fetch('/api/workspace/runs-per-minute',{cache:'no-store'}),data=await response.json();if(response.ok){var count=Number(data.runsPerMinute||0),node=document.getElementById('scriptRunsMinute'),chart=document.getElementById('chartRunsMinute');if(node)node.textContent=count.toLocaleString();if(chart)chart.textContent=count.toLocaleString();drawRunWave(data.trend);document.querySelectorAll('[data-run-script]').forEach(function(el){el.textContent=Number((data.byScript||{})[el.dataset.runScript]||0).toLocaleString();});}}catch(_){}}
refreshScriptRuns();window.setInterval(refreshScriptRuns,15000);
${ENGINE_PICKER_JS}
wireEnginePicker('upEngineList','scriptObfMode','upEngineDesc',ENG_DESC);
wireEnginePicker('editEngineList','editObfMode','editEngineDesc',ENG_DESC);
var editingId=null, editPreviousFocus=null;
var MAX=${MAX_SOURCE_BYTES};
function readFileInto(input,nameEl,onText){
  var f=input.files[0];if(!f)return;
  var n=f.name.toLowerCase();
  if(!n.endsWith('.lua')&&!n.endsWith('.txt')){toast('Only .lua or .txt files are allowed','err');input.value='';return;}
  if(f.size>MAX){toast('Maximum file size is '+(MAX/1024/1024)+' MB','err');input.value='';return;}
  nameEl.textContent=f.name;
  var rd=new FileReader();rd.onload=function(e){onText(e.target.result,f.name);};rd.readAsText(f);
}
if($('fileInput'))$('fileInput').addEventListener('change',function(){
  readFileInto(this,$('fileName'),function(t,n){$('scriptSource').value=t;if(!$('scriptName').value.trim())$('scriptName').value=n.replace(/\\.(lua|txt)$/i,'');});
});
if($('editFileInput'))$('editFileInput').addEventListener('change',function(){
  readFileInto(this,$('editFileName'),function(t){$('editSource').value=t;});
});
function closeScriptMenus(restoreFocus){
  document.querySelectorAll('.menu').forEach(function(menu){
    var button=document.querySelector('.dots[aria-controls="'+menu.id+'"]');
    if(menu.classList.contains('show')&&restoreFocus&&button)button.focus();
    menu.classList.remove('show');if(button)button.setAttribute('aria-expanded','false');
  });
}
function toggleMenu(id){
  var menu=$('menu-'+id),open=menu&&!menu.classList.contains('show');closeScriptMenus(false);
  if(menu&&open){menu.classList.add('show');var button=document.querySelector('.dots[aria-controls="'+menu.id+'"]');if(button)button.setAttribute('aria-expanded','true');}
}
document.addEventListener('click',function(e){if(!e.target.closest('.menu')&&!e.target.closest('.dots'))closeScriptMenus(false);});
document.addEventListener('keydown',function(e){if(e.key==='Escape')closeScriptMenus(true);});
async function uploadScript(){
  try{
    var nameEl=$('scriptName'), srcEl=$('scriptSource'), modeEl=$('scriptObfMode'), macroEl=$('upMacro'), b=$('upBtn');
    if(!nameEl||!srcEl){toast('Form not ready','err');return;}
    var name=nameEl.value.trim(),source=srcEl.value;
    var obfMode=(modeEl&&modeEl.value)||'kingmor';
    var obfuscate=obfMode!=='none';
    var macro=(macroEl&&macroEl.value)||'kingmor';
    if(!name){toast('Enter a script name','err');return;}
    if(!source.trim()){toast('Add your Lua source','err');return;}
    if(b){b.disabled=true;b.textContent='Uploading...';}
    var r=await fetch('/api/scripts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:name,source:source,obfuscate:obfuscate,obfMode:obfMode,macro:macro})});
    var d={}; try{d=await r.json();}catch(e){}
    if(!r.ok){toast((d&&d.error)||('Upload failed ('+r.status+')'),'err');if(b){b.disabled=false;b.textContent='Publish script';}return;}
    toast('Script published','ok');
    location.reload();
  }catch(e){toast('Server error: '+(e&&e.message||e),'err');var b2=$('upBtn');if(b2){b2.disabled=false;b2.textContent='Publish script';}}
}
async function openVersions(id){
  try{
    var base='/api/scripts/'+encodeURIComponent(id)+'/versions';
    var r=await fetch(base,{cache:'no-store'});var d=await r.json();
    if(!r.ok){toast(d.error||'Version history unavailable','err');return;}
    if(!d.versions.length){toast('No saved versions yet. Paid-plan edits save history.','ok');return;}
    var lines=d.versions.map(function(v){return v.id+'  '+new Date(v.createdAt).toLocaleString()+'  '+(v.mode||'legacy')+' / engine: '+(v.engine||'unknown');}).join('\\n');
    var choice=prompt('Saved versions (restore requires Premium).\\nEnter an ID to restore, or type delete followed by an ID:\\n\\n'+lines);
    if(!choice)return;
    var del=/^delete\\s+/i.test(choice), version=choice.replace(/^delete\\s+/i,'').trim();
    if(!/^[a-f0-9]{32}$/.test(version)||!d.versions.some(function(v){return v.id===version;})){toast('Invalid version ID','err');return;}
    if(!del&&!d.canRestore){toast('Restore requires Premium, Ultra or Super Premium. Your saved versions remain available.','err');return;}
    var selected=d.versions.find(function(v){return v.id===version;});
    var fallbackWarning=selected&&selected.mode!=='none'&&selected.engine!=='kingmor'?' This legacy version must be recompiled by Obf Kingmor before execution.':'';
    if(!confirm(del?'Delete this saved version?':'Restore this version? The current version will be saved first.'+fallbackWarning))return;
    var result=await fetch(base+'/'+encodeURIComponent(version)+(del?'':'/restore'),{method:del?'DELETE':'POST'});
    var data=await result.json();if(!result.ok){toast(data.error||'Version operation failed','err');return;}
    toast(del?'Version deleted':'Version restored','ok');if(!del)location.reload();
  }catch(e){toast('Version history unavailable','err');}
}
async function toggleScript(id){
  var r=await fetch('/api/scripts/'+id+'/toggle',{method:'POST'});
  if(r.ok)location.reload();else toast('Failed to change status','err');
}
async function deleteScript(id){
  if(!confirm('Delete this script, its saved versions and its keys? Other scripts in a project keep their keys. This cannot be undone.'))return;
  var r=await fetch('/api/scripts/'+id,{method:'DELETE'});
  if(r.ok)location.reload();else toast('Delete failed','err');
}
async function openEdit(id){
  editingId=id;editPreviousFocus=document.querySelector('.dots[aria-controls="menu-'+id+'"]')||document.activeElement;
  closeScriptMenus(false);$('editSaveBtn').disabled=true;
  $('editFileInput').value='';$('editFileName').textContent='No file selected';
  $('editName').value='Loading...';$('editSource').value='Loading...';
  if($('editObfMode')) $('editObfMode').value='kingmor';
  if(typeof repaintEnginePicker==='function') repaintEnginePicker('editEngineList');
  if($('editObfNote')) $('editObfNote').style.display='none';
  $('editModal').classList.add('show');$('editName').focus();
  try{
    var r=await fetch('/api/scripts/'+id+'/source');var d=await r.json();
    if(editingId!==id)return;
    if(!r.ok){toast(d.error||'Failed to load script','err');closeEdit();return;}
    $('editName').value=d.name;$('editSource').value=d.source||'';$('editSaveBtn').disabled=false;
    if($('editObfMode')) $('editObfMode').value=d.obfMode==='none'?'none':'kingmor';
    if(typeof repaintEnginePicker==='function') repaintEnginePicker('editEngineList');
    if($('editObfNote')) $('editObfNote').style.display=d.obfuscated?'block':'none';
  }catch(e){if(editingId===id){toast('Failed to load script source','err');closeEdit();}}
}
function closeEdit(){$('editModal').classList.remove('show');editingId=null;if(editPreviousFocus&&editPreviousFocus.focus)editPreviousFocus.focus();editPreviousFocus=null;}
document.addEventListener('keydown',function(e){
  var modal=$('editModal');if(!modal.classList.contains('show'))return;
  if(e.key==='Escape'){closeEdit();return;}
  if(e.key==='Tab'){
    var controls=Array.from(modal.querySelectorAll('button,input,select,textarea,a[href]')).filter(function(el){return !el.disabled&&!el.hidden&&el.offsetParent!==null;});
    var first=controls[0],last=controls[controls.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  }
});
async function saveEdit(){
  if(!editingId)return;
  var name=$('editName').value.trim(),source=$('editSource').value;
  var obfMode=($('editObfMode')&&$('editObfMode').value)||'kingmor';
  var obfuscate=obfMode!=='none';
  var macroEl=$('editObfMacro');
  var macro=macroEl?macroEl.value:'kingmor';
  if(!name){toast('Script name cannot be empty','err');return;}
  if(!source.trim()){toast('Source code cannot be empty','err');return;}
  var b=$('editSaveBtn');if(b){b.disabled=true;b.textContent='Saving...';}
  try{
    var r=await fetch('/api/scripts/'+editingId,{
      method:'PUT',
      headers:{'Content-Type':'application/json'},
      body:JSON.stringify({name:name,source:source,obfuscate:obfuscate,obfMode:obfMode,macro:macro})
    });
    var d=await r.json();
    if(!r.ok){toast(d.error||'Failed to save','err');if(b){b.disabled=false;b.textContent='Save changes';}return;}
    location.reload();
  }catch(e){toast('Server error','err');if(b){b.disabled=false;b.textContent='Save changes';}}
}
if($('editModal'))$('editModal').addEventListener('click',function(e){if(e.target.id==='editModal')closeEdit();});`;

  res.send(page({ req, title: "Kingmor — Dashboard", active: "dashboard", body: body + botBrowserScript() + STUDIO_PAGES.transferDialog(), script, shell: "app" }));
});

// ==================== ADMIN: PLAYER SOURCE ====================
app.get("/admin", isAdmin, (req, res) => {
  res.redirect("/admin/dashboard");
});

app.get("/admin/sources", isAdmin, async (req, res) => {
  const db = readDB();
  const keys = readKeys();
  let sourceSizes;
  try {
    const result = await pool.query(`SELECT script_id,
      CASE WHEN LEFT(protected_source, 4) = 'KM2:' THEN
        GREATEST(0, ((OCTET_LENGTH(protected_source) - 4) * 3 / 4) - 28)
      WHEN LEFT(protected_source, 4) = 'KM1:' THEN
        ((OCTET_LENGTH(protected_source) - 4) * 3 / 4) -
        CASE WHEN RIGHT(protected_source, 2) = '==' THEN 2
             WHEN RIGHT(protected_source, 1) = '=' THEN 1 ELSE 0 END
      ELSE OCTET_LENGTH(protected_source) END AS source_size
      FROM script_sources`);
    sourceSizes = new Map(result.rows.map(row => [String(row.script_id), Number(row.source_size) || 0]));
  } catch {
    return res.status(503).send("Sources temporarily unavailable");
  }
  const base = getBaseUrl(req);

  const grouped = {};
  for (const s of db) {
    if (!grouped[s.ownerId]) {
      grouped[s.ownerId] = {
        ownerId: s.ownerId,
        ownerUsername: s.ownerUsername || "Unknown",
        scripts: [],
      };
    }
    grouped[s.ownerId].scripts.push(s);
  }

  const users = Object.values(grouped).sort((a, b) =>
    (a.ownerUsername || "").localeCompare(b.ownerUsername || "")
  );

  const totalScripts = db.length;
  const totalUsers = users.length;
  const totalKeys = keys.length;
  const enabledCount = db.filter(s => s.enabled).length;

  const userCards = users.map(u => {
    const scriptCards = u.scripts.map(s => {
      const size = sourceSizes.get(String(s.id)) || 0;
      const sizeStr = size > 1024 * 1024
        ? (size / 1024 / 1024).toFixed(2) + " MB"
        : size > 1024 ? (size / 1024).toFixed(1) + " KB" : size + " B";
      const scriptKeys = keys.filter(k => k.scriptId === s.id);
      const usedKeys = scriptKeys.filter(k => k.userId).length;
      const upd = s.updatedAt ? fmtDate(s.updatedAt) : (s.createdAt ? fmtDate(s.createdAt) : "-");
      return `
        <div class="src-script" data-script-id="${escapeHtml(s.id)}">
          <div class="src-head">
            <div>
              <div class="src-title">
                <span class="sc-st ${s.enabled ? "on" : "off"}">${s.enabled ? "● ON" : "● OFF"}</span>
                ${escapeHtml(s.name)}
              </div>
              <div class="src-meta">
                <span title="Script ID">${uiIcon("identity")} ${escapeHtml(s.id)}</span>
                <span>${uiIcon("layers")} ${sizeStr}</span>
                <span>${uiIcon("key")} ${usedKeys}/${scriptKeys.length} keys used</span>
                <span>${uiIcon("calendar")} ${escapeHtml(upd)}</span>
              </div>
            </div>
            <div class="src-act">
              <button type="button" class="btn btn-ghost btn-sm" data-source-open="${escapeHtml(s.id)}" aria-expanded="false" aria-controls="src-${escapeHtml(s.id)}">View / edit source</button>
              <a class="btn btn-ghost btn-sm" href="/api/scripts/${encodeURIComponent(s.id)}/source/admin/download" download data-i18n="Download">Download</a>
              <button type="button" class="btn btn-ghost btn-sm" data-source-loader="${escapeHtml(base)}/api/loader/${encodeURIComponent(s.id)}.lua">Loader</button>
            </div>
          </div>
          <section id="src-${escapeHtml(s.id)}" class="src-editor" hidden>
            <label for="src-code-${escapeHtml(s.id)}">Original source · ${escapeHtml(s.name)}</label>
            <textarea id="src-code-${escapeHtml(s.id)}" class="src-code" spellcheck="false" autocapitalize="off" autocorrect="off" autocomplete="off" disabled></textarea>
            <p class="editor-status" role="status" aria-live="polite">Open the editor to load this source.</p>
            <div class="src-act">
              <button class="btn btn-gold btn-sm" type="button" data-source-save="${escapeHtml(s.id)}" disabled>Save source</button>
              <button class="btn btn-ghost btn-sm" type="button" data-source-reload="${escapeHtml(s.id)}">Reload saved</button>
            </div>
            <div class="src-backups"><label for="src-versions-${escapeHtml(s.id)}">Admin backups</label>
              <select id="src-versions-${escapeHtml(s.id)}" disabled><option value="">Choose an admin backup…</option></select>
              <button class="btn btn-ghost btn-sm" type="button" data-source-backup="${escapeHtml(s.id)}" disabled>Load as draft</button>
            </div>
            <p class="editor-status">Saving replaces this source and keeps the last 10 admin backups. Delivery mode, ownership, keys and enabled status stay unchanged. Platform additions are not part of this file.</p>
          </section>
        </div>
      `;
    }).join("");

    return `
      <div class="src-user">
        <div class="src-user-head">
          <div class="src-user-avatar">${uiIcon("person")}</div>
          <div>
            <div class="src-user-name">${escapeHtml(u.ownerUsername)}</div>
            <div class="src-user-id">ID: ${escapeHtml(u.ownerId)} • ${u.scripts.length} script(s)</div>
          </div>
          <div class="src-user-badges">
            ${isPremium(u.ownerId) ? '<span class="badge prem">' + uiIcon('crown') + ' Premium</span>' : '<span class="badge free">Free</span>'}
          </div>
        </div>
        <div class="src-user-body">${scriptCards}</div>
      </div>
    `;
  }).join("");

  const body = `
<main class="wrap" style="padding-bottom:60px">
  <div class="page-head">
    <span class="page-kicker">ADMIN / SOURCE LIBRARY</span><h1>Source library.</h1>
    <p>View, edit and back up user originals. Only the platform admin can use this editor. <a href="/admin/dashboard#platform-script">Manage the separate platform addition</a>.</p>
  </div>

  ${adminChangelogTabs('sources')}
  <div class="stats" style="margin-top:0">
    <div class="stat"><b>${totalUsers}</b><span>Total users</span></div>
    <div class="stat"><b>${totalScripts}</b><span>Total scripts</span></div>
    <div class="stat"><b>${enabledCount}</b><span>Enabled scripts</span></div>
    <div class="stat"><b>${totalKeys}</b><span>Total keys</span></div>
  </div>

  <div class="h-row">
    <h2 data-i18n="Search">Search</h2>
    <div class="ln"></div>
  </div>
  <input id="srcSearch" placeholder="Search by username or script name..." style="margin-bottom:20px">

  <div class="h-row">
    <h2>All players</h2>
    <div class="ln"></div>
  </div>

  <div id="srcList">
    ${userCards || `<div class="empty">No scripts have been uploaded yet.</div>`}
  </div>
</main>

<style>
.src-user{margin-bottom:22px;padding:20px;border:1px solid var(--line2);border-radius:16px;background:var(--panel)}
.src-user-head{display:flex;align-items:center;gap:14px;padding-bottom:14px;border-bottom:1px solid var(--line);margin-bottom:14px;flex-wrap:wrap}
.src-user-avatar{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,var(--gold),var(--amber));font-size:20px;flex-shrink:0}
.src-user-name{font-weight:700;font-size:16px;letter-spacing:-.3px}
.src-user-id{font-size:12px;color:var(--mute);font-family:var(--mono);margin-top:2px}
.src-user-badges{margin-left:auto}
.src-user-body{display:grid;gap:12px}
.src-script{padding:14px;border:1px solid var(--line);border-radius:12px;background:var(--bg)}
.src-head{display:flex;justify-content:space-between;gap:12px;flex-wrap:wrap;align-items:flex-start}
.src-title{font-weight:700;font-size:15px;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
.src-meta{display:flex;gap:14px;flex-wrap:wrap;font-size:12px;color:var(--mute);font-family:var(--mono);margin-top:8px}
.src-act{display:flex;gap:8px;flex-wrap:wrap}
.src-editor{margin-top:16px;border-top:1px solid var(--line);padding-top:16px}
.src-editor[hidden]{display:none}
.src-editor label{font-size:12px;color:var(--mute)}
.src-code{width:100%;min-height:320px;margin-top:8px;resize:vertical;font:12px/1.6 var(--mono);tab-size:2}
.src-backups{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:14px}
.src-backups select{flex:1;min-width:180px}
.editor-status{font-size:12px;color:var(--mute);white-space:pre-wrap}
.editor-error{color:#f0a5c4}
@media(max-width:700px){
  .src-head{flex-direction:column}
  .src-act{width:100%}
  .src-act .btn{flex:1}
  .src-user-badges{margin-left:0}
}
</style>

<script>
var freshLoaderCommand=${require('./loader-command').toString()};
document.getElementById('srcSearch').addEventListener('input', function(e){
  var q = e.target.value.toLowerCase().trim();
  document.querySelectorAll('.src-user').forEach(function(card){
    var text = card.textContent.toLowerCase();
    card.style.display = (!q || text.includes(q)) ? '' : 'none';
  });
});
</script>
<script src="/admin-scripts.js?v=${PACKAGE_VERSION}" defer></script>`;

  res.send(page({
    req,
    title: "Kingmor — Player Source",
    active: "sources",
    body,
  }));
});


/** Best-effort Kingmor deobfuscator (admin only). Recovers opaque-wrapped guard + simple layers. */
function adminDeobfuscateKingmor(src) {
  const notes = [];
  let text = String(src || "");
  if (!text.trim()) return { ok: false, error: "Empty source", notes };

  // 1) Decode opaqueWrapLua style: local a={...} local b={...} string.char((b[i]+256-a[e])%256)
  const opaqueRe = /local\s+a\s*=\s*\{([0-9,\s]+)\}\s*local\s+b\s*=\s*\{([0-9,\s]+)\}/;
  const om = text.match(opaqueRe);
  if (om) {
    try {
      const key = om[1].split(",").map((x) => parseInt(x.trim(), 10)).filter((n) => !Number.isNaN(n));
      const data = om[2].split(",").map((x) => parseInt(x.trim(), 10)).filter((n) => !Number.isNaN(n));
      if (key.length && data.length) {
        const out = Buffer.alloc(data.length);
        for (let i = 0; i < data.length; i++) {
          const e = i % key.length;
          out[i] = (data[i] + 256 - key[e]) & 255;
        }
        const decoded = out.toString("utf8");
        if (decoded.length > 20 && /function|local|return/.test(decoded)) {
          notes.push("Decoded opaque number-array layer");
          text = decoded.replace(/^return\s+/, "");
        }
      }
    } catch (e) {
      notes.push("Opaque decode failed: " + e.message);
    }
  }

  // 2) Strip brand headers
  text = text.replace(/^--[^\n]*\n/g, (line) => {
    if (/Kingmor|KM-|macro|Obfuscator/i.test(line)) {
      notes.push("Stripped header: " + line.trim().slice(0, 60));
      return "";
    }
    return line;
  });

  // 3) KM1 storage payload (admin may paste stored form)
  if (text.startsWith("KM1:")) {
    notes.push("KM1 storage format detected — needs scriptId to decrypt; showing base64 length only");
    return { ok: true, result: text.slice(0, 200) + "\n\n-- [KM1 encrypted payload, " + text.length + " chars — use Player Source for plain]", notes };
  }

  // 4) Extract string.char / table.concat recovered chunks that look like Lua
  if (text.length > 50000) {
    notes.push("Large payload (" + text.length + " chars) — encrypted historical build; automatic recovery is not supported");
  }

  // 5) Un-split common "Kin".."gmor" style (cosmetic)
  let cleaned = text;
  cleaned = cleaned.replace(/"([A-Za-z0-9_ ]{1,12})"\s*\.\.\s*"([A-Za-z0-9_ ]{1,12})"/g, (m, a, b) => {
    notes.push('Joined string "' + a + '".."' + b + '"');
    return JSON.stringify(a + b);
  });

  return {
    ok: true,
    result: cleaned,
    notes: notes.length ? notes : ["No automatic legacy layers recovered — output is cleaned/pass-through. This tool does not reconstruct VM programs."],
  };
}


// ==================== ADMIN PAGE ====================

app.get("/admin/dashboard", isAdmin, async (req, res) => {
  const db = readDB();
  const keys = readKeys();
  const premium = readPremium();
  const pkeys = readPremiumKeys();
  let settings = null;
  try { settings = MAINTENANCE.normalize(await readMaintenanceSettings()); } catch {}
  const botStats = readBotStats();
  const enabled = db.filter((s) => s.enabled).length;
  const disabled = db.length - enabled;
  const ultraN = Object.keys(premium).filter((id) => isUltra(id)).length;
  const premN = Object.keys(premium).filter((id) => isPremium(id)).length;
  const botRows = getBotCatalog().filter(bot => botStats[bot.id]).map(({ id }) => {
    const e = botStats[id] || {};
    const n = typeof e.guildCount === "number" ? e.guildCount : (Array.isArray(e.guilds) ? e.guilds.length : 0);
    const label = id === PRIMARY_BOT_ID ? "Main bot" : "Bot " + id;
    return `<div><span>${escapeHtml(label)}</span><b>${n} servers</b></div>`;
  }).join("") || `<div><span>No bot stats yet</span><b>—</b></div>`;

  const body = `
<main class="wrap" style="padding-bottom:60px">
  <div class="page-head">
    <span class="page-kicker">ADMIN / OVERVIEW</span><h1>Control center.</h1>
    <p>Manage scripts, maintenance, bots, and account support from one place.</p>
  </div>

  ${adminChangelogTabs('overview')}
  <div class="stats" style="margin-top:0">
    <div class="stat"><b>${db.length}</b><span data-i18n="Scripts">Scripts</span></div>
    <div class="stat"><b>${enabled}/${disabled}</b><span>On / Off</span></div>
    <div class="stat"><b>${premN}</b><span>Premium users</span></div>
    <div class="stat"><b>${ultraN}</b><span>Ultra users</span></div>
    <div class="stat"><b>${keys.length}</b><span>Keys</span></div>
  </div>

  <div class="h-row"><h2>Quick actions</h2><div class="ln"></div></div>
  <div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));margin-bottom:28px">
    <div class="card" style="padding:20px">
      <h3 style="margin:0 0 8px" data-i18n="Scripts">Scripts</h3>
      <p style="color:var(--mute);font-size:13px;margin:0 0 14px">Enable or disable every protected script at once.</p>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button class="btn btn-gold btn-sm" onclick="adminScripts(true)">Enable all</button>
        <button class="btn btn-ghost btn-sm" onclick="adminScripts(false)">Disable all</button>
      </div>
    </div>
    <div class="card" style="padding:20px">
      <h3 style="margin:0 0 8px">Maintenance · ${settings ? settings.maintenance ? 'ON' : 'OFF' : 'Unavailable'}</h3>
      <p style="color:var(--mute);font-size:13px;margin:0 0 14px">Pause access with a public message. Admin sign-in stays available.</p>
      <a class="btn btn-ghost btn-sm" href="/admin/maintenance">Open Maintenance</a>
    </div>
    <div class="card" style="padding:20px">
      <h3 style="margin:0 0 8px">Player sources</h3>
      <p style="color:var(--mute);font-size:13px;margin:0 0 14px">View, edit, download and back up user originals.</p>
      <a class="btn btn-gold btn-sm" href="/admin/sources">Open Player Source</a>
    </div>
    <div class="card" style="padding:20px">
      <h3 style="margin:0 0 8px">Bot presence</h3>
      <div class="kv" style="margin:0">${botRows}</div>
    </div>
  </div>

  <section class="changelog-admin-callout"><img src="/kingmor-update.svg" width="48" height="48" alt=""><div><h3>Something new to share?</h3><p>Publish a changelog message. Everyone gets one small update card.</p></div><a class="btn btn-ghost btn-sm" href="/admin/changelog">Write an update</a></section>

  <div class="h-row" id="platform-script"><h2>Platform script</h2><div class="ln"></div><span class="badge">ADMIN ONLY</span></div>
  <form id="platformScriptEditor" class="form stack-form">
    <p style="color:var(--mute);font-size:13px;margin:0 0 16px">One separate addition for <b>all Dashboard loaders</b>, including existing and future scripts. Owners' original source, downloads, and saved builds are not rewritten.</p>
    <div style="display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));align-items:end;margin-bottom:14px">
      <div><label for="platformTitle">Addition name</label><input id="platformTitle" maxlength="80" value="Platform script" autocomplete="off" disabled></div>
      <label style="display:flex;align-items:center;gap:10px;min-height:46px"><input id="platformEnabled" type="checkbox" style="width:auto" disabled> Enable for everyone</label>
    </div>
    <label for="platformSource">Additional Lua / loader · max 64 KB</label>
    <textarea id="platformSource" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-describedby="platformBehavior" style="min-height:260px;font-family:var(--mono);font-size:12px;line-height:1.6;tab-size:2" placeholder="-- Paste the extra Lua or loader here. It is not merged into user originals." disabled></textarea>
    <p id="platformBehavior" style="color:var(--mute);font-size:12px;margin:10px 0">After key/HWID checks, this runs <b>before</b> the original. It must return; use task.spawn for a long-running loader. An error stops that run. Saves/disable revoke older grants and may kick active runs until rerun. Downloaded standalone Obf files are not changed.</p>
    <p class="editor-status" role="status" aria-live="polite">Loading platform script…</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;margin:14px 0">
      <button class="btn btn-gold" type="submit" disabled>Save platform script</button>
      <button class="btn btn-ghost" type="button" data-platform-disable disabled>Disable now</button>
      <button class="btn btn-ghost" type="button" data-platform-reload>Reload saved</button>
    </div>
    <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
      <label for="platformVersions">Saved revisions</label>
      <select id="platformVersions" style="flex:1;min-width:180px" disabled><option value="">Choose a saved platform revision…</option></select>
      <button class="btn btn-ghost btn-sm" type="button" data-platform-backup disabled>Load as draft</button>
    </div>
    <p style="color:var(--mute);font-size:12px;margin:10px 0 0">Last 10 revisions retained. Loading a backup does not publish or enable it.</p>
  </form>
  <style>.editor-status{font-size:12px;color:var(--mute);white-space:pre-wrap}.editor-error{color:#f0a5c4}#platformScriptEditor label{font-size:12px;color:var(--mute)}</style>
  <script src="/admin-scripts.js?v=${PACKAGE_VERSION}" defer></script>

  <div class="h-row"><h2>Admin deobfuscator (Kingmor)</h2><div class="ln"></div></div>
  <section class="form stack-form">
    <p style="color:var(--mute);font-size:13px;margin:0 0 12px">Historical-build cleanup only: best-effort removal of old wrappers and string splits. Does not reconstruct Obf Kingmor VM programs.</p>
    <textarea id="deobfIn" placeholder="Paste obfuscated Lua here..." style="min-height:180px"></textarea>
    <div style="display:flex;gap:8px;margin:12px 0;flex-wrap:wrap">
      <button class="btn btn-gold" onclick="runDeobf()">Deobfuscate</button>
      <button class="btn btn-ghost" onclick="copyDeobf()">Copy result</button>
    </div>
    <pre id="deobfOut" class="code" style="min-height:120px;max-height:420px;overflow:auto;white-space:pre-wrap">// Result appears here</pre>
    <div id="deobfNotes" style="color:var(--mute);font-size:12px;margin-top:8px"></div>
  </section>

  <div class="h-row" style="margin-top:28px"><h2>Stats</h2><div class="ln"></div></div>
  <div class="kv" style="max-width:520px">
    <div><span>Premium keys unused</span><b>${pkeys.filter((k) => !k.redeemedBy).length}</b></div>
    <div><span>Premium keys redeemed</span><b>${pkeys.filter((k) => k.redeemedBy).length}</b></div>
    <div><span>Unique owners</span><b>${new Set(db.map((s) => s.ownerId)).size}</b></div>
  </div>
</main>`;

  const script = `
async function adminScripts(enable){
  if(!confirm((enable?'Enable':'Disable')+' ALL scripts?'))return;
  try{
    var r=await fetch('/api/admin/scripts/bulk',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled:!!enable})});
    var d=await r.json();
    if(!r.ok){toast(d.error||'Failed','err');return;}
    toast((enable?'Enabled ':'Disabled ')+d.updated+' scripts','ok');
    setTimeout(function(){location.reload();},600);
  }catch(e){toast('Server error','err');}
}
async function runDeobf(){
  var src=$('deobfIn')&&$('deobfIn').value||'';
  if(!src.trim()){toast('Paste OBF source first','err');return;}
  try{
    var r=await fetch('/api/admin/deobf',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({source:src})});
    var d=await r.json();
    if(!r.ok){toast(d.error||'Failed','err');return;}
    $('deobfOut').textContent=d.result||'// empty';
    $('deobfNotes').textContent=(d.notes||[]).join(' · ');
    toast('Deobf done','ok');
  }catch(e){toast('Server error','err');}
}
function copyDeobf(){var t=$('deobfOut')&&$('deobfOut').textContent||'';copyText(t);}
`;
  res.send(page({ req, title: "Kingmor — Admin", active: "admin", body, script, shell: "app" }));
});

// Admin APIs
app.post("/api/admin/scripts/bulk", isAdmin, (req, res) => {
  const enabled = req.body && req.body.enabled === true;
  const db = readDB();
  let updated = 0;
  for (const s of db) {
    if (!!s.enabled !== enabled) {
      s.enabled = enabled;
      s.updatedAt = new Date().toISOString();
      updated++;
    }
  }
  writeDB(db);
  console.log(`[admin] bulk scripts enabled=${enabled} updated=${updated}`);
  res.json({ success: true, enabled, updated, total: db.length });
});

app.post("/api/admin/settings", requireAdminSession, requireAdminMutation, async (req, res) => {
  if (!MAINTENANCE.valid(req.body)) return res.status(400).json({error:'Use a maintenance switch, a message up to 500 characters and the loaded revision.'});
  try { return res.json({success:true, settings:await saveMaintenanceSettings(req.body)}); }
  catch (error) {
    if (error.code === 'CONFLICT') return res.status(409).json({error:'Maintenance settings changed. Reload saved before trying again.'});
    return res.status(503).json({error:'Maintenance save could not be confirmed. Reload saved before retrying.'});
  }
});

app.get("/api/admin/settings", requireAdminSession, async (req, res) => {
  try { return res.json(MAINTENANCE.adminView(await readMaintenanceSettings())); }
  catch { return res.status(503).json({error:'Maintenance settings unavailable. Please try again.'}); }
});

app.post("/api/admin/deobf", isAdmin, (req, res) => {
  const source = req.body && req.body.source;
  if (!source || typeof source !== "string") return res.status(400).json({ error: "source required" });
  if (Buffer.byteLength(source, "utf8") > MAX_SOURCE_BYTES) return res.status(413).json({ error: "Too large" });
  const out = adminDeobfuscateKingmor(source);
  if (!out.ok) return res.status(400).json(out);
  res.json(out);
});


app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  res.set({'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
  if (error?.type === 'entity.parse.failed') return res.status(400).json({error:'Invalid JSON request.'});
  const frame = /server\.js:(\d+):(\d+)/.exec(String(error?.stack || ''));
  const route = ['/dashboard','/backups','/profile'].includes(req.path) ? req.path : String(req.path || '').startsWith('/api/') ? 'API' : 'page';
  console.error('Unhandled request failure [' + route + ']' + (frame ? ' at server.js:' + frame[1] + ':' + frame[2] : '') + '.');
  // Keep unexpected failures visible as 500s to operators, not disguised as a
  // successful page or a diagnosed storage outage. The visitor sees safe recovery.
  if (String(req.path || '').toLowerCase().startsWith('/api/')) return res.status(500).json({error:'This request could not be completed. Please retry shortly.'});
  return res.status(500).type('html').send('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kingmor — Please retry</title><main style="max-width:32rem;margin:15vh auto;padding:24px;font:16px/1.7 system-ui"><h1>This page could not be loaded.</h1><p>Your scripts, keys and backups have not been removed.</p><p><a href="">Retry this page</a> · <a href="/profile">Account</a> · <a href="/login">Sign in</a></p></main></html>');
});

// ==================== START AND DATABASE RECOVERY ====================
const DB_RETRY_BASE_MS = Math.max(100, Math.min(30_000, Number(process.env.PG_RETRY_BASE_MS) || 2_000));
const DB_RETRY_MAX_MS = Math.max(DB_RETRY_BASE_MS, Math.min(300_000, Number(process.env.PG_RETRY_MAX_MS) || 30_000));
let dbRetryDelay = 0;
let dbRetryTimer = null;
let dbRecoveryInFlight = null;
let dbMonitorTimer = null;
let dbMonitoring = false;
let dbStopping = false;
let dbFailureGeneration = 0;

function dbErrorSummary(err) {
  const code = /^[A-Z0-9_]{2,32}$/.test(String(err?.code || "")) ? ` (${err.code})` : "";
  const message = String(err?.message || "database unavailable")
    .replace(/postgres(?:ql)?:\/\/[^\s]+/gi, "[database-url]")
    .replace(/password\s*=\s*[^\s]+/gi, "password=[redacted]")
    .slice(0, 300);
  return code + ": " + message;
}

function databaseConnectionLost(err) {
  if (dbStopping) return;
  dbFailureGeneration++;
  if (databaseReady) console.error("PostgreSQL connection lost" + dbErrorSummary(err));
  databaseReady = false;
  deliveryKeyCache.clear();
  deliverySourceCache.clear();
  deliveryB64Cache.clear();
  startDatabaseRecovery();
}

function startDatabaseRecovery() {
  if (dbStopping || databaseReady || dbRetryTimer || dbRecoveryInFlight) return;
  dbRetryTimer = setTimeout(() => {
    dbRetryTimer = null;
    const generation = dbFailureGeneration;
    dbRecoveryInFlight = (async () => {
      try {
        // Let already-queued operations finish or fail before replacing caches.
        await dbWriteQueue;
        if (dbStopping) return;
        await initPostgres();
        if (dbFailureGeneration !== generation) {
          databaseReady = false;
          throw new Error("Connection changed during initialization");
        }
        dbRetryDelay = 0;
        console.log("PostgreSQL: connected");
      } catch (err) {
        databaseReady = false;
        dbRetryDelay = dbRetryDelay ? Math.min(DB_RETRY_MAX_MS, dbRetryDelay * 2) : DB_RETRY_BASE_MS;
        console.error(`PostgreSQL unavailable; retrying in ${dbRetryDelay}ms` + dbErrorSummary(err));
      } finally {
        dbRecoveryInFlight = null;
        if (!databaseReady && !dbStopping) startDatabaseRecovery();
      }
    })();
  }, dbRetryDelay);
  dbRetryTimer.unref?.();
}

function stopDatabaseRecovery() {
  dbStopping = true;
  if (dbRetryTimer) clearTimeout(dbRetryTimer);
  if (dbMonitorTimer) clearInterval(dbMonitorTimer);
  dbRetryTimer = null;
  dbMonitorTimer = null;
}

function startServer() {
  // Liveness listens first; application routes return 503 until PostgreSQL is ready.
  app.listen(PORT, () => {
    console.log(`Kingmor ${PACKAGE_VERSION} running on port ${PORT}`);
    console.log(`API_SECRET loaded: ${API_SECRET ? "yes (" + API_SECRET.length + " chars)" : "NO"}`);
    console.log(`Premium price: ${PREMIUM_PRICE_IDR} / ${PREMIUM_PRICE_USD}`);
    console.log(`Script limits: free ${SCRIPT_LIMIT.free}, premium ${SCRIPT_LIMIT.premium}`);
  });
  startDatabaseRecovery();
  dbMonitorTimer = setInterval(async () => {
    if (dbStopping || dbMonitoring) return;
    if (!databaseReady) { startDatabaseRecovery(); return; }
    dbMonitoring = true;
    try { await pool.query("SELECT 1"); }
    catch (err) { if (databaseReady) databaseConnectionLost(err); }
    finally { dbMonitoring = false; }
  }, 30_000);
  dbMonitorTimer.unref?.();
}

async function shutdown(signal) {
  console.log(`\n${signal} received. Waiting for database writes...`);
  stopDatabaseRecovery();
  if (activeProtectionChild) activeProtectionChild.kill("SIGKILL");
  try {
    if (dbRecoveryInFlight) await dbRecoveryInFlight;
    await dbWriteQueue;
    await pool.end();
  } catch (e) {
    console.error("Shutdown error:", e.message);
  } finally {
    process.exit(0);
  }
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

if (process.argv.includes("--panelmor-protection-worker")) {
  // Only the parent can start a worker job over the inherited IPC channel.
  // No HTTP server or database recovery is started in this process.
  if (!process.send) {
    process.exitCode = 1;
  } else {
    process.once("disconnect", () => process.exit(1));
    process.once("message", input => {
      let result;
      try {
        if (!input || typeof input.source !== "string" || Buffer.byteLength(input.source, "utf8") > MAX_SOURCE_BYTES) {
          throw protectionWorkerError("KM_BUILD_TOO_LARGE");
        }
        const build = protectScript(input.source, input.mode, input.scriptId, input.macroId,
          (input.extra && typeof input.extra === "object") ? input.extra : {});
        if (!build || typeof build.lua !== "string" || Buffer.byteLength(build.lua, "utf8") > MAX_BUILD_OUTPUT_BYTES) {
          throw protectionWorkerError("KM_BUILD_TOO_LARGE");
        }
        result = { ok: true, lua: build.lua, meta: build.meta };
      } catch (error) {
        result = { ok: false, code: error.code === "KM_KINGMOR_COMPILE" ? "KM_KINGMOR_COMPILE" :
          error.code === "KM_ENGINE_RETIRED" ? "KM_ENGINE_RETIRED" :
          error.code === "KM_BUILD_TOO_LARGE" ? "KM_BUILD_TOO_LARGE" : "KM_BUILD_COMPILE",
          ...(Number.isSafeInteger(error.sourceLine) ? { line: error.sourceLine } : {}) };
      }
      process.send(result, error => process.exit(error ? 1 : 0));
    });
  }
} else if (process.argv.includes("--migrate-sensitive-storage")) {
  if (!process.argv.includes("--confirm-backup-and-secret") || !process.argv.includes("--confirm-old-replicas-stopped")) {
    console.error("Migration requires a verified backup, the original API_SECRET, and all old replicas stopped. Add --confirm-backup-and-secret --confirm-old-replicas-stopped after checking.");
    process.exitCode = 1;
    pool.end();
  } else {
    initPostgres().then(() => migrateSensitiveStorage()).then(counts => {
      console.log(`Sensitive storage migration complete: ${counts.stores} stores, ${counts.sources} source rows; ${counts.raced} raced (rerun if nonzero).`);
    }).catch(err => {
      console.error("Sensitive storage migration failed:" + dbErrorSummary(err));
      process.exitCode = 1;
    }).finally(() => pool.end());
  }
} else {
  startServer();
}


