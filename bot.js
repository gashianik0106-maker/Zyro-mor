const { EMBED_COLOR, DEFAULT_PROFILE_COLOR, resolveProfileColor, profileColorChoices } = require('./discord-theme');
const ACCESS = require('./access-policy');
const { PRIMARY_BOT_ID, primaryDiscordBot } = require('./discord-primary');
const BOT_IDENTITY = require('./discord-bot-identity');
const PLAN = require('./plan-lifecycle');
const MOBILE = require('./mobile-view');
const {runKeydropCountdown} = require('./keydrop');
const PROFILE_AVATAR_MAX_BYTES = 2 * 1024 * 1024;
const PROFILE_AVATAR_MAX_LABEL = `${PROFILE_AVATAR_MAX_BYTES / (1024 * 1024)}MB`;
// Kingmor — Obf Kingmor
const {
  Client,
  GatewayIntentBits,
  Options,
  Partials,
  Status,
  REST,
  Routes,
  SlashCommandBuilder,
  EmbedBuilder,
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
  PermissionFlagsBits,
  MessageFlags,
  StringSelectMenuBuilder,
  StringSelectMenuOptionBuilder,
  escapeMarkdown
} = require("discord.js");

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const axios = require("axios");
const STAFF = require("./staff-roles");
const GUILD_SCOPE = require("./guild-scope");
const { discordWebhookUrl } = require("./execution-webhook");
const { whitelistNotice, roleWhitelistNotice, notWhitelistedMessage } = require("./whitelist-messages");

// ==================== MULTI-BOT CONFIG ====================
// Main bot: BOT_TOKEN + DISCORD_CLIENT_ID, shared with website OAuth identity.
// Only optional bots 2 and 3 are supported; numbered _1 and bots 4+ are retired.
const BOTS = [];
const primaryBot = primaryDiscordBot(process.env);
if (primaryBot.token) BOTS.push(primaryBot);
if (process.env.BOT_TOKEN_2) {
  BOTS.push({
    id: "2",
    name: "Bot-2",
    token: process.env.BOT_TOKEN_2,
    clientId: process.env.DISCORD_CLIENT_ID_2 || "1555752792113811506"
  });
}
if (process.env.BOT_TOKEN_3) {
  BOTS.push({
    id: "3",
    name: "Bot-3",
    token: process.env.BOT_TOKEN_3,
    clientId: process.env.DISCORD_CLIENT_ID_3 || ""
  });
}
if (BOTS.length === 0) {
  console.error("❌ FATAL: Set BOT_TOKEN for the main bot, BOT_TOKEN_2, or BOT_TOKEN_3!");
  process.exit(1);
}

const CONFIG = {
  apiBase: process.env.API_BASE,
  apiSecret: process.env.API_SECRET
};

const missing = [];
if (!CONFIG.apiBase) missing.push("API_BASE");
if (!CONFIG.apiSecret) missing.push("API_SECRET");
if (missing.length > 0) {
  console.error(`❌ FATAL: The following env vars are not set: ${missing.join(", ")}`);
  process.exit(1);
}

CONFIG.apiBase = CONFIG.apiBase.replace(/\/+$/, "");
console.log(`🚀 Multi-bot mode: starting ${BOTS.length} bot(s)`);

// Owner IDs allowed to use /premiumwhitelist and /keypremium
const OWNER_ID = "1485940617342353594";
const KERS0NES_USER_ID = "1207803375807373415";
function isBotOwner(userId) {
  const id = String(userId || "");
  return !!id && (id === KERS0NES_USER_ID || id === OWNER_ID);
}

const DATA_DIR = path.join(__dirname, "data");
const KEYS_FILE = path.join(DATA_DIR, "keys.json");
const CONFIG_FILE = path.join(DATA_DIR, "botconfig.json");
const BLACKLIST_FILE = path.join(DATA_DIR, "blacklist.json");
const PREMIUM_FILE = path.join(DATA_DIR, "premium.json");
const HWID_COOLDOWN_FILE = path.join(DATA_DIR, "hwid_cooldowns.json");

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ==================== PREMIUM HELPERS ====================
const PREMIUM_INFO = {
  discord: "https://discord.gg/YBTvkmyfr",
  priceIDR: "Rp 20.000",
  priceUSD: "$2",
  ultraPriceIDR: "Rp 50.000",
  ultraPriceUSD: "$5",
};

const internalHeaders = { "x-api-secret": CONFIG.apiSecret };

// ==================== DATA STORE (PostgreSQL via server API) ====================
// Source of truth is the web server. Local JSON files are migration-only.
const storeCache = {
  keys: [],
  botconfig: {},
  blacklist: [],
  premium: {},
  hwid_cooldowns: {},
};
let storeWriteChain = Promise.resolve();
/** true only after a successful load from the web server (PostgreSQL) */
let storeHydrated = false;

function localRead(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function isEmptyStore(data, fallback) {
  if (Array.isArray(fallback)) return !Array.isArray(data) || data.length === 0;
  return !data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).length === 0;
}

async function pullStore(name) {
  const res = await axios.get(`${CONFIG.apiBase}/api/internal/store/${name}`, {
    headers: internalHeaders,
    timeout: 20000,
  });
  return res.data;
}

async function pushStore(name, data) {
  await axios.post(
    `${CONFIG.apiBase}/api/internal/store/${name}`,
    { data },
    { headers: { ...internalHeaders, "Content-Type": "application/json" }, timeout: 20000 }
  );
}

function queuePush(name, data) {
  // Never push while not hydrated — prevents wiping PostgreSQL with empty cache on boot failure.
  const operation = !storeHydrated
    ? Promise.reject(new Error(`Store not hydrated: ${name}`))
    : storeWriteChain.then(() => pushStore(name, data));
  storeWriteChain = operation.catch(err => console.error(`❌ Failed to persist ${name}:`, err.response?.data || err.message));
  // Legacy callers may be fire-and-forget; awaited callers still receive failure.
  operation.catch(() => {});
  return operation;
}

// Every caller gets an independent view. Its baseline travels with that view,
// so a delayed command can only revoke keys it actually observed, never keys
// created by another bot after its snapshot was read.
const keyViews = new WeakMap();
const BOT_KEY_CACHE_ENTRIES = 1000;
const BOT_KEY_CACHE_BYTES = 1024 * 1024;
function retainRecentKeys(input) {
  const entries = [];
  let bytes = 0;
  const keys = Array.isArray(input) ? input : [];
  for (let i = keys.length - 1; i >= 0 && entries.length < BOT_KEY_CACHE_ENTRIES; i--) {
    const key = keys[i];
    if (!key || typeof key !== "object" || Array.isArray(key)) continue;
    const size = Buffer.byteLength(JSON.stringify(key), "utf8") * 3 + 128;
    if (bytes + size > BOT_KEY_CACHE_BYTES) continue;
    bytes += size;
    entries.push(key);
  }
  return entries.reverse();
}
const keyId = k => JSON.stringify([String(k?.scriptId || ""), String(k?.key || "").toLowerCase().trim()]);
function copyKeys(keys) { return JSON.parse(JSON.stringify(Array.isArray(keys) ? keys : [])); }
function readKeys() {
  const view = copyKeys(storeCache.keys);
  keyViews.set(view, copyKeys(view));
  return view;
}
function writeKeys(data, originalView = data) {
  const keys = Array.isArray(data) ? data.map((k) => ({
    ...k,
    key: String(k.key || "").toLowerCase().trim(),
    scriptId: k.scriptId != null ? String(k.scriptId) : k.scriptId,
    userId: k.userId != null ? String(k.userId) : k.userId,
  })) : [];
  const before = keyViews.get(originalView) || [];
  const old = new Map(before.map(k => [keyId(k), k]));
  const next = new Map(keys.map(k => [keyId(k), k]));
  const ref = k => ({ key: String(k.key || "").toLowerCase().trim(), scriptId: String(k.scriptId || "") });
  const changes = {
    add: keys.filter(k => !old.has(keyId(k))),
    remove: before.filter(k => !next.has(keyId(k))).map(ref),
    reset: keys.filter(k => {
      const previous = old.get(keyId(k));
      if (!previous) return false;
      return ((Date.parse(k.lastHwidReset || "") || 0) > (Date.parse(previous.lastHwidReset || "") || 0)) ||
        (!!previous.hwid && !k.hwid) ||
        (Array.isArray(previous.hwids) && previous.hwids.length > 0 && Array.isArray(k.hwids) && k.hwids.length === 0);
    }).map(ref),
  };
  return writeKeyChanges(changes);
}

// Additions and committed server-side revocations do not need two deep copies
// of the entire shared key store. Keep readKeys/writeKeys for snapshot-diff
// callers, and send explicit deltas for commands that already know the changes.
function writeKeyChanges(changes) {
  if (!storeHydrated) return Promise.reject(new Error("Key store is not ready"));
  if (!changes.add.length && !changes.remove.length && !changes.reset.length) return Promise.resolve();
  const operation = storeWriteChain.then(async () => {
    const response = await axios.post(`${CONFIG.apiBase}/api/internal/store/keys`, { changes, includeKeys: false },
      { headers: { ...internalHeaders, "Content-Type": "application/json" }, timeout: 20000 });
    if (Array.isArray(response?.data?.keys)) storeCache.keys = retainRecentKeys(response.data.keys);
    else {
      // Older test/migration stubs can acknowledge without returning a snapshot.
      const removed = new Set(changes.remove.map(keyId));
      const resets = new Set(changes.reset.map(keyId));
      const current = (Array.isArray(storeCache.keys) ? storeCache.keys : [])
        .filter(k => !removed.has(keyId(k)))
        .map(k => resets.has(keyId(k)) ? { ...k, hwid: null, hwids: [], lastHwidReset: new Date().toISOString() } : k);
      const known = new Set(current.map(keyId));
      for (const k of changes.add) if (!known.has(keyId(k))) current.push(k);
      storeCache.keys = retainRecentKeys(current);
    }
  });
  storeWriteChain = operation.catch(err => console.error("❌ Failed to persist key changes:", err.response?.data || err.message));
  return operation;
}

function readConfig() {
  return storeCache.botconfig && typeof storeCache.botconfig === "object" ? storeCache.botconfig : {};
}
function writeConfig(data) {
  storeCache.botconfig = data && typeof data === "object" ? data : {};
  return queuePush("botconfig", storeCache.botconfig);
}

function readBlacklist() { return Array.isArray(storeCache.blacklist) ? storeCache.blacklist : []; }
function writeBlacklist(data) {
  storeCache.blacklist = Array.isArray(data) ? data : [];
  return queuePush("blacklist", storeCache.blacklist);
}

function readPremium() {
  return storeCache.premium && typeof storeCache.premium === "object" ? storeCache.premium : {};
}
const PREMIUM_BATCH_SIZE = 250;
async function grantPremiumBatch(userIds, { plan, expiry, skipExisting, grantedBy }) {
  const response = await axios.post(`${CONFIG.apiBase}/api/premium/set`, {
    userIds, plan, expiry, skipExisting, grantedBy,
  }, { headers: internalHeaders, timeout: 30000 });
  const data = response?.data;
  const requested = new Set(userIds);
  const processed = [...(Array.isArray(data?.grantedUserIds) ? data.grantedUserIds : []),
    ...(Array.isArray(data?.skippedUserIds) ? data.skippedUserIds : [])];
  if (!data?.success || !data.entries || typeof data.entries !== "object" || Array.isArray(data.entries) ||
      processed.length !== requested.size || new Set(processed).size !== requested.size ||
      processed.some(id => !requested.has(id) || !Object.prototype.hasOwnProperty.call(data.entries, id))) {
    throw new Error("Premium update was not confirmed by the server");
  }
  // Cache only the confirmed per-user updates; never push an old whole-store
  // snapshot that can erase other users' Premium access.
  const updated = { ...readPremium() };
  for (const id of processed) updated[id] = data.entries[id];
  storeCache.premium = updated;
  return data;
}

// Paginate Discord's member API without filling the bot's member cache. A
// role's cached member collection can omit offline or not-yet-cached users.
async function premiumRoleMemberIds(interaction, roleId) {
  const found = new Set();
  const startedAt = Number.isFinite(interaction.createdTimestamp) ? interaction.createdTimestamp : Date.now();
  const deadline = startedAt + 14 * 60 * 1000;
  let after = 0n, total = 0;
  while (true) {
    if (Date.now() >= deadline) throw new Error("Member retrieval exceeded the interaction time limit");
    const query = new URLSearchParams({ limit: "1000", after: after.toString() });
    const page = await interaction.client.rest.get(Routes.guildMembers(interaction.guildId), { query });
    if (!Array.isArray(page) || page.length > 1000) throw new Error("Invalid member list");
    let highest = after;
    const pageIds = new Set();
    for (const member of page) {
      const id = String(member?.user?.id || "");
      if (!/^\d{1,20}$/.test(id) || !Array.isArray(member.roles) || pageIds.has(id)) {
        throw new Error("Incomplete member record");
      }
      const snowflake = BigInt(id);
      if (snowflake <= after) throw new Error("Invalid member pagination");
      if (snowflake > highest) highest = snowflake;
      pageIds.add(id);
      if (!member.user.bot && member.roles.some(id => String(id) === roleId)) found.add(id);
    }
    total += page.length;
    if (page.length < 1000) break;
    if (highest === after) throw new Error("Invalid member pagination");
    after = highest;
  }
  if (Number.isSafeInteger(interaction.guild.memberCount) && interaction.guild.memberCount > total) {
    throw new Error("Incomplete member list");
  }
  return [...found];
}

function readCooldowns() {
  return storeCache.hwid_cooldowns && typeof storeCache.hwid_cooldowns === "object"
    ? storeCache.hwid_cooldowns
    : {};
}
function writeCooldowns(data) {
  storeCache.hwid_cooldowns = data && typeof data === "object" ? data : {};
  return queuePush("hwid_cooldowns", storeCache.hwid_cooldowns);
}

function normalizeLoadedKeys(keys) {
  // Data from axios/local JSON is newly parsed and not shared with a previous
  // snapshot. Normalize in place instead of allocating a second object per key.
  for (const k of keys) {
    k.key = String(k.key || "").toLowerCase().trim();
    if (k.scriptId != null) k.scriptId = String(k.scriptId);
    if (k.userId != null) k.userId = String(k.userId);
  }
  return keys;
}

async function initStoreFromServer() {
  const specs = [
    ["botconfig", CONFIG_FILE, {}],
    ["blacklist", BLACKLIST_FILE, []],
    ["premium", PREMIUM_FILE, {}],
    ["hwid_cooldowns", HWID_COOLDOWN_FILE, {}],
  ];

  const maxAttempts = 8;
  let localKeyMigrationUnconfirmed = false;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const status = await axios.get(`${CONFIG.apiBase}/api/internal/key-store-status`, { headers: internalHeaders, timeout: 20000 });
      if (typeof status.data?.empty !== "boolean") throw new Error("Invalid key store status");
      if (status.data.empty) {
        const local = localRead(KEYS_FILE, []);
        if (!isEmptyStore(local, [])) {
          console.log("⬆️  Migrating local keys → PostgreSQL");
          localKeyMigrationUnconfirmed = true;
          await pushStore("keys", local);
          localKeyMigrationUnconfirmed = false;
          storeCache.keys = normalizeLoadedKeys(retainRecentKeys(local));
        } else storeCache.keys = [];
      } else {
        if (localKeyMigrationUnconfirmed) {
          console.warn("Local key migration was not confirmed and the committed store is no longer empty. Preserve the local file and reconcile it safely before retrying.");
          localKeyMigrationUnconfirmed = false;
        }
        // Authorization and listing use committed endpoints, not this small
        // best-effort recent cache. Keep existing keys solely in PostgreSQL.
        storeCache.keys = [];
      }
      for (const [name, file, fallback] of specs) {
        let data = await pullStore(name);

        // One-time migrate local → PG only if server is empty and local has data
        if (isEmptyStore(data, fallback)) {
          const local = localRead(file, fallback);
          if (!isEmptyStore(local, fallback)) {
            console.log(`⬆️  Migrating local ${name} → PostgreSQL`);
            await pushStore(name, local);
            data = local;
          }
        }

        storeCache[name] = data ?? fallback;
        console.log(`✅ Store loaded: ${name}`);
      }

      storeHydrated = true;
      console.log(`🔑 Key store ready | panels guilds: ${Object.keys(readConfig()).length}`);
      return;
    } catch (err) {
      console.error(`⚠️  Store load attempt ${attempt}/${maxAttempts} failed:`, err.response?.data || err.message);
      if (attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
  }

  // Last resort: local files for READ only — do NOT mark hydrated (blocks push wipe)
  console.error("❌ Could not hydrate store from server. Using local read-only fallback (writes disabled until restart succeeds).");
  storeCache.keys = normalizeLoadedKeys(retainRecentKeys(localRead(KEYS_FILE, [])));
  for (const [name, file, fallback] of specs) {
    storeCache[name] = localRead(file, fallback);
  }
  storeHydrated = false;
}

function isPremiumLocal(userId) {
  if (isBotOwner(userId)) return true;
  const p = readPremium();
  const entry = p[String(userId)];
  if (!entry) return false;
  if (entry.expiry && !(new Date(entry.expiry) > new Date())) return false;
  return PLAN.rank(entry.plan || 'premium') > 0;
}
function isUltraLocal(userId) {
  if (isBotOwner(userId)) return true;
  const p = readPremium();
  const entry = p[String(userId)];
  if (!entry) return false;
  if (entry.expiry && !(new Date(entry.expiry) > new Date())) return false;
  return PLAN.rank(entry.plan) >= 3;
}

async function checkPremium(userId) {
  if (isBotOwner(userId)) return true;
  try {
    const res = await axios.get(`${CONFIG.apiBase}/api/premium/status`, {
      headers: internalHeaders, params: { userId }, timeout: 8000
    });
    return res.data.premium === true;
  } catch {
    return isPremiumLocal(userId);
  }
}
async function checkUltra(userId) {
  if (isBotOwner(userId)) return true;
  try {
    const res = await axios.get(`${CONFIG.apiBase}/api/premium/status`, {
      headers: internalHeaders, params: { userId }, timeout: 8000
    });
    return res.data.ultra === true || PLAN.rank(res.data.plan) >= 3;
  } catch {
    return isUltraLocal(userId);
  }
}
async function getPlanInfo(userId) {
  try {
    const res = await axios.get(`${CONFIG.apiBase}/api/premium/status`, {
      headers: internalHeaders, params: { userId }, timeout: 8000
    });
    return {
      premium: !!res.data.premium,
      ultra: !!res.data.ultra || PLAN.rank(res.data.plan) >= 3,
      plan: res.data.plan || (res.data.premium ? "premium" : "free"),
    };
  } catch {
    const entry = PLAN.activeEntry(readPremium(), userId, {admin:isBotOwner(userId)}), plan = entry?.plan || 'free';
    return {premium:plan !== 'free', ultra:PLAN.rank(plan) >= 3, plan};
  }
}

function premiumRequiredReply(commandName, extraNote) {
  const embed = new EmbedBuilder()
    .setTitle("👑 Premium Feature")
    .setDescription(
      `The command \`/${commandName}\` is only available for **Kingmor Premium** users.\n\n` +
      `**Why upgrade?**\n` +
      `• 📜 **10 scripts** (Free: 3)\n` +
      `• 🎛️ \`/setuppanel\` — panel limits (Free: 5 · Premium: 15 · Ultra: 30 · Super Premium: unlimited)\n` +
      `• 🚫 \`/blacklistrole\` — blacklist roles\n` +
      `• 🔓 \`/unblacklist role\` — unblacklist roles\n` +
      `• ⏱️ \`/cooldownhwid\` — custom HWID reset cooldown\n` +
      `• 🔄 \`/resethwiduser\` — reset HWID for any user\n\n` +
      `**Price:**\n` +
      `🇮🇩 Premium ${PREMIUM_INFO.priceIDR} / Ultra ${PREMIUM_INFO.ultraPriceIDR}\n` +
      `🌍 Premium ${PREMIUM_INFO.priceUSD} / Ultra ${PREMIUM_INFO.ultraPriceUSD}\n\n` +
      `**How to buy:**\n` +
      `1. Join our Discord server\n` +
      `2. Open a **ticket** in the ticket channel\n` +
      `3. Pay and receive a **Premium key** from staff\n` +
      `4. Redeem it on the website: ${CONFIG.apiBase}/redeem`
    )
    .setColor(EMBED_COLOR)
    .setFooter({ text: "Kingmor 👑" });

  if (extraNote) embed.addFields({ name: "ℹ️ Note", value: extraNote });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel("💎 Buy Premium")
      .setStyle(ButtonStyle.Link)
      .setURL(PREMIUM_INFO.discord)
  );

  return { embeds: [embed], components: [row], flags: MessageFlags.Ephemeral };
}

// ==================== DURATION HELPERS ====================
function parseDuration(str) {
  const m = String(str).trim().toLowerCase().match(/^(\d+)\s*(s|m|h|d|w)?$/);
  if (!m) return null;
  const n = parseInt(m[1]);
  const unit = (m[2] || "m").toLowerCase();
  const mult = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 }[unit];
  const ms = n * mult;
  return Number.isSafeInteger(n) && Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}
// Whitelist uses `min` for minutes and `m` for months. Keep the older
// cooldown parser above unchanged: there `m` still means minutes.
// A month is 30 days and a year is 365 days, independent of calendar dates.
function parseWhitelistDuration(input, now = Date.now()) {
  const value = String(input ?? "").trim().toLowerCase();
  if (["lifetime", "forever", "perm", "permanent"].includes(value)) return { ms: null, label: "Lifetime" };
  const match = value.match(/^(\d+)\s*(s|min|h|d|w|m|y)?$/);
  if (!match) return null;
  const amount = Number(match[1]), unit = match[2] || "d";
  const units = { s: [1000, "second"], min: [60000, "minute"], h: [3600000, "hour"],
    d: [86400000, "day"], w: [604800000, "week"], m: [30 * 86400000, "month"], y: [365 * 86400000, "year"] };
  const ms = amount * units[unit][0];
  if (!Number.isSafeInteger(amount) || amount <= 0 || !Number.isSafeInteger(ms) ||
      !Number.isFinite(now) || now + ms > 8640000000000000) return null;
  return { ms, label: `${amount} ${units[unit][1]}${amount === 1 ? "" : "s"}` };
}
function formatDuration(ms) {
  if (ms >= 604800000) return `${(ms / 604800000).toFixed(2)} week(s)`;
  if (ms >= 86400000) return `${(ms / 86400000).toFixed(2)} day(s)`;
  if (ms >= 3600000) return `${(ms / 3600000).toFixed(2)} hour(s)`;
  if (ms >= 60000) return `${(ms / 60000).toFixed(2)} minute(s)`;
  return `${(ms / 1000).toFixed(0)} second(s)`;
}

// ==================== BLACKLIST HELPERS ====================
function isBlacklisted(userId, scriptId = null) {
  return readBlacklist().some(b => {
    if (b.type === "role") return false;
    if (String(b.userId) !== String(userId)) return false;
    // Legacy global blacklist (no scriptId) blocks all scripts
    if (!b.scriptId) return true;
    // Per-script blacklist
    if (scriptId && String(b.scriptId) === String(scriptId)) return true;
    return false;
  });
}
function isRoleBlacklisted(roleId, scriptId = null) {
  return readBlacklist().some(b => {
    if (b.type !== "role") return false;
    if (String(b.roleId) !== String(roleId)) return false;
    if (!b.scriptId) return true;
    if (scriptId && String(b.scriptId) === String(scriptId)) return true;
    return false;
  });
}
async function checkUserBlacklisted(interaction, scriptId = null) {
  if (isBlacklisted(interaction.user.id, scriptId)) return "user";
  if (!interaction.guild) return null;
  // Skip expensive member fetch when no role blacklists exist for this script
  const hasRoleBl = readBlacklist().some((b) => {
    if (b.type !== "role") return false;
    if (!b.scriptId) return true;
    return scriptId && String(b.scriptId) === String(scriptId);
  });
  if (!hasRoleBl) return null;
  try {
    const member = interaction.member
      || await interaction.guild.members.fetch(interaction.user.id);
    const roles = member.roles?.cache || member.roles;
    const roleIds = Array.isArray(roles) ? roles : roles.keys();
    for (const roleId of roleIds) {
      if (isRoleBlacklisted(roleId, scriptId)) return roleId;
    }
  } catch {}
  return null;
}

async function redeemRoleIds(interaction) {
  try {
    let member = interaction.member;
    if (!member?.roles && interaction.guild) member = await interaction.guild.members.fetch(interaction.user.id);
    const roles = member?.roles?.cache || member?.roles;
    const ids = new Set();
    let verified = false;
    if (Array.isArray(roles)) {
      roles.forEach(id => ids.add(String(id)));
      verified = true;
    } else if (roles && typeof roles.keys === "function") {
      for (const id of roles.keys()) ids.add(String(id));
      verified = true;
    }
    // GuildMember.roles.cache can omit role objects missing from the guild cache.
    if (Array.isArray(member?._roles)) {
      member._roles.forEach(id => ids.add(String(id)));
      verified = true;
    }
    if (verified) {
      if (interaction.guildId) ids.add(String(interaction.guildId)); // @everyone
      return Array.from(ids);
    }
  } catch (err) {
    console.warn("Could not read member roles for redeem:", err?.message || err);
  }
  // The server rejects the claim if a relevant role blacklist exists and
  // Discord roles could not be verified.
  return null;
}

async function readCommittedBotKeys(scriptId = null) {
  const response = await axios.get(`${CONFIG.apiBase}/api/keys/internal`, {
    headers: internalHeaders, ...(scriptId ? { params: { scriptId: String(scriptId) } } : {}), timeout: 10000,
  });
  if (!Array.isArray(response.data)) throw new Error("Invalid key store response");
  return response.data;
}

function cacheRedeemedKeys(redeemed) {
  const updates = new Map();
  for (const keyData of redeemed) {
    const key = String(keyData.key || "").toLowerCase().trim();
    const scriptId = String(keyData.scriptId);
    const updated = { ...keyData, key, scriptId, userId: String(keyData.userId) };
    updates.set(keyId(updated), updated);
  }
  const keys = Array.isArray(storeCache.keys) ? storeCache.keys.slice() : [];
  for (let i = 0; i < keys.length && updates.size; i++) {
    const id = keyId(keys[i]);
    if (updates.has(id)) { keys[i] = updates.get(id); updates.delete(id); }
  }
  for (const value of updates.values()) keys.push(value);
  // This is only a cache update; never push a stale whole-store snapshot here.
  storeCache.keys = retainRecentKeys(keys);
}

// ==================== MISC HELPERS ====================
function generateKey() {
  // 160 bits from the OS CSPRNG; preserve the existing 40-character format.
  return crypto.randomBytes(20).toString("hex");
}

function memberRoleIds(member) {
  const roles = member?.roles;
  if (!roles) return [];
  if (typeof roles.cache?.keys === 'function') return STAFF.sanitizeRoleIds([...roles.cache.keys()]);
  if (Array.isArray(roles)) return STAFF.sanitizeRoleIds(roles.map(id => String(id)));
  if (typeof roles.cache?.has === 'function') return [];
  return STAFF.sanitizeRoleIds(String(roles).split(','));
}
function isGuildAdmin(member) {
  const permissions = member?.permissions;
  if (typeof permissions?.has === 'function' && permissions.has(PermissionFlagsBits.Administrator)) return true;
  try {
    if ((typeof permissions === 'string' || typeof permissions === 'bigint') &&
        (BigInt(permissions) & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator) return true;
  } catch {}
  return false;
}
// Server appearance authority is deliberately separate from delegated script
// roles and bot-operator IDs. It never grants access to anyone else's scripts.
function canManageGuildAppearance(interaction) {
  if (!interaction.guild || !interaction.guildId || String(interaction.guild.id) !== String(interaction.guildId)) return false;
  if (interaction.guild.ownerId && String(interaction.guild.ownerId) === String(interaction.user.id)) return true;
  const permissions = interaction.memberPermissions ?? interaction.member?.permissions;
  try {
    if (typeof permissions?.has === 'function') {
      return permissions.has(PermissionFlagsBits.Administrator) || permissions.has(PermissionFlagsBits.ManageGuild);
    }
    if (typeof permissions === 'string' || typeof permissions === 'bigint') {
      const bits = BigInt(permissions);
      if (bits < 0n) return false;
      return (bits & PermissionFlagsBits.Administrator) !== 0n || (bits & PermissionFlagsBits.ManageGuild) !== 0n;
    }
  } catch { /* An absent/malformed permission snapshot cannot authorize a write. */ }
  return false;
}
function staffRolesFor(guildId) {
  return STAFF.roleMapForGuild(readConfig(), guildId);
}
// Owner ids whose scripts this member may manage through a delegated role.
function staffOwners(member, guildId) {
  return STAFF.ownersForActor(memberRoleIds(member), staffRolesFor(guildId));
}
/** True when the actor owns the script or holds a role that owner delegated. */
function coversOwner(interaction, ownerId) {
  const id = String(ownerId || "");
  if (!id) return false;
  if (id === String(interaction.user.id)) return true;
  return staffOwners(interaction.member, interaction.guildId).has(id);
}
/** Own scripts plus every script of an owner who delegated to this member. */
async function manageableScripts(interaction) {
  const delegated = staffOwners(interaction.member, interaction.guildId);
  const catalog = await guildScriptCandidates(interaction);
  return catalog.filter(sc => String(sc.ownerId) === String(interaction.user.id) || delegated.has(String(sc.ownerId)));
}
const scriptToolChecks = new WeakMap();
async function canUseScriptTools(interaction) {
  if (!interaction?.guild || !interaction.guildId) return false;
  if (hasPermission(interaction.member, interaction.guildId)) return true;
  if (!scriptToolChecks.has(interaction)) scriptToolChecks.set(interaction,
    fetchScriptChoices(interaction, {scope: 'owner-only', timeout: 2000})
      .then(page => page.total > 0).catch(() => false));
  return scriptToolChecks.get(interaction);
}
function hasPermission(member, guildId) {
  if (!member || !guildId) return false;
  if (isGuildAdmin(member)) return true;
  const roleIds = memberRoleIds(member);
  const roleId = readConfig()[guildId]?.whitelistRole;
  if (roleId && roleIds.includes(String(roleId))) return true;
  // A role delegated by a script owner may run the panel commands for that
  // owner's scripts; script-level scoping happens in the picker and the server.
  return STAFF.hasDelegatedRole(roleIds, staffRolesFor(guildId));
}

function validLogsWebhook(input) {
  return !!discordWebhookUrl(input);
}
async function saveExecutionWebhook(scriptId, userId, url, guildId) {
  const { data } = await axios.post(`${CONFIG.apiBase}/api/webhook/set`,
    { scriptId: String(scriptId), userId: String(userId), url, guildId: String(guildId) },
    { headers: internalHeaders, timeout: 8000 });
  if (data?.success !== true) throw new Error('Webhook update was not confirmed');
  // Reflect only the confirmed per-script change locally; never push another
  // full configuration snapshot as part of this command.
  const config = readConfig();
  storeCache.botconfig = { ...config, webhooks: { ...config.webhooks, [String(scriptId)]: url } };
}
function executionWebhookReply(scriptName) {
  const name = displayScriptName(scriptName).replace(/([\\*_~`|])/g, '\\$1');
  return { content: `✅ Private run logs: **${name}**.`,
    components: [], allowedMentions: { parse: [] } };
}
let pendingActivityLogs = 0;
function logInteractionAttempt(interaction) {
  if (!interaction.guildId || pendingActivityLogs >= 20) return;
  const webhook = readConfig()[interaction.guildId]?.logsWebhookUrl;
  if (!validLogsWebhook(webhook)) return;
  let kind, action;
  if (interaction.isChatInputCommand()) { kind = 'command'; action = interaction.commandName; }
  else if (interaction.isButton()) { kind = 'button'; action = String(interaction.customId || '').split(':')[0]; }
  else if (interaction.isModalSubmit()) { kind = 'modal'; action = 'submitted'; }
  else if (interaction.isStringSelectMenu()) { kind = 'selection'; action = 'submitted'; }
  else return;
  action = /^[a-z0-9_-]{1,32}$/i.test(action || '') ? action : 'other';
  const actor = /^[0-9]{5,22}$/.test(String(interaction.user?.id || '')) ? String(interaction.user.id) : 'unknown';
  const channel = /^[0-9]{5,22}$/.test(String(interaction.channelId || '')) ? String(interaction.channelId) : 'unknown';
  // Attempts only: never send command options, keys, HWIDs, source, or webhook URL.
  pendingActivityLogs++;
  Promise.resolve().then(() => axios.post(webhook, {
    content: `Attempt · ${kind} \`${action}\` · ${actor} · #${channel}`,
    allowed_mentions: { parse: [] }
  }, { timeout: 3000, maxRedirects: 0 })).catch(() => {}).finally(() => { pendingActivityLogs--; });
}

/** Validate a role from slash options. Returns { ok, role, error }. */
function validateRoleOption(interaction, role, { allowEveryone = false, allowManaged = false } = {}) {
  if (!role || !role.id) {
    return { ok: false, role: null, error: "❌ Please select a valid role from **this server**." };
  }
  if (!allowEveryone && interaction.guild && String(role.id) === String(interaction.guildId)) {
    return { ok: false, role: null, error: "❌ You cannot use @everyone for this command." };
  }
  if (role.managed && !allowManaged) {
    return { ok: false, role: null, error: "❌ That role is managed by a bot/integration and cannot be assigned." };
  }
  // Ensure role belongs to this guild when possible
  if (interaction.guild && role.guild && role.guild.id !== interaction.guild.id) {
    return { ok: false, role: null, error: "❌ That role is not from this server." };
  }
  return { ok: true, role, error: null };
}

function guildPanelForScript(guildId, scriptId) {
  const guild = readConfig()[String(guildId)] || {};
  const panel = guild.panels?.[String(scriptId)];
  if (panel?.channelId) return { scriptId: String(scriptId), ownerId: panel.ownerId || null, channelId: String(panel.channelId) };
  if (String(guild.panelScriptId || "") === String(scriptId) && guild.panelChannelId) {
    return { scriptId: String(scriptId), ownerId: guild.panelOwnerId || null, channelId: String(guild.panelChannelId) };
  }
  return null;
}
function guildPanelScriptIds(guildId) {
  const guild = readConfig()[String(guildId)] || {};
  const ids = Object.keys(guild.panels || {}).filter(id => guild.panels[id]?.channelId);
  if (guild.panelScriptId && guild.panelChannelId && !ids.includes(String(guild.panelScriptId))) ids.push(String(guild.panelScriptId));
  return ids;
}
const MANAGER_SCRIPT_COMMANDS = new Set(['whitelist', 'blacklist', 'blacklistrole', 'unblacklist',
  'revoke', 'unwhitelist', 'compensate', 'userinfo', 'resethwid', 'setuppanel']);
const SELF_SCRIPT_COMMANDS = new Set(['script', 'getrole', 'reset-hwid', 'cookie']);
const OWNER_SCRIPT_COMMANDS = new Set(['genkey', 'keydrop']);
const LEGACY_SCRIPT_COMMANDS = new Set(['panelcheck','setbuyerrole','deletescript','freemode','setwebhook','cooldownhwid','resethwiduser']);

async function deferEphemeral(interaction) {
  if (interaction.deferred || interaction.replied) return true;
  try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); return true; }
  catch (err) { console.error('Discord acknowledgement failed:', err?.message || err); return false; }
}
function respondEphemeral(interaction, content) {
  return (interaction.deferred || interaction.replied
    ? interaction.editReply({ content, components: [] })
    : interaction.reply({ content, flags: MessageFlags.Ephemeral })).catch(() => {});
}
function activeBotKey(key) {
  if (!key?.expiry) return true;
  const expiry = new Date(key.expiry).getTime();
  return Number.isFinite(expiry) && expiry > Date.now();
}
function notWhitelisted(interaction) {
  const embed = new EmbedBuilder().setColor(EMBED_COLOR)
    .setDescription(notWhitelistedMessage);
  const redeem = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("redeem_key").setLabel("Redeem Key").setStyle(ButtonStyle.Success));
  const payload = { content: null, embeds: [embed], components: [redeem] };
  return (interaction.deferred || interaction.replied
    ? interaction.editReply(payload)
    : interaction.reply({ ...payload, flags: MessageFlags.Ephemeral })).catch(() => {});
}

async function fetchScriptChoices(interaction, { scope = 'manager', scriptId = '', search = '', offset = 0, timeout = 8000 } = {}) {
  const actorRoles = memberRoleIds(interaction.member);
  const params = { guildId: String(interaction.guildId), actorId: String(interaction.user.id), scope, offset };
  if (actorRoles.length) params.actorRoles = actorRoles.join(',');
  if (scriptId) params.scriptId = String(scriptId);
  if (search) params.search = String(search).slice(0, 100);
  const { data } = await axios.get(`${CONFIG.apiBase}/api/internal/script-choices`, { headers: internalHeaders, params, timeout });
  const actorId = String(interaction.user.id);
  // Scripts of owners who delegated to one of this member's roles are allowed
  // exactly like the member's own scripts (minus panel-only scopes).
  const delegated = interaction.guildId ? staffOwners(interaction.member, interaction.guildId) : new Set();
  const allowedOwner = ownerId => String(ownerId) === actorId || delegated.has(String(ownerId));
  if (!data || !Array.isArray(data.scripts) || data.scripts.length > 25 ||
      !Number.isSafeInteger(data.total) || data.total < data.scripts.length || data.offset !== offset ||
      new Set(data.scripts.map(s => s?.id)).size !== data.scripts.length ||
      data.scripts.some(s => !s || typeof s.id !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(s.id) ||
        typeof s.name !== 'string' || !s.name || (scriptId && s.id !== String(scriptId)) ||
        (!GUILD_SCOPE.isInGuild(s, interaction.guildId) && !(s.unassigned === true && s.guildId == null && String(s.ownerId) === actorId && !['panel','owner-panel','owned-panel'].includes(scope))) ||
        (scope === 'manager' && !allowedOwner(s.ownerId)) ||
        (scope === 'panel' && !s.panelChannelId) ||
        (scope === 'owner' && !allowedOwner(s.ownerId)) ||
        (['owner-only','owned-panel'].includes(scope) && String(s.ownerId) !== actorId) ||
        (scope === 'owner-panel' && (!s.panelChannelId || !allowedOwner(s.ownerId))) ||
        (scope === 'owned-panel' && !s.panelChannelId))) {
    throw new Error('Invalid script catalog response');
  }
  return data;
}
async function guildScriptCandidates(interaction, explicitId = "") {
  if (!interaction.guild || !interaction.guildId || !await canUseScriptTools(interaction)) return [];
  return (await fetchScriptChoices(interaction, { scriptId: explicitId })).scripts;
}
async function guildScriptForCommand(interaction, scope = 'manager') {
  const explicit = String(interaction.options.getString('script') || '').trim();
  let page;
  try { page = await fetchScriptChoices(interaction, { scope, scriptId: explicit }); }
  catch (err) {
    console.warn('Script list unavailable:', describeAxiosError(err));
    return { error: '❌ Could not load scripts from the website. Check the server and try again.' };
  }
  if (!page.scripts.length) return { error: explicit
    ? '❌ That script is not available. Choose a name from the script list.'
    : '📭 No eligible scripts found. Upload a script on the website with this Discord account, then run /setuppanel. No manual bind is needed for a new upload.' };
  if (!explicit) {
    await showScriptPicker(interaction, scope, page);
    return { pending: true };
  }
  return { script: page.scripts[0] };
}
async function guildAccessRequest(interaction, scriptId, payload) {
  const actorRoles = memberRoleIds(interaction.member);
  const response = await axios.post(`${CONFIG.apiBase}/api/internal/guild-access`, {
    ...payload, guildId: String(interaction.guildId), scriptId: String(scriptId), actorId: String(interaction.user.id),
    ...(actorRoles.length ? { actorRoles } : {}),
  }, { headers: internalHeaders, timeout: 30000 });
  if (!response?.data?.success) throw new Error("Access operation was not confirmed");
  return response.data;
}

/** Ask the server to add/remove/list delegated staff roles for one owner. */
async function staffRoleRequest(interaction, { action, ownerId, roleId }) {
  const admin = isGuildAdmin(interaction.member);
  const response = await axios.post(`${CONFIG.apiBase}/api/internal/staff-roles`, {
    action, guildId: String(interaction.guildId), ownerId: String(ownerId),
    roleId: roleId ? String(roleId) : '', actorId: String(interaction.user.id), admin,
  }, { headers: internalHeaders, timeout: 20000 });
  if (action !== 'list') {
    // The server wrote botconfig; refresh our cached view so the new role is
    // honoured by hasPermission() without waiting for the next store sync.
    try { storeCache.botconfig = await pullStore('botconfig'); } catch {}
  }
  return response?.data || {};
}
function roleLabel(guild, roleId) {
  const role = guild?.roles?.cache?.get?.(String(roleId));
  return role ? `<@&${roleId}>` : `\`${roleId}\``;
}

function getGuildPanelScript(guildId) {
  // Legacy single-panel helper (first panel found)
  const cfg = readConfig()[guildId] || {};
  if (cfg.panels && typeof cfg.panels === "object") {
    const ids = Object.keys(cfg.panels);
    if (ids.length > 0) {
      const sid = ids[0];
      const p = cfg.panels[sid];
      return { scriptId: sid, ownerId: p.ownerId || null, channelId: p.channelId || null };
    }
  }
  const scriptId = cfg.panelScriptId;
  const ownerId = cfg.panelOwnerId;
  if (!scriptId) return null;
  return { scriptId, ownerId: ownerId || null, channelId: cfg.panelChannelId || null };
}

/** Find panel for a specific script across all guilds. Returns { guildId, channelId, ownerId, scriptId } or null */
function findPanelForScript(scriptId) {
  const cfg = readConfig();
  for (const guildId of Object.keys(cfg)) {
    const g = cfg[guildId];
    if (!g) continue;
    if (g.panels && g.panels[scriptId]) {
      const p = g.panels[scriptId];
      return { guildId, scriptId, channelId: p.channelId, ownerId: p.ownerId || null };
    }
    // Legacy single panel
    if (g.panelScriptId === scriptId && g.panelChannelId) {
      return { guildId, scriptId, channelId: g.panelChannelId, ownerId: g.panelOwnerId || null };
    }
  }
  return null;
}

/** Does this script have a panel set up anywhere? */
function scriptHasPanel(scriptId) {
  return !!findPanelForScript(scriptId);
}

/** Only publish the confirmed, targeted guild change to this bot's cache. */
async function panelConfigRequest(interaction, scriptId, payload) {
  const actorRoles = memberRoleIds(interaction.member);
  const { data } = await axios.post(`${CONFIG.apiBase}/api/internal/panel-config`, {
    ...payload, guildId: String(interaction.guildId), scriptId: String(scriptId), actorId: String(interaction.user.id), actorRoles,
  }, { headers: internalHeaders, timeout: 20000 });
  if (data?.success !== true || !data.guild || typeof data.guild !== 'object' || Array.isArray(data.guild)) throw Error('Panel update was not confirmed');
  storeCache.botconfig = { ...readConfig(), [String(interaction.guildId)]: data.guild };
  return data;
}
async function removePanel(interaction, scriptId) {
  return (await panelConfigRequest(interaction, scriptId, { action: 'remove' })).removed === true;
}

/** Remove panels by Discord message id, including uncached/bulk deletions. */
async function removePanelsByMessageIds(guildId, messageIds) {
  const ids = [...new Set(Array.from(messageIds, String))];
  if (!ids.length) return false;
  let removed = 0;
  for (let i = 0; i < ids.length; i += 100) {
    const { data } = await axios.post(`${CONFIG.apiBase}/api/internal/panel-messages`,
      { guildId: String(guildId), messageIds: ids.slice(i, i + 100) }, { headers: internalHeaders, timeout: 15000 });
    if (data?.success !== true || !data.guild) throw Error('Panel cleanup was not confirmed');
    storeCache.botconfig = { ...readConfig(), [String(guildId)]: data.guild };
    removed += data.removed || 0;
  }
  return removed > 0;
}

function describeAxiosError(err) {
  if (err.response) return `HTTP ${err.response.status} — ${JSON.stringify(err.response.data)}`;
  if (err.request) return `No response from server: ${err.code || err.message}`;
  return err.message;
}

// ==================== PANEL DIAGNOSTICS ====================
const PANEL_NO_PERMISSION = "❌ Only the script owner or their delegated staff can set up this script. Upload using the same Discord account and choose it directly in /setuppanel.";
// Discord embed limits. Validating here turns "Failed to create panel" into a
// message that says exactly what is wrong.
const PANEL_TITLE_LIMIT = 256;
const PANEL_DESCRIPTION_LIMIT = 4096;

function validatePanelText(title, description) {
  const t = String(title ?? "").trim();
  const d = String(description ?? "").trim();
  if (!t) return { ok: false, error: "❌ Panel **title** cannot be empty." };
  if (t.length > PANEL_TITLE_LIMIT) {
    return { ok: false, error: `❌ Panel title is too long (**${t.length}/${PANEL_TITLE_LIMIT}** characters). Shorten it and run \`/setuppanel\` again.` };
  }
  if (!d) return { ok: false, error: "❌ Panel **description** cannot be empty." };
  if (d.length > PANEL_DESCRIPTION_LIMIT) {
    return { ok: false, error: `❌ Panel description is too long (**${d.length}/${PANEL_DESCRIPTION_LIMIT}** characters). Shorten it and run \`/setuppanel\` again.` };
  }
  return { ok: true, title: t, description: d };
}

/** Turn any panel-creation failure into a message that names the real cause. */
function panelFailureMessage(err) {
  const raw = String(err?.message || "");
  const status = err?.response?.status;
  const data = err?.response?.data;
  const detail = data && typeof data === "object" ? String(data.error || data.message || "") : "";
  const code = err?.code || (data && typeof data === "object" ? data.code : undefined);
  if (!storeHydrated || /store not hydrated|key store is not ready|not hydrated/i.test(raw)) {
    return "❌ The bot has not loaded its data from the website yet, so it cannot save the panel.\nCheck that **API_BASE** points to your Kingmor URL and **API_SECRET** is identical to the web server, then restart the bot.";
  }
  if (status === 401 || status === 403) {
    return "❌ The website rejected the bot. **API_SECRET** in the bot `.env` must be exactly the same as the one on the web server.";
  }
  if (status === 404) {
    return "❌ The website endpoint was not found. **API_BASE** should be your Kingmor URL only (for example `https://your-domain.com`), with no path.";
  }
  if (status === 400 && detail) return `❌ The website rejected the panel: ${detail}`;
  if (status === 503 && /store sync|database/i.test(detail || raw)) {
    return "❌ The website could not save the panel because its **database is unavailable**.\nCheck `DATABASE_URL` on the web server and its logs, then try again.";
  }
  if (typeof status === "number" && status >= 500) {
    return `❌ The Kingmor website returned an error (HTTP ${status}${detail ? ` — ${detail}` : ""}). Check the web server logs, then try again.`;
  }
  if (/invalid script catalog response/i.test(raw)) {
    return "❌ The website returned a script list the bot cannot read. Update the bot and the website to the same version, then try again.";
  }
  if (code === 50013 || /missing permissions/i.test(raw)) {
    return "❌ The bot is missing channel permissions. Give its role **View Channel**, **Send Messages**, and **Embed Links** in this channel.";
  }
  if (code === 50001 || /missing access/i.test(raw)) {
    return "❌ The bot cannot access this channel. Grant **View Channel** to the bot's role here.";
  }
  if (code === 50035 || /invalid form body/i.test(raw)) {
    return `❌ Discord rejected the panel embed. Keep the title under **${PANEL_TITLE_LIMIT}** and the description under **${PANEL_DESCRIPTION_LIMIT}** characters.`;
  }
  if (code === 50019 || /cannot send messages/i.test(raw)) {
    return "❌ This channel does not allow messages from the bot. Pick a normal text channel and allow **Send Messages**.";
  }
  if (err?.request && !err?.response) {
    return "❌ The bot could not reach the Kingmor website. Check **API_BASE**, DNS, and that the web server is running.";
  }
  return `❌ Failed to create panel${raw ? `: ${raw.slice(0, 300)}` : "."}`;
}

/** Bot permissions needed to post and maintain a panel in a channel. */
async function panelChannelProblems(channel) {
  const problems = [];
  try {
    const perms = channel?.permissionsFor?.(channel.guild?.members?.me);
    if (perms) {
      if (!perms.has(PermissionFlagsBits.ViewChannel)) problems.push("View Channel");
      if (!perms.has(PermissionFlagsBits.SendMessages)) problems.push("Send Messages");
      if (!perms.has(PermissionFlagsBits.EmbedLinks)) problems.push("Embed Links");
      if (!perms.has(PermissionFlagsBits.ReadMessageHistory)) problems.push("Read Message History");
    } else if (typeof channel?.isTextBased === "function" && !channel.isTextBased()) {
      problems.push("a text channel (this one cannot receive messages)");
    }
  } catch { /* unknown permissions are not a proven problem */ }
  return problems;
}

async function fetchScriptById(scriptId, guildId) {
  if (!guildId) return null;
  try {
    const res = await axios.get(`${CONFIG.apiBase}/api/scripts/internal/${scriptId}`, {
      headers: internalHeaders, params: { guildId: String(guildId) }, timeout: 8000
    });
    return res.data && String(res.data.guildId || '') === String(guildId) ? res.data : null;
  } catch (err) {
    console.error(`❌ fetchScriptById(${scriptId}) failed: ${describeAxiosError(err)}`);
    return null;
  }
}

// ==================== CACHE ====================
const scriptCache = new Map();
const CACHE_TTL = 30000;
const SCRIPT_CACHE_MAX_ENTRIES = 128;
const SCRIPT_CACHE_MAX_BYTES = 4 * 1024 * 1024;
let scriptCacheBytes = 0;

// Responses contain script metadata, not source. Estimate conservatively so a
// single very large owner list cannot occupy the bot's entire cache.
function scriptCacheSize(data) {
  if (!Array.isArray(data)) return Infinity;
  let bytes = 128;
  for (const item of data) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return Infinity;
    bytes += 128;
    for (const value of Object.values(item)) {
      if (value !== null && typeof value === 'object') return Infinity;
      bytes += typeof value === 'string' ? 16 + value.length * 2 : 16;
    }
    if (bytes > SCRIPT_CACHE_MAX_BYTES) return bytes;
  }
  return bytes;
}
function dropScriptCache(key) {
  const old = scriptCache.get(key);
  if (old) scriptCacheBytes -= old.bytes;
  scriptCache.delete(key);
}
function rememberScripts(key, data) {
  dropScriptCache(key);
  const bytes = scriptCacheSize(data);
  if (bytes > SCRIPT_CACHE_MAX_BYTES) return;
  while (scriptCache.size && (scriptCache.size >= SCRIPT_CACHE_MAX_ENTRIES || scriptCacheBytes + bytes > SCRIPT_CACHE_MAX_BYTES)) {
    dropScriptCache(scriptCache.keys().next().value);
  }
  scriptCache.set(key, { data, timestamp: Date.now(), bytes });
  scriptCacheBytes += bytes;
}
function touchScriptCache(key, cached) {
  if (scriptCache.get(key) !== cached) return;
  scriptCache.delete(key);
  scriptCache.set(key, cached);
}
async function getScriptsByOwner(ownerId, { guildId, bypassCache = false, requireFresh = true } = {}) {
  if (!guildId) throw new Error('A server is required to list scripts');
  const cacheKey = `scripts_${ownerId}_${guildId}`;
  const cached = scriptCache.get(cacheKey);
  if (!bypassCache && !requireFresh && cached && (Date.now() - cached.timestamp) < CACHE_TTL) {
    touchScriptCache(cacheKey, cached);
    return cached.data;
  }
  try {
    const res = await axios.get(`${CONFIG.apiBase}/api/scripts/internal`, {
      headers: internalHeaders, params: { ownerId, guildId: String(guildId) }, timeout: 8000
    });
    const data = res.data;
    if (!Array.isArray(data) || data.some(s => !s || String(s.ownerId) !== String(ownerId) || (String(s.guildId || '') !== String(guildId) && !(s.guildId == null && s.unassigned === true)))) {
      throw new Error('Invalid script list');
    }
    rememberScripts(cacheKey, data);
    return data;
  } catch (err) {
    console.error(`❌ getScriptsByOwner(${ownerId}) failed: ${describeAxiosError(err)}`);
    if (requireFresh) throw err;
    if (cached) {
      touchScriptCache(cacheKey, cached);
      console.warn(`⚠️  Using stale cache for ownerId ${ownerId}`);
      return cached.data;
    }
    return [];
  }
}

function clearCache(ownerId) {
  if (ownerId) { for (const key of scriptCache.keys()) if (key.startsWith(`scripts_${ownerId}_`)) dropScriptCache(key); }
  else { scriptCache.clear(); scriptCacheBytes = 0; }
}


async function checkMaintenance() {
  try {
    const response = await axios.get(`${CONFIG.apiBase}/api/maintenance/status`, {
      headers: {'Cache-Control':'no-store'}, timeout:5000,
    });
    if (typeof response.data?.maintenance !== 'boolean') throw Error('Maintenance status unavailable');
    const on = response.data.maintenance;
    return {on, maintenance:on, message:on ? String(response.data.message || 'Kingmor is under maintenance. Please try again later.').slice(0,500) : ''};
  } catch {
    // A failed/malformed status check is not proof that maintenance is OFF.
    // Pause access actions without showing transport/provider details.
    return {on:true, maintenance:null, message:'Kingmor is temporarily unavailable. Please try again later.'};
  }
}
function maintenanceReply(message) {
  return {content:'🛠️ ' + escapeMarkdown(String(message || 'Kingmor is under maintenance. Please try again later.').slice(0,500)),
    components:[], allowedMentions:{parse:[]}};
}
async function replyIfMaintenance(interaction, alreadyUpdated = false) {
  const state = await checkMaintenance();
  if (!state.on) return false;
  const payload = maintenanceReply(state.message);
  if (alreadyUpdated) await interaction.followUp({...payload,flags:MessageFlags.Ephemeral}).catch(() => {});
  else if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {});
  else await interaction.reply({...payload,flags:MessageFlags.Ephemeral}).catch(() => {});
  return true;
}

// ==================== PANEL LIMIT HELPER ====================
async function checkPanelLimit(ownerId, guildId = null, scriptId = null) {
  try {
    const params = { ownerId };
    if (guildId) params.guildId = guildId;
    if (scriptId) params.scriptId = scriptId;
    const res = await axios.get(`${CONFIG.apiBase}/api/panels/count`, {
      headers: internalHeaders, params, timeout: 8000
    });
    return res.data;
  } catch (err) {
    console.error(`❌ checkPanelLimit failed: ${describeAxiosError(err)}`);
    const cfg = readConfig();
    let count = 0;
    const seen = new Set();
    for (const gid of Object.keys(cfg)) {
      const g = cfg[gid];
      if (!g) continue;
      if (g.panels && typeof g.panels === "object") {
        for (const sid of Object.keys(g.panels)) {
          const p = g.panels[sid];
          if (p && String(p.ownerId) === String(ownerId) && !seen.has(sid)) {
            seen.add(sid);
            count++;
          }
        }
      } else if (g.panelScriptId && String(g.panelOwnerId) === String(ownerId) && !seen.has(g.panelScriptId)) {
        seen.add(g.panelScriptId);
        count++;
      }
    }
    const premium = isPremiumLocal(ownerId), ultra = isUltraLocal(ownerId);
    const plan = PLAN.activeEntry(readPremium(), ownerId, {admin:isBotOwner(ownerId)})?.plan || 'free';
    const max = PLAN.limitsFor(plan).panels;
    const panel = guildId && scriptId ? guildPanelForScript(guildId, scriptId) : null;
    const replacing = !!panel && String(panel.ownerId) === String(ownerId);
    return { count, max: Number.isFinite(max) ? max : 'unlimited', premium, ultra, remaining: Number.isFinite(max) ? Math.max(0, max - count) : 'unlimited', canCreate: count < max || replacing, replacing };
  }
}

// ==================== TEMP DATA ====================
// Dropdown state is temporary, never persistent user data. Use one sweep
// instead of a timer per interaction; replacing a session renews its expiry.
class TemporaryStore {
  constructor(ttlMs = 5 * 60 * 1000, maxEntries = 1000, clock = () => Date.now()) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.clock = clock;
    this.entries = new Map();
  }
  set(key, value) {
    const now = this.clock();
    this.prune(now);
    this.entries.delete(key);
    while (this.entries.size >= this.maxEntries) this.entries.delete(this.entries.keys().next().value);
    this.entries.set(key, { value, expires: now + this.ttlMs });
    return this;
  }
  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expires <= this.clock()) { this.entries.delete(key); return undefined; }
    return entry.value;
  }
  delete(key) { return this.entries.delete(key); }
  prune(now = this.clock()) {
    for (const [key, entry] of this.entries) if (entry.expires <= now) this.entries.delete(key);
  }
}
const buyerRoleTempData = new TemporaryStore();
const freeModeTempData = new TemporaryStore();
const webhookTempData = new TemporaryStore();
const cooldownTempData = new TemporaryStore();
const resetHwidUserTempData = new TemporaryStore();
const whitelistTempData = new TemporaryStore();
const scriptPickerTempData = new TemporaryStore();
const temporaryStores = [buyerRoleTempData, freeModeTempData, webhookTempData, cooldownTempData, resetHwidUserTempData, whitelistTempData, scriptPickerTempData];
setInterval(() => { for (const store of temporaryStores) store.prune(); }, 60 * 1000).unref();

// ==================== COOKIE GAMES ====================
// Click-the-cookie minigame. First clicker gets whitelisted on selected script + buyer role.
const cookieGames = new Map(); // messageId -> { channelId, creatorId, scriptId, scriptName, countdown, intervalId, firstClickerId, clickerIds: Set, buttonVisible }

function cookieGameEmbed(game) {
  if (game.firstClickerId) {
    const scriptText = game.scriptName ? `\n📜 **Script:** ${game.scriptName}` : "";
    return new EmbedBuilder()
      .setTitle("🍪 Cookie Game")
      .setDescription(`👑 **First cookie clicker:** <@${game.firstClickerId}>${scriptText}`)
      .setColor(EMBED_COLOR)
      .setFooter({ text: "Kingmor Cookie Game" })
      .setTimestamp();
  }

  return new EmbedBuilder()
    .setTitle("🍪 Cookie Game")
    .setDescription(
      `⏳ **Countdown in ${game.countdown}**${game.scriptName ? `\n📜 **Script:** ${game.scriptName}` : ""}`
    )
    .setColor(EMBED_COLOR)
    .setFooter({ text: "Kingmor Cookie Game" })
    .setTimestamp();
}

function cookieGameComponents(game, messageId) {
  const rows = [];

  // Cookie button (only when countdown reaches 0)
  // Note: Discord only supports predefined button styles (Primary/Secondary/Success/Danger/Link),
  // no custom hex colors. Using Secondary as the neutral purple-adjacent option.
  if (game.buttonVisible) {
    const row = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId(`cookie_click:${messageId}`)
        .setLabel("🍪 Click Cookie!")
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(!!game.firstClickerId)
    );
    rows.push(row);
  }

  return rows;
}

function captureScriptCommand(interaction) {
  const option = (method, name) => typeof interaction.options?.[method] === 'function' ? interaction.options[method](name) : null;
  const user = option('getUser', 'user'), role = option('getRole', 'role');
  return {
    commandName: interaction.commandName, originId: String(interaction.id || ''), createdTimestamp: interaction.createdTimestamp,
    strings: { duration: option('getString', 'duration'), key: option('getString', 'key'), reason: option('getString', 'reason'),
      title: option('getString', 'title'), description: option('getString', 'description') },
    integers: { days: option('getInteger', 'days'), amount: option('getInteger', 'amount') }, booleans: { confirm: option('getBoolean', 'confirm') },
    user: user ? { id: String(user.id), username: user.username || 'User', bot: !!user.bot } : null,
    role: role ? { id: String(role.id), name: role.name || 'Role', managed: !!role.managed,
      ...(role.guild ? { guild: { id: String(role.guild.id) } } : {}) } : null,
  };
}
function displayScriptName(value, max = 95) {
  let label = String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim() || 'Untitled script';
  label = label.slice(0, max);
  if (/[\uD800-\uDBFF]$/.test(label)) label = label.slice(0, -1);
  return label || 'Untitled script';
}
function scriptPickerComponents(token, page, userId, panelSetup = false) {
  const options = page.scripts.map(s => {
    const label = displayScriptName(s.name);
    const where = String(s.ownerId) === String(userId) ? 'Your website script' : panelSetup ? 'Delegated script' : 'Server panel';
    return new StringSelectMenuOptionBuilder().setLabel(label).setValue(String(s.id))
      .setDescription(`${where} · ${String(s.id).slice(-8)}`.slice(0, 100));
  });
  const rows = [];
  if (options.length) rows.push(new ActionRowBuilder().addComponents(new StringSelectMenuBuilder()
    .setCustomId(`script_pick:${token}`).setPlaceholder(panelSetup ? 'Select a script for this panel...' : 'Choose a script by name').addOptions(options)));
  if (page.total > 25 || page.offset > 0) {
    rows.push(new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId(`script_page:${token}:prev`).setLabel('Previous').setStyle(ButtonStyle.Secondary).setDisabled(page.offset === 0),
      new ButtonBuilder().setCustomId(`script_page:${token}:next`).setLabel('Next').setStyle(ButtonStyle.Secondary).setDisabled(page.offset + page.scripts.length >= page.total)
    ));
  }
  if (panelSetup) rows.push(new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`panel_link:${token}`).setLabel('Link missing script').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`script_page:${token}:refresh`).setLabel('Refresh scripts').setStyle(ButtonStyle.Secondary)
  ));
  return rows;
}
function scriptPickerPayload(token, session, page) {
  const panelSetup = session.command.commandName === 'setuppanel';
  const range = page.scripts.length ? `${page.offset + 1}–${page.offset + page.scripts.length} of ${page.total}` : '0 eligible scripts';
  return { content: (session.notice ? session.notice + '\n\n' : '') + (panelSetup
    ? `Select a script for this panel (${range}).\nYour own unassigned uploads appear automatically. Choosing one creates its first server association after ownership is checked. Scripts already linked elsewhere are not moved.`
    : `Choose a script by name (${range}).`),
    components: scriptPickerComponents(token, page, session.requester, panelSetup), allowedMentions: { parse: [] } };
}
async function showScriptPicker(interaction, scope, page, { command, notice = '' } = {}) {
  const token = crypto.randomBytes(12).toString('hex');
  const session = { requester: String(interaction.user.id), guildId: String(interaction.guildId),
    channelId: String(interaction.channelId), clientId: String(interaction.applicationId || interaction.client?.user?.id || ''), scope,
    command: command || captureScriptCommand(interaction), notice, offset: page.offset, allowed: page.scripts.map(s => String(s.id)), busy: false };
  scriptPickerTempData.set(token, session);
  try { await interaction.editReply(scriptPickerPayload(token, session, page)); }
  catch (err) { scriptPickerTempData.delete(token); throw err; }
}
function scriptPickerAuthorized(interaction, session) {
  return !!session && session.requester === String(interaction.user.id) && session.guildId === String(interaction.guildId) &&
    session.channelId === String(interaction.channelId) && session.clientId === String(interaction.applicationId || interaction.client?.user?.id || '') &&
    !!interaction.guild;
}
function replayScriptCommand(interaction, saved, selected) {
  const options = {
    getString: name => name === 'script' ? selected : (saved.strings[name] ?? null),
    getInteger: name => saved.integers[name] ?? null,
    getBoolean: name => saved.booleans[name] ?? null,
    getUser: name => name === 'user' ? saved.user : null,
    getRole: name => name === 'role' ? saved.role : null,
  };
  return {
    id: saved.originId, createdTimestamp: saved.createdTimestamp, commandName: saved.commandName, options,
    user: interaction.user, member: interaction.member, guild: interaction.guild, guildId: interaction.guildId,
    channel: interaction.channel, channelId: interaction.channelId, client: interaction.client,
    deferred: true, replied: false, customId: '',
    isChatInputCommand: () => true, isButton: () => false, isStringSelectMenu: () => false, isModalSubmit: () => false,
    deferReply: async () => {},
    editReply: data => interaction.editReply({ components: [], ...data }),
    reply: data => interaction.editReply({ components: [], ...data }),
  };
}
async function handleScriptPicker(interaction) {
  const parts = String(interaction.customId).split(':'), token = parts[1], session = scriptPickerTempData.get(token);
  if (!scriptPickerAuthorized(interaction, session)) {
    return interaction.reply({ content: '❌ Selection expired or is not authorized. Run the command again.', flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  if (session.busy) return interaction.reply({ content: '⏳ A selection is already being processed.', flags: MessageFlags.Ephemeral }).catch(() => {});
  const isPage = parts[0] === 'script_page';
  const chosen = String(interaction.values?.[0] || '');
  if ((!isPage && !session.allowed.includes(chosen)) || (isPage && !['prev', 'next', 'refresh'].includes(parts[2]))) {
    return interaction.reply({ content: '❌ Invalid selection. Run the command again.', flags: MessageFlags.Ephemeral }).catch(() => {});
  }
  session.busy = true;
  try {
    await interaction.deferUpdate();
  } catch { session.busy = false; return; }
  try {
    if (isPage) {
      const offset = parts[2] === 'refresh' ? 0 : Math.max(0, session.offset + (parts[2] === 'next' ? 25 : -25));
      let page = await fetchScriptChoices(interaction, { scope: session.scope, offset });
      const panelSetup = session.command.commandName === 'setuppanel';
      if (!page.scripts.length && panelSetup && offset) page = await fetchScriptChoices(interaction, { scope: session.scope });
      if (!page.scripts.length && !panelSetup) {
        scriptPickerTempData.delete(token);
        return interaction.editReply({ content: '📭 No scripts found on this page. Run the command again to refresh.', components: [] }).catch(() => {});
      }
      await interaction.editReply(scriptPickerPayload(token, session, page));
      session.offset = page.offset; session.allowed = page.scripts.map(s => String(s.id));
      return;
    }
    // Consume before the write; the same selection cannot apply a bulk action twice.
    scriptPickerTempData.delete(token);
    const current = await fetchScriptChoices(interaction, { scope: session.scope, scriptId: chosen });
    if (!current.scripts.some(s => s.id === chosen)) {
      return interaction.editReply({ content: '❌ That script is no longer available. Run the command again.', components: [] }).catch(() => {});
    }
    return handleInteraction(replayScriptCommand(interaction, session.command, chosen));
  } catch (err) {
    console.error('Script selection failed:', Number(err?.response?.status) || 'unavailable');
    if (isPage && session.command.commandName === 'setuppanel') {
      return interaction.editReply({ content: '❌ Could not refresh scripts. No script was linked or selected. Try Refresh scripts again.',
        components: scriptPickerComponents(token, { scripts: [], total: 0, offset: 0 }, session.requester, true) }).catch(() => {});
    }
    scriptPickerTempData.delete(token);
    return interaction.editReply({ content: '❌ Could not refresh the script list. Try again.', components: [] }).catch(() => {});
  } finally { session.busy = false; }
}

// Linking an upload is explicit and owner-only, never a side effect of listing
// or selecting scripts. No unassigned/foreign names are advertised globally.
async function linkOwnedScript(interaction, scriptId) {
  const { data } = await axios.post(`${CONFIG.apiBase}/api/internal/script-guild`,
    { guildId: String(interaction.guildId), scriptId, actorId: String(interaction.user.id) }, { headers: internalHeaders, timeout: 15000 });
  if (data?.success !== true || data.script?.id !== scriptId || String(data.script.ownerId) !== String(interaction.user.id) ||
      String(data.script.guildId) !== String(interaction.guildId)) throw Error('Link was not confirmed');
  clearCache(interaction.user.id);
  return data.script;
}
function scriptLinkFailure(error) {
  const detail = error?.response?.data?.error;
  if (detail === 'Only the script owner can link this script') return '❌ Only the original script owner can link it. Check the Dashboard script ID and account.';
  if (detail === 'This script already belongs to another server. It cannot be linked here.') return '❌ This script belongs to another server. It was not moved or made visible here.';
  if (error?.response?.status === 400) return '❌ Enter a valid script ID copied from Dashboard.';
  if (error?.response?.status === 401 || error?.response?.status === 403) return '❌ The website could not authorize the link. Check the bot/server configuration.';
  return '❌ Could not confirm the script link. Check the ID and try again. No panel was created.';
}
async function handlePanelScriptLink(interaction) {
  const token = String(interaction.customId).split(':')[1], session = scriptPickerTempData.get(token);
  if (!scriptPickerAuthorized(interaction, session) || session.command.commandName !== 'setuppanel') {
    return respondEphemeral(interaction, '❌ Panel selection expired or is not authorized. Run /setuppanel again.');
  }
  if (session.busy) return respondEphemeral(interaction, '⏳ A selection is already being processed.');
  if (interaction.isButton()) {
    // Discord requires a modal to be the INITIAL response. No HTTP or defer
    // before showModal; a cancelled modal changes no binding or session.
    const field = new TextInputBuilder().setCustomId('script_id').setLabel('Script ID to link to THIS server')
      .setPlaceholder('Copy your new script ID from Dashboard').setStyle(TextInputStyle.Short).setMinLength(1).setMaxLength(128).setRequired(true);
    const modal = new ModalBuilder().setCustomId(`panel_bind:${token}`).setTitle('Link script to this server')
      .addComponents(new ActionRowBuilder().addComponents(field));
    try { return await interaction.showModal(modal); }
    catch { return respondEphemeral(interaction, '❌ Could not open the link form. Try again.'); }
  }
  session.busy = true;
  let linked = false;
  try {
    if (!(await deferEphemeral(interaction))) return;
    const scriptId = String(interaction.fields?.getTextInputValue('script_id') || '').trim();
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(scriptId) || ['__proto__', 'prototype', 'constructor'].includes(scriptId)) {
      return respondEphemeral(interaction, '❌ Enter the script ID from Dashboard, not its name or loader URL.');
    }
    if (!storeHydrated) return respondEphemeral(interaction, '❌ The bot has not loaded its data yet. Try again after it reconnects.');
    if (await replyIfMaintenance(interaction)) return;
    await linkOwnedScript(interaction, scriptId); linked = true;
    const page = await fetchScriptChoices(interaction, { scope: session.scope });
    await showScriptPicker(interaction, session.scope, page, { command: session.command,
      notice: '✅ Script linked to this server only. The list is refreshed; select the script to create its panel.' });
    scriptPickerTempData.delete(token);
  } catch (error) {
    console.error('Panel script link:', Number(error?.response?.status) || 'unavailable');
    return interaction.editReply({ content: linked
      ? '✅ The script was linked, but the list could not be refreshed. Use Refresh scripts or run /setuppanel again; you do not need to link it again.'
      : scriptLinkFailure(error), allowedMentions: { parse: [] },
      components: scriptPickerComponents(token, { scripts: [], total: 0, offset: 0 }, session.requester, true) }).catch(() => {});
  } finally { session.busy = false; }
}

async function handleAutocomplete(interaction) {
  let choices = [];
  try {
    const focused = interaction.options.getFocused(true);
    const name = interaction.commandName;
    if (name === 'profile' && focused?.name === 'embedcolor') {
      return interaction.respond(profileColorChoices(focused.value)).catch(() => {});
    }
    // A cookie game without a prize is public; selecting its script prize is
    // management, not panel self-service. Never advertise unrelated prizes.
    const manager = MANAGER_SCRIPT_COMMANDS.has(name) || name === 'cookie';
    const self = SELF_SCRIPT_COMMANDS.has(name) && name !== 'cookie';
    const owner = OWNER_SCRIPT_COMMANDS.has(name), ownPanel = name === 'deletepanel';
    if (focused?.name === 'script' && interaction.guild && interaction.guildId &&
        (self || ((manager || owner || ownPanel) && await canUseScriptTools(interaction)))) {
      const scope = self ? 'panel' : name === 'keydrop' ? 'owned-panel' : ownPanel ? 'owner-panel' : owner ? 'owner' : 'manager';
      const page = await fetchScriptChoices(interaction, { scope, search: String(focused.value || ''), timeout: 2000 });
      const counts = new Map();
      for (const s of page.scripts) {
        const name = displayScriptName(s.name).toLocaleLowerCase();
        counts.set(name, (counts.get(name) || 0) + 1);
      }
      choices = page.scripts.map(s => ({ name: counts.get(displayScriptName(s.name).toLocaleLowerCase()) > 1
        ? `${displayScriptName(s.name, 88)} · ${s.id.slice(-8)}`
        : displayScriptName(s.name, 100), value: s.id }));
    }
  } catch (err) { console.warn('Autocomplete unavailable:', err?.message || err); }
  return interaction.respond(choices).catch(() => {});
}

// ==================== CLIENTS (multi-bot) ====================
const clients = []; // every active client

function discordClientOptions() {
  return {
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages],
    // Message partials preserve panel-delete cleanup even though message
    // contents are not cached. Role snapshots use paginated REST, not members.cache.
    partials: [Partials.Message],
    makeCache: Options.cacheWithLimits({
      ...Options.DefaultMakeCacheSettings,
      MessageManager: 0,
      GuildMemberManager: { maxSize: 10, keepOverLimit: member => member.id === member.client.user?.id },
      UserManager: { maxSize: 1000, keepOverLimit: user => user.id === user.client.user?.id },
    }),
  };
}

// ==================== GUILDS LIST ====================
async function updateGuildsList(client, botConfig = null, status = {}) {
  if (!client) return false;
  try {
    const guilds = client.guilds.cache.map(g => ({
      id: g.id, name: typeof g.name === "string" ? g.name : "Unavailable server",
      memberCount: g.memberCount, available: g.available !== false,
      botMember: BOT_IDENTITY.member(g.members?.me),
    }));
    await axios.post(`${CONFIG.apiBase}/api/admin/guilds/update`,
      {
        guilds,
        botId: botConfig?.id || PRIMARY_BOT_ID,
        botName: BOT_IDENTITY.profile(client.user)?.tag || null,
        botUser: BOT_IDENTITY.user(client.user),
        clientId: botConfig?.clientId || null,
        actualClientId: client.user?.id || null,
        online: status.online === true,
        commandsReady: status.commandsReady === true,
        storeReady: storeHydrated === true,
      },
      { headers: internalHeaders, timeout: 8000 }
    );
    return true;
  } catch (err) {
    console.error(`❌ Failed to update guilds list: ${describeAxiosError(err)}`);
    return false;
  }
}

// ==================== EXTRAS (/keypremium + /whitelist dropdown) ====================
const createExtras = function createExtras(ctx) {
  const {
    CONFIG, OWNER_ID, internalHeaders,
    readKeys, writeKeys, readConfig,
    hasPermission, getScriptsByOwner, fetchScriptById, getGuildPanelScript,
    generateKey, parseDuration, formatDuration, describeAxiosError
  } = ctx;

  const commands = [
    new SlashCommandBuilder()
      .setName("keypremium")
      .setDescription("[ADMIN ONLY] Create Premium, Ultra or Super Premium key(s)")
      .setDefaultMemberPermissions(PermissionFlagsBits.Administrator)
      .addStringOption(o =>
        o.setName("plan")
          .setDescription("Which plan key to create")
          .setRequired(true)
          .addChoices(
            { name: "Premium (Rp 20k / $2)", value: "premium" },
            { name: "Ultra (20 scripts / 30 panels / 30 OBF)", value: "ultra" },
            { name: "Super Premium — unlimited", value: "super_premium" },
          ))
      .addStringOption(o =>
        o.setName("duration")
          .setDescription("Duration, e.g. 7d, 30d, 12h, 1y, lifetime")
          .setRequired(true))
      .addIntegerOption(o =>
        o.setName("amount")
          .setDescription("Number of keys (1-20, default 1)")
          .setMinValue(1).setMaxValue(20)
          .setRequired(false))
      .toJSON()
  ];

  function parsePremiumDuration(input) {
    const s = String(input).trim().toLowerCase();
    if (["lifetime", "forever", "perm", "permanent", "0"].includes(s)) {
      return { ms: null, label: "Lifetime" };
    }
    if (/^\d+$/.test(s)) {
      const days = parseInt(s, 10);
      return { ms: days * 86400000, label: formatDuration(days * 86400000) };
    }
    const y = s.match(/^(\d+)\s*y$/);
    if (y) {
      const years = parseInt(y[1], 10);
      return { ms: years * 365 * 86400000, label: `${years} year(s)` };
    }
    const ms = parseDuration(s);
    if (!ms || ms < 60000) return null;
    return { ms, label: formatDuration(ms) };
  }

  // Every batch is committed by the server, which rechecks this guild's panel.
  // Role membership is a snapshot; later changes to the role are not synced.
  async function doWhitelist(interaction, { targetType, targetId, durationMs, durationLabel, scriptId }) {
    const scripts = await guildScriptCandidates(interaction, scriptId);
    const scriptInfo = scripts[0], panelChannelId = scriptInfo?.panelChannelId || null;
    if (!scriptInfo) return { ok: false, message: "❌ This script is no longer available to you in this server." };
    let ids;
    if (targetType === "role") {
      try {
        const role = await interaction.guild.roles.fetch(targetId);
        if (!validateRoleOption(interaction, role, { allowManaged: true }).ok) throw new Error("Role unavailable");
        ids = await premiumRoleMemberIds(interaction, String(targetId));
      } catch (err) {
        console.error("Could not enumerate whitelist role:", err?.message || err);
        return { ok: false, message: "❌ Could not retrieve the complete role membership. No users were changed; check Server Members Intent and retry." };
      }
    } else ids = [String(targetId)];
    if (!ids.length) return { ok: false, message: "❌ No non-bot members were found in that role. No users were changed." };

    const guildConfig = readConfig()[interaction.guildId] || {};
    const buyerRoleId = guildConfig.buyerRoles?.[scriptId] || guildConfig.buyerRole || null;
    const deadline = (Number.isFinite(interaction.createdTimestamp) ? interaction.createdTimestamp : Date.now()) + 14 * 60 * 1000;
    let added = 0, skipped = 0, blocked = 0, processed = 0, roleFailed = 0, rolePending = 0, unknown = false;
    let noticeUnconfirmed = 0;
    const notices = [];
    for (let i = 0; i < ids.length; i += 250) {
      if (Date.now() >= deadline) break;
      const batch = ids.slice(i, i + 250);
      let data;
      try {
        data = await guildAccessRequest(interaction, scriptId, { action: "grant", userIds: batch, durationMs });
        const confirmed = [...(Array.isArray(data.addedUserIds) ? data.addedUserIds : []),
          ...(Array.isArray(data.skippedUserIds) ? data.skippedUserIds : []),
          ...(Array.isArray(data.blockedUserIds) ? data.blockedUserIds : [])];
        if (![data.addedUserIds, data.skippedUserIds, data.blockedUserIds].every(Array.isArray) ||
            confirmed.length !== batch.length || new Set(confirmed).size !== batch.length || confirmed.some(id => !batch.includes(id))) {
          throw new Error("Incomplete grant confirmation");
        }
      } catch (err) {
        console.error("Whitelist batch could not be confirmed:", describeAxiosError(err));
        // A timed-out request may have committed. A retry is safe: active
        // records for the same user/script are skipped under the row lock.
        unknown = !err.response || err.response.status >= 500;
        break;
      }
      added += data.addedUserIds.length; skipped += data.skippedUserIds.length; blocked += data.blockedUserIds.length; processed += batch.length;
      const roleTargets = [...data.addedUserIds, ...data.skippedUserIds];
      // The grant lists prove who was actually changed, but do not by
      // themselves prove there is still a panel, an unexpired key or no role
      // blacklist. Older/malformed server responses can grant access without
      // triggering an unverified public announcement.
      const safeId = id => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);
      const until = data.accessUntil;
      const noticeMetaValid = Array.isArray(until) && until.length === roleTargets.length &&
        new Set(until.map(x => x?.userId)).size === roleTargets.length &&
        until.every(x => x && roleTargets.includes(x.userId) &&
          (x.expiresAt === null || (typeof x.expiresAt === "string" && Number.isFinite(Date.parse(x.expiresAt))))) &&
        Array.isArray(data.roleBlacklistIds) && data.roleBlacklistIds.every(safeId) &&
        (data.panelChannelId === null || safeId(data.panelChannelId));
      if (noticeMetaValid) {
        for (const item of until) notices.push({ ...item, roleBlacklistIds: data.roleBlacklistIds,
          panelChannelId: data.panelChannelId });
      } else noticeUnconfirmed += roleTargets.length;
      if (buyerRoleId && !(targetType === "role" && String(buyerRoleId) === String(targetId))) {
        for (let j = 0; j < roleTargets.length; j += 8) {
          const group = roleTargets.slice(j, j + 8);
          if (Date.now() >= deadline) { rolePending += roleTargets.length - j; break; }
          const results = await Promise.allSettled(group.map(id =>
            interaction.client.rest.put(Routes.guildMemberRole(interaction.guildId, id, String(buyerRoleId)))));
          roleFailed += results.filter(r => r.status === "rejected").length;
        }
      }
    }
    const pending = ids.length - processed;
    const status = `**${scriptInfo.name}**: ${added} added (${durationLabel || (durationMs === null ? "Lifetime" : formatDuration(durationMs))}), ${skipped} already had access` +
      (blocked ? `, ${blocked} user-blacklisted` : "") + (pending ? `, ${pending} not confirmed` : "") +
      (unknown ? ". The last batch may have committed; retry safely to check" : "") +
      (roleFailed || rolePending ? `. Buyer role: ${roleFailed} failed, ${rolePending} not attempted; check the bot's role permissions` : "") +
      (panelChannelId ? "" : ". No panel is configured; use /setuppanel so users can access the loader") + ".";
    if (!processed) return { ok: false, message: `❌ ${status}` };
    return {
      ok: true, partial: pending > 0 || blocked > 0 || roleFailed > 0 || rolePending > 0,
      message: status, scriptName: scriptInfo.name, notices, noticeUnconfirmed, deadline,
      targetType, targetId: String(targetId), totalMembers: ids.length,
    };
  }

  async function finishWhitelist(interaction, result) {
    if (!result.ok) {
      await interaction.editReply({ content: result.message, components: [] }).catch(() => {}); return;
    }
    // A role grant is one public role notice, not a message for every member.
    // Still verify each confirmation/expiry/role blacklist; the aggregate must
    // never imply that blocked or unconfirmed members have access.
    const roleTarget = result.targetType === 'role';
    const roleNotices = [];
    if (!roleTarget && result.notices.length > 5) {
      await interaction.editReply({ content: `${result.partial || result.noticeUnconfirmed ? "⚠️" : "✅"} ${result.message} Posting individual notices; this may take a while.`, components: [] }).catch(() => {});
    }
    let posted = 0, omitted = result.noticeUnconfirmed, failed = 0;
    for (let i = 0; i < result.notices.length; i++) {
      const notice = result.notices[i];
      if (Date.now() >= result.deadline) { omitted += result.notices.length - i; break; }
      if (!notice.panelChannelId || (notice.expiresAt !== null && Date.parse(notice.expiresAt) <= Date.now())) {
        omitted++; continue;
      }
      if (notice.roleBlacklistIds.length) {
        try {
          const member = await interaction.guild.members.fetch({ user: notice.userId, force: true });
          if (member?.id && String(member.id) !== notice.userId) throw new Error("Wrong member");
          // A Discord.js role cache can omit uncached role objects. Only a
          // complete raw role-ID list is sufficient to clear this check.
          const rawRoles = Array.isArray(member?._roles) ? member._roles : member?.roles;
          if (!Array.isArray(rawRoles)) throw new Error("Member roles unavailable");
          const memberRoles = new Set(rawRoles.map(String));
          memberRoles.add(String(interaction.guildId)); // @everyone
          if (notice.roleBlacklistIds.some(id => memberRoles.has(id))) { omitted++; continue; }
        } catch { omitted++; continue; }
      }
      if (Date.now() >= result.deadline || (notice.expiresAt !== null && Date.parse(notice.expiresAt) <= Date.now())) {
        omitted++; continue;
      }
      if (roleTarget) {
        roleNotices.push(notice);
        continue;
      }
      try {
        await interaction.channel.send({
          content: whitelistNotice(notice.userId, result.scriptName, notice.panelChannelId),
          allowedMentions: { parse: [], users: [notice.userId] },
        });
        posted++;
      } catch { failed++; }
    }
    if (roleTarget && roleNotices.length) {
      // Earlier confirmations can expire while later members' role blacklists
      // are checked. Recount at send time instead of advertising expired access.
      const now = Date.now();
      const current = roleNotices.filter(notice => notice.expiresAt === null || Date.parse(notice.expiresAt) > now);
      omitted += roleNotices.length - current.length;
      const panels = new Set(current.map(notice => notice.panelChannelId));
      // If the panel changed between batches there is no single verified
      // destination to announce. Keep the private summary; never fan out.
      if (panels.size !== 1 || now >= result.deadline) omitted += current.length;
      else {
        try {
          await interaction.channel.send({
            content: roleWhitelistNotice(result.targetId, result.scriptName, current[0].panelChannelId, current.length, result.totalMembers),
            allowedMentions: { parse: [], users: [], roles: [result.targetId] },
          });
          posted = 1;
        } catch { failed = 1; }
      }
    }
    const noticeStatus = failed
      ? `Could not post ${failed} public notice(s); access changes were still saved.`
      : posted ? `${posted} public notice(s) posted.` : "No public notice was posted.";
    const omissions = omitted ? ` ${omitted} member(s) omitted from ${roleTarget ? 'the role notice' : 'public notices'}: access, panel, role or timing could not be confirmed.` : "";
    await interaction.editReply({ content: `${result.partial || failed || omitted ? "⚠️" : "✅"} ${result.message} ${noticeStatus}${omissions}`,
      components: [] }).catch(() => {});
  }

  // ==================== HANDLER ====================
  async function handle(interaction) {
    try {
      // ---------- /keypremium ----------
      if (interaction.isChatInputCommand() && interaction.commandName === "keypremium") {
        // Only the admin user id from server.js (OWNER_ID)
        if (!isBotOwner(interaction.user.id)) {
          await interaction.reply({ content: "❌ This command is restricted to the Kingmor admin only.", flags: MessageFlags.Ephemeral }).catch(() => {});
          return true;
        }
        if (!(await deferEphemeral(interaction))) return;

        const plan = PLAN.normalizePlan(interaction.options.getString("plan") || "premium");
        const parsed = parsePremiumDuration(interaction.options.getString("duration"));
        if (!parsed) {
          await interaction.editReply({
            content: "❌ Invalid duration. Examples: `7d`, `30d`, `12h`, `1w`, `1y`, `lifetime`.\nA plain number is read as days."
          }).catch(() => {});
          return true;
        }
        const amount = interaction.options.getInteger("amount") || 1;

        let data;
        try {
          const res = await axios.post(`${CONFIG.apiBase}/api/premiumkey/create`,
            { durationMs: parsed.ms, amount, createdBy: interaction.user.id, plan },
            { headers: internalHeaders, timeout: 8000 });
          data = res.data;
        } catch (err) {
          console.error(`❌ keypremium failed: ${describeAxiosError(err)}`);
          await interaction.editReply({ content: "❌ Failed to create key(s). Check that the web server is online and API_SECRET matches." }).catch(() => {});
          return true;
        }

        const planTitle = PLAN.planBadge(plan);
        const embed = new EmbedBuilder()
          .setTitle(`${planTitle} Key(s) Created`)
          .setColor(EMBED_COLOR)
          .setDescription(data.keys.map(k => "`" + k + "`").join("\n"))
          .addFields(
            { name: "📦 Plan", value: PLAN.planBadge(plan), inline: true },
            { name: "⏱️ Duration", value: parsed.label, inline: true },
            { name: "🔑 Amount", value: String(data.keys.length), inline: true },
            { name: "🌐 Redeem at", value: `${CONFIG.apiBase}/redeem`, inline: false }
          )
          .setFooter({ text: "Each key can be redeemed once • Kingmor" })
          .setTimestamp();

        await interaction.editReply({ embeds: [embed] }).catch(() => {});
        return true;
      }

      // ---------- /whitelist ----------
      if (interaction.isChatInputCommand() && interaction.commandName === "whitelist") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          await respondEphemeral(interaction, "❌ No permission in this server.");
          return true;
        }
        if (!(await deferEphemeral(interaction))) return true;
        const targetUser = interaction.options.getUser("user");
        const targetRole = interaction.options.getRole("role");
        const duration = interaction.options.getString("duration");
        // Old Discord command definitions may still be propagating. Never turn a
        // stale days-only request into an unintended lifetime grant.
        const oldDays = interaction.options.getInteger("days");
        if (!!targetUser === !!targetRole || targetUser?.bot) {
          await interaction.editReply({ content: "❌ Choose exactly one non-bot user OR role." }).catch(() => {}); return true;
        }
        if (targetRole) {
          const checked = validateRoleOption(interaction, targetRole, { allowManaged: true });
          if (!checked.ok) { await interaction.editReply({ content: checked.error }).catch(() => {}); return true; }
        }
        if (oldDays !== null) {
          await interaction.editReply({ content: "❌ The `days` option has been removed. Run /whitelist again and use `duration`, for example `1d` or `lifetime`." }).catch(() => {}); return true;
        }
        const parsed = duration !== null ? parseWhitelistDuration(duration) : { ms: null, label: "Lifetime" };
        if (!parsed) {
          await interaction.editReply({ content: "❌ Invalid duration. Use `1s`, `1min`, `1h`, `1d`, `1w`, `1m`, `1y`, or `lifetime`. Month = 30 days; year = 365 days." }).catch(() => {}); return true;
        }
        const targetType = targetUser ? "user" : "role", targetId = String((targetUser || targetRole).id);
        const selection = await guildScriptForCommand(interaction);
        if (selection.pending) return true;
        if (selection.error) { await interaction.editReply({ content: selection.error }).catch(() => {}); return true; }
        const result = await doWhitelist(interaction, { targetType, targetId, durationMs: parsed.ms,
          durationLabel: parsed.label, scriptId: String(selection.script.id) });
        await finishWhitelist(interaction, result); return true;
      }

      if (interaction.isStringSelectMenu() && interaction.customId.startsWith("whitelist_pick:")) {
        try { if (!interaction.deferred && !interaction.replied) await interaction.deferUpdate(); }
        catch (err) { console.error("Whitelist selection acknowledgement failed:", err?.message || err); return true; }
        const token = interaction.customId.slice("whitelist_pick:".length);
        const temp = whitelistTempData.get(token), selected = String(interaction.values?.[0] || "");
        if (!temp || temp.requester !== String(interaction.user.id) || temp.guildId !== String(interaction.guildId) ||
            !interaction.guild || !await canUseScriptTools(interaction) || !temp.allowed.includes(selected)) {
          await interaction.editReply({ content: "❌ Selection expired or is not authorized. Run /whitelist again.", components: [] }).catch(() => {}); return true;
        }
        whitelistTempData.delete(token);
        const result = await doWhitelist(interaction, { ...temp, scriptId: selected });
        await finishWhitelist(interaction, result); return true;
      }
    } catch (err) {
      console.error("❌ kingmor-extras error:", err);
      try {
        if (interaction.deferred || interaction.replied) {
          await interaction.editReply({ content: "❌ Something went wrong. Please try again.", components: [] });
        } else {
          await interaction.reply({ content: "❌ Something went wrong. Please try again.", flags: MessageFlags.Ephemeral });
        }
      } catch {}
      return true;
    }
    return false;
  }

  return { commands, handle };
};

const extras = createExtras({
  CONFIG, OWNER_ID, internalHeaders,
  readKeys, writeKeys, readConfig,
  hasPermission, getScriptsByOwner, fetchScriptById, getGuildPanelScript,
  generateKey, parseDuration, formatDuration, describeAxiosError
});

const commands = [
  new SlashCommandBuilder().setName('keydrop').setDescription('Count 1–10 publicly, then drop one redeemable script key')
    .addStringOption(o => o.setName('script').setDescription('Choose your script with an active panel in this server').setAutocomplete(true).setRequired(true)),
  new SlashCommandBuilder()
    .setName("deletepanel")
    .setDescription("Remove a panel slot for one of your scripts (frees the limit)")
    .addStringOption(o =>
      o.setName("script")
        .setDescription("Choose a script by name (or leave empty)")
        .setAutocomplete(true).setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("setuppanel")
    .setDescription("Create a script panel (Free 5 / Premium 15 / Ultra 30 / Super Premium unlimited)")
    .addStringOption(o => o.setName("title").setDescription("Title").setRequired(true))
    .addStringOption(o => o.setName("description").setDescription("Description").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Choose a script linked to this server, or leave empty to open the picker")
      .setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("panelcheck")
    .setDescription("Diagnose why /setuppanel is failing (website, API secret, data, channel permissions)"),

  new SlashCommandBuilder()
    .setName("manager")
    .setDescription("Manage owner-scoped staff roles and link your scripts to this server")
    .addSubcommand(sub => sub.setName("role").setDescription("Delegate a role for your scripts in this server only")
      .addRoleOption(o => o.setName("role").setDescription("Role that may manage your scripts (omit to list)").setRequired(false))
      .addStringOption(o => o.setName("action").setDescription("Add, remove or list roles (default: add)")
        .addChoices({ name: "add", value: "add" }, { name: "remove", value: "remove" }, { name: "list", value: "list" }).setRequired(false))
      .addUserOption(o => o.setName("owner").setDescription("Manage another owner's delegation (admins only)").setRequired(false)))
    .addSubcommand(sub => sub.setName("bind").setDescription("Link your unassigned script to THIS server (owner only)")
      .addStringOption(o => o.setName("script").setDescription("Paste the script ID from your website Dashboard").setRequired(true))),

  new SlashCommandBuilder()
    .setName("setbuyerrole")
    .setDescription("Set buyer role for specific script")
    .addRoleOption(o => o.setName("role").setDescription("Role").setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName("genkey")
    .setDescription("Generate keys for one of your website scripts")
    .addIntegerOption(o => o.setName("days").setDescription("Duration in days (0=lifetime)").setMinValue(0).setMaxValue(36500).setRequired(true))
    .addIntegerOption(o => o.setName("amount").setDescription("Number of keys (1–50)").setMinValue(1).setMaxValue(50).setRequired(false))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("whitelist")
    .setDescription("Whitelist a user or current role members for a script")
    .addStringOption(o => o.setName("duration").setDescription("1s, 1min, 1h, 1d, 1w, 1m, 1y or lifetime (month = 30d)").setRequired(false))
    .addUserOption(o => o.setName("user").setDescription("Choose a user OR a role").setRequired(false))
    .addRoleOption(o => o.setName("role").setDescription("Snapshot current role members").setRequired(false))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("blacklist")
    .setDescription("Blacklist a user and revoke their keys for a script")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(256).setRequired(false))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("blacklistrole")
    .setDescription("[PREMIUM] Block a role from using a panel's script")
    .addRoleOption(o => o.setName("role").setDescription("Role to blacklist").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("Reason").setMaxLength(256).setRequired(false))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("unblacklist")
    .setDescription("Unblacklist a user or role for a script (roles require Premium)")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(false))
    .addRoleOption(o => o.setName("role").setDescription("Role (PREMIUM only)").setRequired(false))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("revoke")
    .setDescription("Revoke a key or user's access for a script")
    .addStringOption(o => o.setName("key").setDescription("Key").setRequired(false))
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(false))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),
  new SlashCommandBuilder()
    .setName("unwhitelist")
    .setDescription("Remove a user's access from a script")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("setlogs")
    .setDescription("Configure a Discord webhook for command and panel activity")
    .addStringOption(o => o.setName("webhook").setDescription("Discord webhook URL").setRequired(false))
    .addBooleanOption(o => o.setName("disable").setDescription("Disable activity logging").setRequired(false)),

  new SlashCommandBuilder()
    .setName("compensate")
    .setDescription("Add days to every timed key for a script (all plans)")
    .addIntegerOption(o => o.setName("days").setDescription("Number of days to add").setMinValue(1).setMaxValue(36500).setRequired(true))
    .addBooleanOption(o => o.setName("confirm").setDescription("Confirm the bulk change").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("listkeys")
    .setDescription("View all keys"),

  new SlashCommandBuilder()
    .setName("userinfo")
    .setDescription("View a user's status for a script")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("deletescript")
    .setDescription("Delete your script from Kingmor"),

  new SlashCommandBuilder()
    .setName("freemode")
    .setDescription("Enable or disable free mode for a script"),

  new SlashCommandBuilder()
    .setName("resethwid")
    .setDescription("Reset a user's HWID for a script")
    .addUserOption(o => o.setName("user").setDescription("User").setRequired(true))
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),
  new SlashCommandBuilder()
    .setName("script")
    .setDescription("Get your loader for a panel in this server")
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),
  new SlashCommandBuilder()
    .setName("getrole")
    .setDescription("Claim your buyer role for a panel in this server")
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),
  new SlashCommandBuilder()
    .setName("reset-hwid")
    .setDescription("Reset your own HWID, subject to the panel cooldown")
    .addStringOption(o => o.setName("script").setDescription("Choose a script by name (or leave empty)").setAutocomplete(true).setRequired(false)),

  new SlashCommandBuilder()
    .setName("resethwiduser")
    .setDescription("[PREMIUM] Reset HWID for a specific user on a specific script")
    .addUserOption(o => o.setName("user").setDescription("Target user").setRequired(true)),

  new SlashCommandBuilder()
    .setName("cooldownhwid")
    .setDescription("[PREMIUM] Set, enable, or disable HWID reset cooldown for a script")
    .addStringOption(o =>
      o.setName("action")
        .setDescription("Action: set a duration, enable default, or disable")
        .addChoices(
          { name: "Set custom duration", value: "set" },
          { name: "Enable default cooldown", value: "enable" },
          { name: "Disable cooldown", value: "disable" },
        )
        .setRequired(true)
    )
    .addStringOption(o =>
      o.setName("duration")
        .setDescription("Cooldown duration (e.g. 30m, 1h, 6h, 1d, 3d). Required when action is 'set'.")
        .setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("premiuminfo")
    .setDescription("View premium info, price, and how to buy"),

  new SlashCommandBuilder()
    .setName("premiumwhitelist")
    .setDescription("[OWNER ONLY] Grant or revoke Premium access")
    .addSubcommand(sub =>
      sub.setName("add")
        .setDescription("Grant Premium/Ultra to a user or current members of a role")
        .addStringOption(o => o.setName("duration")
          .setDescription("1s, 1min, 1d, 1w, 1m, 1y or lifetime (month = 30d)")
          .setRequired(true))
        .addUserOption(o => o.setName("user")
          .setDescription("Individual user to whitelist (choose user or role)")
          .setRequired(false))
        .addRoleOption(o => o.setName("role")
          .setDescription("Whitelist current members of this role (choose user or role)")
          .setRequired(false))
        .addStringOption(o => o.setName("plan")
          .setDescription("Plan to grant")
          .setRequired(false)
          .addChoices(
            { name: "Premium", value: "premium" },
            { name: "Ultra", value: "ultra" },
            { name: "Super Premium", value: "super_premium" }
          ))
    )
    .addSubcommand(sub =>
      sub.setName("remove")
        .setDescription("Revoke Premium access from a user")
        .addUserOption(o => o.setName("user").setDescription("User to revoke Premium").setRequired(true))
    )
    .addSubcommand(sub =>
      sub.setName("list")
        .setDescription("List all Premium users")
    )
    .addSubcommand(sub =>
      sub.setName("check")
        .setDescription("Check Premium status of a user")
        .addUserOption(o => o.setName("user").setDescription("User to check").setRequired(true))
    ),

  new SlashCommandBuilder()
    .setName("clearcache")
    .setDescription("Clear script cache (admin only)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName("checkconnection")
    .setDescription("Check connection between bot and web dashboard (admin only)")
    .setDefaultMemberPermissions(PermissionFlagsBits.Administrator),

  new SlashCommandBuilder()
    .setName("setwebhook")
    .setDescription("Private loader-run embeds: user, key, HWID and Roblox details")
    .addStringOption(o =>
      o.setName("url")
        .setDescription("Discord Webhook URL")
        .setRequired(true)
    ),

  new SlashCommandBuilder()
    .setName("profile")
    .setDescription("Customize your panel color, or this server's bot avatar (Manage Server)")
    .setDMPermission(true)
    .addStringOption(o =>
      o.setName("embedcolor").setDescription("Search embed colors by name, e.g. blue, red or purple")
        .setAutocomplete(true).setMaxLength(64).setRequired(false)
    )
    .addStringOption(o =>
      o.setName("displayname").setDescription("Saved profile label only; not shown in embeds (max 32 chars)")
        .setMaxLength(32).setRequired(false)
    )
    .addAttachmentOption(o =>
      o.setName("avatar").setDescription(`Manage Server: bot avatar in THIS server only (JPG/PNG/GIF, max ${PROFILE_AVATAR_MAX_LABEL})`).setRequired(false)
    ),

  new SlashCommandBuilder()
    .setName("cookie")
    .setDescription("Start a click-the-cookie minigame")
    .addStringOption(o =>
      o.setName("script")
        .setDescription("Choose a script (optional — first clicker gets whitelisted + buyer role)")
        .setAutocomplete(true)
        .setRequired(false)
    ),

].map(c => c.toJSON());

commands.push(...extras.commands);

// ==================== ATTACH HANDLERS TO A CLIENT ====================
function attachClientHandlers(client, botConfig, options = {}) {
  const register = options.registerCommands || (async () => {
    const rest = new REST({ version: "10" }).setToken(botConfig.token);
    await rest.put(Routes.applicationCommands(botConfig.clientId), { body: commands });
  });
  const schedule = options.schedule || setInterval;
  let connected = false, commandsReady = false, checking = false, timer = null;
  let reporting = false, reportPending = false, reportQueue = Promise.resolve();
  const isOnline = () => {
    const shards = client.ws?.shards;
    return connected && (typeof client.isReady !== "function" || client.isReady()) &&
      (!shards?.size || [...shards.values()].every(shard => shard.status === Status.Ready));
  };
  // Serialize and coalesce reports from one bot. A slow guildCreate request must
  // not arrive after guildDelete and restore stale presence, even during bursts.
  function report() {
    reportPending = true;
    if (reporting) return reportQueue;
    reporting = true;
    reportQueue = (async () => {
      while (reportPending) {
        reportPending = false;
        await updateGuildsList(client, botConfig, { online: isOnline(), commandsReady: isOnline() && commandsReady });
      }
    })().finally(() => {
      reporting = false;
      if (reportPending) report().catch(() => {});
    });
    return reportQueue;
  }
  async function refresh() {
    // A stalled or failed command registration must never stop heartbeats.
    report().catch(() => {});
    if (checking || !isOnline() || commandsReady) return;
    checking = true;
    try {
      // The token already identifies the application, so a missing env var must
      // not stop command registration. Only a conflicting ID is worth a warning.
      const actualId = String(client.user?.id || client.application?.id || "");
      const configuredId = String(botConfig.clientId || "");
      const envName = botConfig.id === PRIMARY_BOT_ID ? "DISCORD_CLIENT_ID" : `DISCORD_CLIENT_ID_${botConfig.id}`;
      if (!actualId) {
        console.warn(`⚠️ [${botConfig.name}] Discord has not reported this bot's application ID yet; retrying.`);
        return;
      }
      if (configuredId && configuredId !== actualId) {
        console.warn(`⚠️ [${botConfig.name}] ${envName} is ${configuredId} but this bot token belongs to application ${actualId}. Commands are registered on ${actualId}; set ${envName}=${actualId} (with that application's DISCORD_CLIENT_SECRET) or use the token that belongs to ${configuredId}.`);
      } else if (!configuredId) {
        console.log(`ℹ️ [${botConfig.name}] No client ID configured; using this token's application ID ${actualId}. Set ${envName}=${actualId} to pin it.`);
      }
      // Report and register against the application the token really belongs to,
      // so a stale env value cannot leave the bot without commands.
      botConfig.clientId = actualId;
      try {
        await register();
        commandsReady = true;
        console.log(`👑 [${botConfig.name}] Commands registered: ${client.user?.tag || botConfig.id}`);
      } catch (err) {
        // Keep monitoring and retry later even if Discord command registration fails.
        console.error(`❌ [${botConfig.name}] Command registration failed: ${err.message}`);
      }
    } finally {
      checking = false;
      report().catch(() => {});
    }
  }

  client.on("ready", () => {
    connected = true;
    if (!timer) timer = schedule(() => { refresh().catch(() => {}); }, 30_000);
    refresh().catch(() => {});
  });
  client.on("shardDisconnect", () => { connected = false; report().catch(() => {}); });
  client.on("shardReconnecting", () => { connected = false; report().catch(() => {}); });
  client.on("shardResume", () => { connected = true; refresh().catch(() => {}); });
  client.on("shardReady", () => {
    // Re-identification can emit shardReady without emitting the client's ready
    // event again. isOnline() still requires every shard to be ready.
    if (typeof client.isReady !== "function" || client.isReady()) {
      connected = true;
      refresh().catch(() => {});
    }
  });

  client.on("guildCreate", (guild) => {
    console.log(`✅ [${botConfig.name}] Joined guild: ${guild.name} (${guild.id})`);
    report().catch(() => {});
  });

  client.on("guildDelete", (guild) => {
    console.log(`❌ [${botConfig.name}] Left guild: ${guild.name} (${guild.id})`);
    report().catch(() => {});
  });
  client.on("guildUnavailable", () => { report().catch(() => {}); });
  client.on("guildAvailable", () => { report().catch(() => {}); });
  // Reflect Discord renames/avatars immediately, without changing a profile or
  // registering commands again. Other members' profiles are not reported.
  client.on("userUpdate", (_previous, user) => {
    if (user?.id === client.user?.id) report().catch(() => {});
  });
  client.on("guildMemberUpdate", (_previous, member) => {
    if (member?.id === client.user?.id) report().catch(() => {});
  });

  // When a panel message is deleted, free the panel slot so count stays correct
  client.on("messageDelete", async (message) => {
    try {
      const guildId = message?.guildId || message?.guild?.id;
      if (!guildId || !message?.id) return;
      const ok = await removePanelsByMessageIds(guildId, [message.id]);
      if (ok) console.log(`🧹 [${botConfig.name}] Panel slot freed after message delete in ${guildId}`);
    } catch (e) {
      console.error("messageDelete panel cleanup:", e.message);
    }
  });

  client.on("messageDeleteBulk", async (messages, channel) => {
    try {
      const guildId = channel?.guildId || channel?.guild?.id;
      if (!guildId || !messages || typeof messages.keys !== "function") return;
      const ok = await removePanelsByMessageIds(guildId, messages.keys());
      if (ok) console.log(`🧹 [${botConfig.name}] Panel slots freed after bulk delete in ${guildId}`);
    } catch (e) {
      console.error("messageDeleteBulk panel cleanup:", e.message);
    }
  });

  // Attach shared interaction handler
  client.on("interactionCreate", handleInteraction);
}

// ==================== PANEL EMBED ====================
// Identity comes only from the invoking Discord account, never profile labels,
// bot names or server nicknames. displayAvatarURL also supplies default avatars.
function panelSenderFooter(user) {
  const footer = {text: `Sent by ${user?.tag || user?.username || 'Discord user'}`};
  try {
    const iconURL = user?.displayAvatarURL?.({extension: 'png', size: 64, forceStatic: true});
    if (iconURL) footer.iconURL = iconURL;
  } catch { /* Keep the sender name when its avatar is unavailable. */ }
  return footer;
}

async function sendPanelEmbed(channel, title, description, scriptId, scriptName, ownerId, guildId, actor) {
  if (!actor?.user?.id || !guildId || String(actor.guildId) !== String(guildId)) throw Error('Panel actor/server required');
  const embed = new EmbedBuilder()
    .setTitle(title)
    .setDescription(description)
    .setColor(EMBED_COLOR)
    .setFooter(panelSenderFooter(actor.user))
    .setTimestamp();

  try {
    const {data} = await axios.get(`${CONFIG.apiBase}/api/me/profile`,
      {params: {userId: String(ownerId)}, headers: internalHeaders, timeout: 5000});
    // A delegated sender does not replace the script owner's saved color.
    const profileColor = resolveProfileColor(data?.embedColor) || DEFAULT_PROFILE_COLOR;
    embed.setColor(profileColor.hex);
  } catch { /* Profile lookup must not prevent an otherwise valid panel. */ }

  // Fixed layout (stable on mobile & desktop — never leave a half-empty middle row)
  // Row1: Redeem | Get Script
  // Row2: Get Role | Reset HWID
  // Row3: Get Stats
  const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId("redeem_key").setLabel("Redeem Key").setEmoji("🔑").setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`get_script:${ownerId}:${scriptId}`).setLabel("Get Script").setEmoji("👑").setStyle(ButtonStyle.Primary)
  );
  const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`get_role:${scriptId}`).setLabel("Get Role").setEmoji("👤").setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId(`reset_hwid:${scriptId}`).setLabel("Reset HWID").setEmoji("⚙️").setStyle(ButtonStyle.Secondary)
  );
  const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`get_stats:${scriptId}`).setLabel("Get Stats").setEmoji("📊").setStyle(ButtonStyle.Secondary)
  );

  const sent = await channel.send({ embeds: [embed], components: [row1, row2, row3] });
  try { await panelConfigRequest(actor, scriptId, { action: 'set', channelId: String(channel.id), messageId: String(sent.id) }); }
  catch (err) { try { await sent.delete(); } catch {} throw err; }
}

// ==================== SMALL UI HELPER ====================
function scriptSelectOptions(scripts) {
  return [...scripts].sort((a, b) => a.name.localeCompare(b.name)).slice(0, 25).map(s =>
    new StringSelectMenuOptionBuilder()
      .setLabel(s.name.length > 50 ? s.name.slice(0, 47) + "..." : s.name)
      .setValue(s.id)
  );
}

// ==================== INTERACTION HANDLER ====================
// Shared interaction handler (attached to every bot)
async function handleInteraction(interaction) {
  try {
    if (interaction.isAutocomplete?.()) return await handleAutocomplete(interaction);
    // A personal profile needs neither a guild nor a manager role. Putting it
    // behind the script-management gate made an ordinary creator's /profile
    // fail before it ever reached the website. Server-avatar permission is
    // checked separately in the handler; no script authority is granted here.
    if (interaction.isChatInputCommand() && interaction.commandName === 'profile') {
      if (!(await deferEphemeral(interaction))) return;
    }
    logInteractionAttempt(interaction);
    if ((interaction.isButton() && String(interaction.customId || '').startsWith('panel_link:')) ||
        (interaction.isModalSubmit() && String(interaction.customId || '').startsWith('panel_bind:'))) {
      return await handlePanelScriptLink(interaction);
    }
    if ((interaction.isStringSelectMenu() && String(interaction.customId || '').startsWith('script_pick:')) ||
        (interaction.isButton() && String(interaction.customId || '').startsWith('script_page:'))) {
      return await handleScriptPicker(interaction);
    }
    // These commands need website reads and a maintenance check. Acknowledge
    // before any network calls so Discord's interaction deadline cannot expire.
    if (interaction.isChatInputCommand() && (MANAGER_SCRIPT_COMMANDS.has(interaction.commandName) ||
        OWNER_SCRIPT_COMMANDS.has(interaction.commandName) || SELF_SCRIPT_COMMANDS.has(interaction.commandName) ||
        interaction.commandName === 'deletepanel' || LEGACY_SCRIPT_COMMANDS.has(interaction.commandName))) {
      // Cookie is handled separately (public defer, not ephemeral)
      if (interaction.commandName === 'cookie') {
        // fall through to cookie handler below
      } else {
        const self = SELF_SCRIPT_COMMANDS.has(interaction.commandName);
        if (!interaction.guild || !interaction.guildId) return respondEphemeral(interaction, '❌ Use this command in a server.');
        if (!(await deferEphemeral(interaction))) return;
        if (!self && !await canUseScriptTools(interaction)) return respondEphemeral(interaction, '❌ Only the script owner or their delegated staff can use this tool.');
      }
    }
    const isRedeemButton = interaction.isButton() && interaction.customId === "redeem_key";
    const isRedeemSubmit = interaction.isModalSubmit() && interaction.customId === "modal_redeem";

    // A modal itself must be the initial Discord response. Do not defer or wait
    // for HTTP/blacklist checks here; enforce both when the modal is submitted.
    if (isRedeemButton) {
      try {
        const modal = new ModalBuilder().setCustomId("modal_redeem").setTitle("Redeem Key");
        const keyInput = new TextInputBuilder()
          .setCustomId("input_key").setLabel("Key")
          .setPlaceholder("Enter your key here...").setStyle(TextInputStyle.Short).setRequired(true);
        modal.addComponents(new ActionRowBuilder().addComponents(keyInput));
        return await interaction.showModal(modal);
      } catch (err) {
        console.error("Failed to open redeem modal:", err?.message || err);
        if (!interaction.deferred && !interaction.replied) {
          return interaction.reply({ content: "❌ Failed to open modal. Please try again.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        return;
      }
    }

    // Acknowledge before network calls, including on modal submission. Other
    // modal-opening buttons must not be deferred here.
    const cid0 = interaction.customId || "";
    const deferredPanelButton = interaction.isButton() && (
      MOBILE.isMobileViewId(cid0) || cid0.startsWith("get_script:") || cid0.startsWith("get_role:") || cid0 === "get_role" ||
      cid0.startsWith("reset_hwid:") || cid0 === "reset_hwid" ||
      cid0.startsWith("get_stats:") || cid0 === "get_stats"
    );
    if ((isRedeemSubmit || deferredPanelButton) && !interaction.deferred && !interaction.replied) {
      try {
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });
      } catch (err) {
        console.error("Discord acknowledgement failed:", err?.message || err);
        return;
      }
    }

    // The modal is already acknowledged; slow maintenance checks cannot make
    // Discord discard it. Server-side redeem also checks committed settings.
    const maintSensitive = deferredPanelButton || isRedeemSubmit || interaction.isStringSelectMenu() ||
      (interaction.isChatInputCommand() && !['cookie','panelcheck'].includes(interaction.commandName) &&
        (MANAGER_SCRIPT_COMMANDS.has(interaction.commandName) || OWNER_SCRIPT_COMMANDS.has(interaction.commandName) ||
         SELF_SCRIPT_COMMANDS.has(interaction.commandName) || LEGACY_SCRIPT_COMMANDS.has(interaction.commandName) ||
         ['deletepanel','redeem'].includes(interaction.commandName)));
    if (maintSensitive) {
      if (interaction.isStringSelectMenu() && String(interaction.customId || '').startsWith('whitelist_pick:') && !interaction.deferred && !interaction.replied) {
        try { await interaction.deferUpdate(); } catch { return; }
      } else if (!(await deferEphemeral(interaction))) return;
      if (await replyIfMaintenance(interaction)) return;
    }

    if (interaction.isChatInputCommand() && interaction.commandName === 'keydrop') {
      let operation, publicationStarted = false;
      try {
        const scriptId = String(interaction.options.getString('script') || '');
        const invoke = async (action) => (await axios.post(`${CONFIG.apiBase}/api/internal/keydrop`, {
          action, scriptId, guildId: String(interaction.guildId), channelId: String(interaction.channelId),
          actorId: String(interaction.user.id), operationId: String(interaction.id),
        }, {headers: internalHeaders, timeout: 8000})).data;
        operation = invoke;
        const start = await invoke('start');
        if (!start?.ok) throw Error('Drop not confirmed');
        await interaction.editReply({content: 'Counting publicly. The key is only posted after it is saved.', allowedMentions: {parse: []}});
        await runKeydropCountdown(interaction.channel, {scriptName: start.scriptName,
          issueKey: async () => { const result = await invoke('complete'); if (!result?.ok || typeof result.key !== 'string') throw Error('Key not saved'); return result.key; },
          beforePublish: async () => { if (!(await invoke('publish'))?.ok) throw Error('Publication not saved'); publicationStarted = true; }});
        await interaction.editReply({content: '✅ Key drop complete. The first person to redeem it in the panel receives access.'}).catch(() => {});
      } catch (_) {
        if (operation && !publicationStarted) await operation('cancel').catch(() => {});
        await respondEphemeral(interaction, publicationStarted
          ? '⚠️ The final Discord message could not be confirmed. Check the channel before retrying; any announced key stays valid.'
          : '❌ Key drop could not finish. Check your script ownership, panel and channel permissions, then try again. No unsaved key was announced.');
      }
      return;
    }
    if (await extras.handle(interaction)) return;

    // Self-service commands only list panels in this guild and then reuse the
    // same key, blacklist and cooldown checks as the corresponding buttons.
    let selfServiceId = "";
    const selfAliases = { script: "get_script", getrole: "get_role", "reset-hwid": "reset_hwid" };
    const alias = interaction.isChatInputCommand() ? selfAliases[interaction.commandName] : null;
    if (alias) {
      if (!interaction.guild || !interaction.guildId) return interaction.reply({ content: "❌ Use this command in the panel's server.", flags: MessageFlags.Ephemeral }).catch(() => {});
      if (!interaction.deferred && !interaction.replied) {
        try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); } catch { return; }
      }
      const selection = await guildScriptForCommand(interaction, 'panel');
      if (selection.pending) return;
      if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
      selfServiceId = `${alias}:${selection.script.id}`;
    }

    if (deferredPanelButton) {
      const parts = cid0.split(':');
      const id = MOBILE.isMobileViewId(cid0) ? MOBILE.scriptIdFromCustomId(cid0) : cid0.startsWith('get_script:') && parts.length >= 3 ? parts[2] : parts[1];
      try {
        if (!interaction.guildId || !id || !(await fetchScriptChoices(interaction, { scope: 'panel', scriptId: id })).scripts.length) {
          return respondEphemeral(interaction, '❌ This panel is not available in this server. Ask its owner to run /setuppanel here.');
        }
      } catch {
        return respondEphemeral(interaction, '❌ Could not verify this panel with the website. Try again later.');
      }
    }

    // Keep the existing cached/global blacklist check. Redeem additionally
    // checks the committed, script-specific policy once the key is known.
    if ((selfServiceId || interaction.isButton() || interaction.isModalSubmit() || interaction.isStringSelectMenu()) && interaction.guild) {
      let sid = null;
      const cid = selfServiceId || interaction.customId || "";
      if (MOBILE.isMobileViewId(cid)) sid = MOBILE.scriptIdFromCustomId(cid);
      else if (cid.startsWith("get_script:")) {
        const p = cid.split(":").filter(Boolean);
        sid = p.length >= 3 ? p[2] : (p[1] || null);
      }
      else if (cid.startsWith("get_role:")) sid = cid.split(":")[1] || null;
      else if (cid.startsWith("reset_hwid:")) sid = cid.split(":")[1] || null;
      else if (cid.startsWith("get_stats:")) sid = cid.split(":")[1] || null;

      const blCheck = await checkUserBlacklisted(interaction, sid);
      if (blCheck) {
        const msg = blCheck === "user"
          ? "❌ You have been blacklisted from this script by the owner."
          : `❌ Your role <@&${blCheck}> has been blacklisted from this script.`;
        if (interaction.deferred) return interaction.editReply({ content: msg }).catch(() => {});
        if (!interaction.replied) return interaction.reply({ content: msg, flags: MessageFlags.Ephemeral }).catch(() => {});
        return;
      }
    }

    // ==================== BUTTONS ====================
    if (interaction.isButton() || selfServiceId) {
      const mobileView = MOBILE.isMobileViewId(interaction.customId);
      const customId = mobileView ? 'get_script:' + MOBILE.scriptIdFromCustomId(interaction.customId) : selfServiceId || interaction.customId;

      // Cookie game cookie button click (only after countdown 0)
      if (customId.startsWith("cookie_click:")) {
        try { await interaction.deferUpdate(); } catch { return; }
        if (await replyIfMaintenance(interaction, true)) return;
        const messageId = customId.split(":")[1];
        const game = cookieGames.get(messageId);
        if (!game || game.guildId !== String(interaction.guildId) || game.channelId !== String(interaction.channelId)) {
          await interaction.followUp({ content: "❌ Cookie game is no longer active.", flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }

        if (!game.buttonVisible) {
          await interaction.followUp({ content: "⏳ Wait for the countdown to reach 0 first!", flags: MessageFlags.Ephemeral }).catch(() => {});
          return;
        }

        const userId = String(interaction.user.id);
        const isFirst = !game.firstClickerId;
        if (isFirst) {
          game.firstClickerId = userId;
        }
        game.clickerIds.add(userId);

        try {
          await interaction.editReply({
            embeds: [cookieGameEmbed(game)],
            components: cookieGameComponents(game, messageId),
          });

          // Whitelist the first clicker on the selected script (if any)
          if (isFirst && game.scriptId) {
              try {
                const guildConfig = readConfig()[interaction.guildId] || {};
                const buyerRoleId = guildConfig.buyerRoles?.[game.scriptId] || guildConfig.buyerRole || null;

                // The winner is the recipient, never the management actor.
                // Re-fetch the creator's current roles before this delayed grant.
                const creator = await interaction.guild.members.fetch({ user: game.creatorId, force: true });
                if (!hasPermission(creator, interaction.guildId)) throw Error('Game creator no longer has permission');
                const actor = { ...interaction, user: { id: game.creatorId }, member: creator };
                const accessData = await guildAccessRequest(actor, game.scriptId, {
                  action: "grant",
                  userIds: [userId],
                  durationMs: null,
                });

                const added = Array.isArray(accessData.addedUserIds) && accessData.addedUserIds.includes(userId);

                // Assign buyer role if configured
                if (buyerRoleId && added) {
                  try {
                    await interaction.client.rest.put(
                      Routes.guildMemberRole(interaction.guildId, userId, String(buyerRoleId))
                    );
                  } catch (roleErr) {
                    console.error(`❌ cookie buyer role failed: ${roleErr?.message || roleErr}`);
                  }
                }

                const panelChannelId = accessData?.panelChannelId || null;
                void interaction.channel?.send?.({
                  content: whitelistNotice(userId, game.scriptName, panelChannelId),
                  allowedMentions: { parse: [], users: [userId] },
                }).catch(() => {});
              } catch (err) {
                console.error(`❌ cookie whitelist failed: ${err?.message || err}`);
                void interaction.channel?.send?.({
                  content: `❌ Whitelist failed for <@${userId}>: ${err?.message || err}`,
                }).catch(() => {});
              }
            }
        } catch (err) {
          console.error(`❌ cookie click failed: ${err?.message || err}`);
          await interaction.followUp({ content: "❌ Failed to record cookie click.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        return;
      }

      if (customId.startsWith("get_script:")) {
        // Always ack fast so Discord never stays on "thinking..."
        if (!interaction.deferred && !interaction.replied) {
          try {
            await interaction.deferReply({ flags: MessageFlags.Ephemeral });
          } catch (e) {
            console.error("get_script defer failed:", e?.message || e);
          }
        }

        const safeEdit = async (content, scriptId = null) => {
          try {
            if (interaction.deferred || interaction.replied) {
              await interaction.editReply({ content: String(content).slice(0, 1900), components: scriptId && !mobileView ? [MOBILE.mobileViewRow(scriptId)] : [], allowedMentions: {parse: []} });
            } else {
              await interaction.reply({ content: String(content).slice(0, 1900), components: scriptId && !mobileView ? [MOBILE.mobileViewRow(scriptId)] : [], flags: MessageFlags.Ephemeral, allowedMentions: {parse: []} });
            }
          } catch (e) {
            console.error("get_script editReply failed:", e?.message || e);
          }
        };

        try {
          // Support both get_script:ownerId:scriptId and legacy get_script:scriptId
          const parts = customId.split(":").filter(Boolean);
          const scriptId = String(parts.length >= 3 ? parts[2] : parts[1] || "").trim();
          if (!scriptId) {
            await safeEdit("❌ Invalid panel (missing script id). Please re-run /setuppanel.");
            return;
          }

          let isFreeMode = false;
          try {
            const freeModeRes = await axios.get(
              `${CONFIG.apiBase}/api/freemode/${interaction.guildId}/${scriptId}`,
              { headers: internalHeaders, timeout: 5000 }
            );
            isFreeMode = freeModeRes.data?.freeMode === true;
          } catch (err) {
            console.error(`❌ freemode check failed: ${describeAxiosError(err)}`);
            // Do not offer keyless execution based on a stale guild cache.
            // Paid users may still retrieve their committed key below.
            isFreeMode = false;
          }

          if (isFreeMode) {
            const loaderCode = require('./loader-command')(`${CONFIG.apiBase}/api/loader/${scriptId}.lua`);
            await safeEdit(mobileView ? loaderCode : "```lua\n" + loaderCode + "\n```", scriptId);
            return;
          }

          // Another bot replica may have just redeemed this key. Read the
          // committed store rather than waiting for the five-minute cache refresh.
          const committedKeys = await readCommittedBotKeys(scriptId);
          const userKeys = committedKeys.filter(
            (k) =>
              String(k.userId) === String(interaction.user.id) &&
              String(k.scriptId) === String(scriptId)
          );
          const validKey = userKeys.find(activeBotKey);
          if (!validKey) return notWhitelisted(interaction);

          const loaderCode =
            `script_key = "${validKey.key}"\n` +
            require('./loader-command')(`${CONFIG.apiBase}/api/loader/${validKey.scriptId}.lua`);
          await safeEdit(mobileView ? loaderCode : "```lua\n" + loaderCode + "\n```", scriptId);
        } catch (err) {
          console.error("Get script error:", err);
          await safeEdit("❌ Failed to get script. Please try again in a few seconds.");
        }
        return;
      }

      if (customId.startsWith("get_role:") || customId === "get_role") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = customId.includes(":") ? customId.split(":")[1] : null;
          const keys = await readCommittedBotKeys(scriptId);
          const userKeys = keys.filter(k => String(k.userId) === String(interaction.user.id) &&
            (!scriptId || String(k.scriptId) === String(scriptId)) && activeBotKey(k));
          if (!userKeys.length) return notWhitelisted(interaction);

          const cfg = readConfig()[interaction.guildId] || {};
          const buyerRoleId = scriptId && cfg.buyerRoles && cfg.buyerRoles[scriptId]
            ? cfg.buyerRoles[scriptId] : cfg.buyerRole;
          if (!buyerRoleId) return interaction.editReply({ content: "❌ Buyer role has not been set for this script!" }).catch(() => {});

          const member = await interaction.guild.members.fetch(interaction.user.id);
          if (member.roles.cache.has(buyerRoleId)) return interaction.editReply({ content: "✅ You already have the buyer role!" }).catch(() => {});
          await member.roles.add(buyerRoleId);
          return interaction.editReply({ content: "✅ Buyer role has been assigned!" }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to assign role." }).catch(() => {});
        }
      }

            if (customId.startsWith("reset_hwid:") || customId === "reset_hwid") {
        if (!interaction.deferred && !interaction.replied) {
          if (!(await deferEphemeral(interaction))) return;
        }
        try {
          const scriptId = customId.includes(":") ? customId.split(":")[1] : null;
          if (!scriptId) {
            return interaction.editReply({ content: "❌ Invalid panel (missing script id). Re-run /setuppanel." }).catch(() => {});
          }

          // The server checks ownership, binding and cooldown against the locked
          // committed store. A local pre-check can be stale after a project-key
          // redeem or a first run on another bot/replica.
          const res = await axios.post(
            `${CONFIG.apiBase}/api/hwid/reset-self`,
            {
              userId: interaction.user.id,
              scriptId: String(scriptId),
              guildId: String(interaction.guildId),
            },
            { headers: internalHeaders, timeout: 10000 }
          );
          const data = res.data || {};
          if (data.success) {
            return interaction.editReply({
              content:
                "✅ **HWID reset.** Run the loader once on your new device to bind again.\n" +
                (data.nextResetAt
                  ? `Next reset available: <t:${Math.floor(new Date(data.nextResetAt).getTime() / 1000)}:R>`
                  : ""),
            }).catch(() => {});
          }
          if (data.code === "NO_ACTIVE_KEY" || data.reason === "No key found for this script.") {
            return notWhitelisted(interaction);
          }
          if (data.cooldown) {
            const until = data.nextResetAt
              ? `<t:${Math.floor(new Date(data.nextResetAt).getTime() / 1000)}:R>`
              : "later";
            return interaction.editReply({
              content: `⏳ **Cooldown.** You can reset again ${until}.\n${data.reason || ""}`,
            }).catch(() => {});
          }
          if (data.reason === "HWID is not bound yet.") return interaction.editReply({
            content: "ℹ️ HWID is not bound yet. It will lock on your **first** successful run.",
          }).catch(() => {});
          return interaction.editReply({
            content: `❌ ${data.reason || data.error || "Reset failed."}`,
          }).catch(() => {});
        } catch (err) {
          console.error("reset_hwid button:", describeAxiosError(err));
          const msg =
            err.response?.data?.reason ||
            err.response?.data?.error ||
            "Failed to reset HWID. Try again.";
          return interaction.editReply({ content: `❌ ${msg}` }).catch(() => {});
        }
      }

      if (customId.startsWith("get_stats:") || customId === "get_stats") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = customId.includes(":") ? customId.split(":")[1] : null;
          const keys = await readCommittedBotKeys(scriptId);
          const relevantKeys = keys.filter(k => String(k.userId) === String(interaction.user.id) &&
            (!scriptId || String(k.scriptId) === String(scriptId)));
          if (!relevantKeys.some(activeBotKey)) return notWhitelisted(interaction);

          let stats = `📊 **YOUR KEY STATUS**\n\n`;
          relevantKeys.forEach(k => {
            const isExpired = !activeBotKey(k);
            stats += `• Status: ${isExpired ? "❌ Expired" : "✅ Active"}\n`;
            stats += `• HWID: ${k.hwid ? "🔒 Bound" : "🔓 Not bound"}\n`;
            stats += `• Expiry: ${k.expiry ? new Date(k.expiry).toLocaleDateString() : "♾️ Lifetime"}\n`;
            stats += `• Key: \`${k.key}\`\n\n`;
          });
          if (stats.length > 2000) stats = stats.slice(0, 1990) + "\n...";
          return interaction.editReply({ content: stats }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to get stats." }).catch(() => {});
        }
      }
    }

    // ==================== MODAL ====================
    if (isRedeemSubmit) {
      try {
        const keyInput = interaction.fields.getTextInputValue("input_key").toLowerCase().trim();
        if (!keyInput || keyInput.length > 256) {
          return interaction.editReply({ content: "❌ Invalid key." }).catch(() => {});
        }
        const [roleIds] = await Promise.all([redeemRoleIds(interaction), storeWriteChain]);
        const response = await axios.post(`${CONFIG.apiBase}/api/keys/redeem`, {
          key: keyInput,
          userId: String(interaction.user.id),
          username: String(interaction.user.username || ""),
          roleIds,
        }, { headers: internalHeaders, timeout: 20000 });
        const data = response.data;
        const keyData = data?.key;
        if (!data?.success || !keyData?.key || !keyData.scriptId || String(keyData.userId) !== String(interaction.user.id)) {
          throw new Error("Invalid redeem response from server");
        }
        const redeemed = Array.isArray(data.keys) ? data.keys : [keyData];
        if (!redeemed.length || redeemed.some(k => !k?.scriptId ||
            String(k.key || "").toLowerCase().trim() !== keyInput || String(k.userId) !== String(interaction.user.id))) {
          throw new Error("Invalid redeem bundle from server");
        }
        cacheRedeemedKeys(redeemed);

        const cfg = readConfig()[interaction.guildId] || {};
        const buyerRoleIds = [...new Set(redeemed.map(k => cfg.buyerRoles?.[k.scriptId] || cfg.buyerRole).filter(Boolean))];
        let roleFailed = false;
        if (buyerRoleIds.length && interaction.guild) {
          try {
            const member = await interaction.guild.members.fetch(interaction.user.id);
            for (const roleId of buyerRoleIds) {
              try { await member.roles.add(roleId); }
              catch (err) { roleFailed = true; console.warn("Key redeemed but buyer role could not be assigned:", err?.message || err); }
            }
          } catch (err) {
            roleFailed = true;
            console.warn("Key redeemed but buyer role could not be assigned:", err?.message || err);
          }
        }

        let content = data.alreadyOwned
          ? "✅ This key was already redeemed by you."
          : "✅ Key redeemed successfully!";
        if (roleFailed) content += "\n⚠️ Buyer role could not be assigned. Try Get Role or contact an admin.";
        return interaction.editReply({ content }).catch(() => {});
      } catch (err) {
        const code = err.response?.data?.code;
        const messages = {
          INVALID_KEY: "❌ Invalid key.",
          EXPIRED_KEY: "❌ This key has expired.",
          KEY_USED: "❌ This key is already used by another user.",
          ALREADY_HAS_ACCESS: "❌ You already have access to this script. You cannot redeem another key for it.",
          BLACKLISTED_USER: "❌ You have been blacklisted from this script by the owner.",
          BLACKLISTED_ROLE: "❌ Your role has been blacklisted from this script.",
          ROLE_CHECK_UNAVAILABLE: "❌ Could not verify your Discord roles. Please try again.",
        };
        if (code === "MAINTENANCE") {
          const message = String(err.response.data.message || "Kingmor is under maintenance. Please try again later.").slice(0, 1800);
          return interaction.editReply(maintenanceReply(message)).catch(() => {});
        }
        if (!messages[code]) console.error("Key redeem failed:", describeAxiosError(err));
        return interaction.editReply({ content: messages[code] || "❌ Failed to redeem key. Please try again later." }).catch(() => {});
      }
    }

    // ==================== SELECT MENUS ====================
    if (interaction.isStringSelectMenu()) {

      if (interaction.customId === "deletescript_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = String(interaction.values[0] || '');
          const current = await fetchScriptById(scriptId, interaction.guildId);
          if (!await canUseScriptTools(interaction) || !current || String(current.ownerId) !== String(interaction.user.id)) {
            return interaction.editReply({ content: "❌ Script not found or not yours in this server." }).catch(() => {});
          }
          await axios.delete(`${CONFIG.apiBase}/api/scripts/internal/${scriptId}`, {
            headers: { ...internalHeaders, "x-owner-id": interaction.user.id }, params: { guildId: String(interaction.guildId) }, timeout: 8000
          });
          // The website deleted the script and its keys in one committed
          // transaction. Only update this bot's cache; do not re-send a large,
          // potentially stale snapshot after that successful deletion.
          storeCache.keys = (Array.isArray(storeCache.keys) ? storeCache.keys : [])
            .filter(k => String(k.scriptId) !== String(scriptId));
          // Clear any guild panels that pointed at this script (fixes stuck panel slots)
          const cfg = JSON.parse(JSON.stringify(readConfig()));
          let panelsCleared = 0;
          for (const gid of Object.keys(cfg)) {
            const g = cfg[gid];
            if (!g) continue;
            if (g.panels && g.panels[scriptId]) {
              delete g.panels[scriptId];
              panelsCleared++;
            }
            if (g.buyerRoles) delete g.buyerRoles[scriptId];
            if (g.panelScriptId === scriptId) {
              delete g.panelScriptId;
              delete g.panelOwnerId;
              delete g.panelChannelId;
              panelsCleared++;
            }
          }
          // Panel/buyer-role cleanup already committed on the website.
          // Update only this cache; never send a stale whole-store snapshot.
          storeCache.botconfig = cfg;
          clearCache(interaction.user.id);
          return interaction.editReply({
            content: `✅ Script and all its keys have been permanently deleted!` +
              (panelsCleared ? `\n🧹 Cleared **${panelsCleared}** panel slot(s) that used this script.` : "")
          }).catch(() => {});
        } catch (err) {
          console.error(`❌ deletescript failed: ${describeAxiosError(err)}`);
          return interaction.editReply({ content: "❌ Failed to delete script." }).catch(() => {});
        }
      }

      if (interaction.customId === "freemode_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = String(interaction.values[0] || "");
          const tempData = freeModeTempData.get(interaction.user.id);
          const current = await fetchScriptById(scriptId, interaction.guildId);
          if (!tempData || tempData.guildId !== String(interaction.guildId) || !tempData.allowed.includes(scriptId) ||
              !await canUseScriptTools(interaction) ||
              !current || !coversOwner(interaction, current.ownerId) ||
              (tempData.mode === "enable" && !(await checkPremium(String(current.ownerId))))) {
            return interaction.editReply({ content: "❌ Session expired or not authorized. Run /freemode again." }).catch(() => {});
          }
          const { mode } = tempData;
          freeModeTempData.delete(interaction.user.id);
          const enabled = mode === "enable";
          const result = await axios.post(`${CONFIG.apiBase}/api/freemode/update`,
            {guildId:String(interaction.guildId),scriptId,userId:String(interaction.user.id),enabled},
            {headers:internalHeaders,timeout:12000});
          const data=result.data;
          if (data?.success!==true || data.freeMode!==enabled || data.policy?.freeMode!==enabled ||
              !/^[0-9a-f]{32}$/.test(data.policy?.revision||'')) throw Error('Access update unconfirmed');
          // Cache only the confirmed targeted change. A whole-store snapshot
          // must never reopen another server's disabled Free Mode.
          const next=ACCESS.setPolicy(readConfig(),{guildId:String(interaction.guildId),scriptId,userId:String(interaction.user.id),enabled});
          next.config.accessPolicy[scriptId]=data.policy;
          storeCache.botconfig=next.config;

          return interaction.editReply({
            content: `✅ Free mode has been **${enabled ? "ENABLED" : "DISABLED"}**!`
          }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to update free mode." }).catch(() => {});
        }
      }

      if (interaction.customId === "freemode_mode_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const mode = interaction.values[0];
          if (!['enable', 'disable'].includes(mode) || !await canUseScriptTools(interaction) || (mode === 'enable' && !(await checkPremium(interaction.user.id)))) {
            return interaction.editReply({ content: "❌ Selection is not authorized." }).catch(() => {});
          }
          const myScripts = await getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true });
          if (myScripts.length === 0) return interaction.editReply({ content: "❌ You don't have any scripts yet." }).catch(() => {});

          freeModeTempData.set(interaction.user.id, { mode, guildId: String(interaction.guildId), allowed: myScripts.map(s => String(s.id)) });
          const select = new StringSelectMenuBuilder()
            .setCustomId("freemode_select").setPlaceholder("Select a script...").addOptions(scriptSelectOptions(myScripts));

          return interaction.editReply({
            content: `Select a script to ${mode} free mode:`,
            components: [new ActionRowBuilder().addComponents(select)]
          }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to load scripts." }).catch(() => {});
        }
      }

      if (interaction.customId === "cooldownhwid_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = interaction.values[0];
          const temp = cooldownTempData.get(interaction.user.id);
          const current = await fetchScriptById(scriptId, interaction.guildId);
          if (!temp || temp.guildId !== String(interaction.guildId) || !temp.allowed.includes(String(scriptId)) ||
              !await canUseScriptTools(interaction) || !current || String(current.ownerId) !== String(interaction.user.id)) {
            return interaction.editReply({ content: "❌ Session expired or not authorized. Run /cooldownhwid again." }).catch(() => {});
          }
          cooldownTempData.delete(interaction.user.id);

          const myScripts = await getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true });
          const s = myScripts.find(x => x.id === scriptId);

          if (temp.action === "disable") {
            await axios.post(`${CONFIG.apiBase}/api/cooldown/clear`,
              { scriptId, userId: interaction.user.id, guildId: String(interaction.guildId) },
              { headers: internalHeaders, timeout: 8000 }
            );
            return interaction.editReply({
              content: `✅ HWID reset cooldown for **${s?.name || scriptId}** disabled. Default cooldown applies.`
            }).catch(() => {});
          }

          if (temp.action === "enable") {
            await axios.post(`${CONFIG.apiBase}/api/cooldown/set`,
              { scriptId, userId: interaction.user.id, guildId: String(interaction.guildId), cooldownMs: 24 * 60 * 60 * 1000 },
              { headers: internalHeaders, timeout: 8000 }
            );
            return interaction.editReply({
              content: `✅ HWID reset cooldown for **${s?.name || scriptId}** enabled (default: 24 hours).`
            }).catch(() => {});
          }

          // temp.action === undefined (set with duration)
          await axios.post(`${CONFIG.apiBase}/api/cooldown/set`,
            { scriptId, userId: interaction.user.id, guildId: String(interaction.guildId), cooldownMs: temp.ms },
            { headers: internalHeaders, timeout: 8000 }
          );

          return interaction.editReply({
            content: `✅ HWID reset cooldown for **${s?.name || scriptId}** set to **${formatDuration(temp.ms)}**.`
          }).catch(() => {});
        } catch (err) {
          console.error(`❌ cooldownhwid_select failed: ${describeAxiosError(err)}`);
          return interaction.editReply({ content: "❌ Failed to set cooldown." }).catch(() => {});
        }
      }

      if (interaction.customId === "resethwiduser_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = interaction.values[0];
          const temp = resetHwidUserTempData.get(interaction.user.id);
          const current = await fetchScriptById(scriptId, interaction.guildId);
          if (!temp || temp.guildId !== String(interaction.guildId) || !temp.allowed.includes(String(scriptId)) ||
              !await canUseScriptTools(interaction) ||
              !current || !coversOwner(interaction, current.ownerId) ||
              !(await checkPremium(String(current.ownerId)))) {
            return interaction.editReply({ content: "❌ Session expired or not authorized. Run /resethwiduser again." }).catch(() => {});
          }
          resetHwidUserTempData.delete(interaction.user.id);
          const result = await guildAccessRequest(interaction, scriptId, { action: 'reset', userId: String(temp.targetUserId) });
          return interaction.editReply({ content: result.resetCount
            ? `✅ HWID reset for <@${temp.targetUserId}>.` : "ℹ️ No HWID is currently bound for that user and script." }).catch(() => {});
        } catch (err) {
          console.error(`❌ resethwiduser_select failed: ${describeAxiosError(err)}`);
          return interaction.editReply({ content: "❌ Failed to reset HWID." }).catch(() => {});
        }
      }


      if (interaction.customId.startsWith("blacklist_pick:") || interaction.customId.startsWith("blacklistrole_select:")) {
        if (!(await deferEphemeral(interaction))) return;
        return interaction.editReply({ content: "❌ This old selection has expired. Run the blacklist command again and choose the script by name." }).catch(() => {});
      }

      if (interaction.customId === "deletepanel_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = String(interaction.values[0] || "");
          const panel = guildPanelForScript(interaction.guildId, scriptId);
          const script = await fetchScriptById(scriptId, interaction.guildId);
          if (!await canUseScriptTools(interaction) || !panel || !script ||
              !coversOwner(interaction, script.ownerId) || (panel.ownerId && String(panel.ownerId) !== String(script.ownerId))) {
            return interaction.editReply({ content: "❌ That panel is not yours in this server." }).catch(() => {});
          }
          const ok = await removePanel(interaction, scriptId);
          const lim = await checkPanelLimit(interaction.user.id);
          return interaction.editReply({
            content: ok
              ? ("✅ Panel slot removed.\nPanel usage: **" + lim.count + "/" + lim.max + "**")
              : "❌ Panel not found."
          }).catch(() => {});
        } catch (e) {
          return interaction.editReply({ content: "❌ Failed." }).catch(() => {});
        }
      }

      if (interaction.customId === "setuppanel_select") {
        // Pending menus from an older bot version are not new authority.
        return respondEphemeral(interaction, '❌ This old panel picker expired. Run /setuppanel again to load the current list.');
      }

      if (interaction.customId === "setbuyerrole_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = interaction.values[0];
          const tempData = buyerRoleTempData.get(interaction.user.id);
          const current = await fetchScriptById(scriptId, interaction.guildId);
          if (!tempData || tempData.guildId !== String(interaction.guildId) || !tempData.allowed.includes(String(scriptId)) ||
              !interaction.member?.permissions?.has(PermissionFlagsBits.Administrator) || !current || String(current.ownerId) !== String(interaction.user.id)) {
            return interaction.editReply({ content: "❌ Session expired or not authorized." }).catch(() => {});
          }
          const { roleId } = tempData;
          const role = await interaction.guild.roles.fetch(roleId);
          const checked = validateRoleOption(interaction, role);
          if (!checked.ok) return interaction.editReply({ content: checked.error }).catch(() => {});
          buyerRoleTempData.delete(interaction.user.id);
          await panelConfigRequest(interaction, scriptId, { action: 'buyer-role', roleId: String(roleId) });

          return interaction.editReply({ content: `✅ Buyer role <@&${roleId}> has been set!` }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to set buyer role." }).catch(() => {});
        }
      }

      if (interaction.customId === "setwebhook_select") {
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = String(interaction.values?.[0] || '');
          const tempData = webhookTempData.get(interaction.user.id);
          if (!tempData || tempData.guildId !== String(interaction.guildId) || !tempData.allowed.includes(scriptId) ||
              !interaction.guild || !await canUseScriptTools(interaction)) {
            return interaction.editReply({ content: "❌ Selection expired or not authorized. Run /setwebhook again.", components: [] }).catch(() => {});
          }
          webhookTempData.delete(interaction.user.id);

          const myScripts = await getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true });
          const selectedScript = myScripts.find(s => String(s.id) === scriptId);
          if (!selectedScript) return interaction.editReply({ content: "❌ Script not found or not yours.", components: [] }).catch(() => {});

          await saveExecutionWebhook(scriptId, interaction.user.id, tempData.url, interaction.guildId);
          return interaction.editReply(executionWebhookReply(selectedScript.name)).catch(() => {});
        } catch (err) {
          // Never echo HTTP response data/request bodies containing a webhook
          // credential, even into application logs.
          console.error(`❌ setwebhook_select failed: ${Number(err?.response?.status) || 'request failed'}`);
          return interaction.editReply({ content: "❌ Failed to set webhook.", components: [] }).catch(() => {});
        }
      }

      if (interaction.customId.startsWith("genkey_select:")) {
        if (!(await deferEphemeral(interaction))) return;
        return interaction.editReply({ content: "❌ This old selection has expired. Run /genkey again and choose a script by name." }).catch(() => {});
      }
    }

    // ==================== SLASH COMMANDS ====================
    if (interaction.isChatInputCommand()) {
      const commandName = interaction.commandName;

      if (commandName === "premiumwhitelist") {
        if (!isBotOwner(interaction.user.id)) {
          return interaction.reply({
            content: "❌ This command is restricted to the bot owner only.",
            flags: MessageFlags.Ephemeral
          }).catch(() => {});
        }

        try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); }
        catch (err) {
          console.error("Premium whitelist acknowledgement failed:", err?.message || err);
          return;
        }
        const sub = interaction.options.getSubcommand();

        try {
          if (sub === "add") {
            const targetUser = interaction.options.getUser("user");
            const targetRole = interaction.options.getRole("role");
            if (!!targetUser === !!targetRole) {
              return interaction.editReply({ content: "❌ Choose exactly one target: a user OR a role." }).catch(() => {});
            }
            if (targetRole) {
              if (!interaction.guild || !interaction.guildId) {
                return interaction.editReply({ content: "❌ Select a role from the server where this command is run." }).catch(() => {});
              }
              if (!targetRole.id || String(targetRole.id) === String(interaction.guildId)) {
                return interaction.editReply({ content: "❌ Please select a specific role, not @everyone." }).catch(() => {});
              }
              if (targetRole.guild && String(targetRole.guild.id) !== String(interaction.guildId)) {
                return interaction.editReply({ content: "❌ That role is not from this server." }).catch(() => {});
              }
            }

            const durationInput = String(interaction.options.getString("duration") || "").trim().toLowerCase();
            // Preserve the historical literal `0` lifetime form for this admin command.
            const parsed = durationInput === "0" ? { ms: null, label: "Lifetime" } : parseWhitelistDuration(durationInput);
            if (!parsed) return interaction.editReply({
              content: "❌ Invalid duration. Use `1s`, `1min`, `1h`, `1d`, `1w`, `1m`, `1y`, or `lifetime`. Month = 30 days; year = 365 days."
            }).catch(() => {});
            const expiry = parsed.ms === null ? null : new Date(Date.now() + parsed.ms).toISOString();
            const durationLabel = parsed.label;

            const planChoice = (interaction.options.getString("plan") || "premium").toLowerCase();
            const plan = PLAN.normalizePlan(planChoice || "premium");
            const planLabel = PLAN.planBadge(plan);
            let userIds = targetUser ? [String(targetUser.id)] : [];
            if (targetRole) {
              try {
                userIds = await premiumRoleMemberIds(interaction, String(targetRole.id));
              } catch (err) {
                console.error("Could not fetch role members for premium whitelist:", err?.message || err);
                const timedOut = /interaction time limit/i.test(String(err?.message || ""));
                return interaction.editReply({
                  content: timedOut
                    ? "❌ Member retrieval exceeded the time limit. No users were changed; retry the command."
                    : "❌ Could not retrieve the complete server member list. Enable Server Members Intent for the bot and try again. No users were changed."
                }).catch(() => {});
              }
              if (!userIds.length) {
                return interaction.editReply({ content: `ℹ️ No human members currently have <@&${targetRole.id}>. No users were changed.`, allowedMentions: { parse: [] } }).catch(() => {});
              }
            }

            let granted = 0, skipped = 0;
            // Discord interaction tokens expire after 15 minutes. Stop before
            // that deadline rather than continuing changes without a response.
            const startedAt = Number.isFinite(interaction.createdTimestamp) ? interaction.createdTimestamp : Date.now();
            const deadline = startedAt + 14 * 60 * 1000;
            for (let i = 0; i < userIds.length; i += PREMIUM_BATCH_SIZE) {
              if (Date.now() >= deadline) {
                return interaction.editReply({
                  content: `⚠️ Time limit reached: ${granted} granted, ${skipped} already had access. Retry to process the remaining members.`,
                }).catch(() => {});
              }
              const batch = userIds.slice(i, i + PREMIUM_BATCH_SIZE);
              try {
                const result = await grantPremiumBatch(batch, {
                  plan, expiry, skipExisting: !!targetRole, grantedBy: interaction.user.id,
                });
                granted += result.grantedUserIds.length;
                skipped += result.skippedUserIds.length;
              } catch (err) {
                console.error("Premium whitelist batch could not be confirmed:", describeAxiosError(err));
                const progress = targetRole ? ` ${granted} granted and ${skipped} already had access in confirmed batches.` : "";
                return interaction.editReply({
                  content: `❌ Premium update could not be confirmed.${progress} The remaining batch may or may not have completed. Check the server and retry.`,
                }).catch(() => {});
              }
            }

            const embed = new EmbedBuilder()
              .setTitle(`${PLAN.planBadge(plan)} Whitelist`)
              .setColor(EMBED_COLOR)
              .addFields(
                { name: "📦 Plan", value: planLabel, inline: true },
                { name: "⏱️ Duration", value: durationLabel, inline: true },
                { name: "📅 Expiry", value: expiry ? new Date(expiry).toLocaleString() : "♾️ Lifetime", inline: false }
              )
              .setFooter({ text: "Kingmor 👑" })
              .setTimestamp();
            if (targetRole) {
              embed.setDescription(`Current human members of <@&${targetRole.id}>: **${granted} granted**, **${skipped} already had access** (existing plans were preserved).\nThis applies to members present now; role membership is not monitored afterward.`);
            } else {
              embed.setDescription(`<@${targetUser.id}> has been granted **Kingmor ${planLabel}**.`)
                .addFields({ name: "👤 User", value: `<@${targetUser.id}>`, inline: true },
                  { name: "🆔 ID", value: String(targetUser.id), inline: true });
            }
            return interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
          }

          if (sub === "remove") {
            const targetUser = interaction.options.getUser("user");
            let result;
            try {
              const response = await axios.post(`${CONFIG.apiBase}/api/premium/set`, {
                userId: targetUser.id, remove: true,
              }, { headers: internalHeaders, timeout: 30000 });
              result = response?.data;
              if (!result?.success || !Array.isArray(result.removedUserIds)) throw new Error("Premium removal was not confirmed");
            } catch (err) {
              console.error("Premium removal could not be confirmed:", describeAxiosError(err));
              return interaction.editReply({ content: "❌ Premium removal could not be confirmed. Check the server and retry." }).catch(() => {});
            }
            const premium = { ...readPremium() };
            delete premium[String(targetUser.id)];
            storeCache.premium = premium;
            if (!result.removed) {
              return interaction.editReply({ content: `❌ <@${targetUser.id}> is not a Premium user.` }).catch(() => {});
            }
            const embed = new EmbedBuilder()
              .setTitle("🚫 Premium Revoked")
              .setDescription(`<@${targetUser.id}>'s Premium access has been **removed**.`)
              .setColor(EMBED_COLOR)
              .setTimestamp();
            return interaction.editReply({ embeds: [embed], allowedMentions: { parse: [] } }).catch(() => {});
          }

          if (sub === "list") {
            const premium = readPremium();
            const entries = Object.entries(premium);

            if (entries.length === 0) {
              return interaction.editReply({ content: "📭 No Premium users yet." }).catch(() => {});
            }

            let list = "👑 **PREMIUM USERS**\n\n";
            let activeCount = 0;
            let expiredCount = 0;

            const sorted = entries.sort((a, b) => {
              const aE = a[1].expiry ? new Date(a[1].expiry).getTime() : Infinity;
              const bE = b[1].expiry ? new Date(b[1].expiry).getTime() : Infinity;
              return aE - bE;
            });

            for (const [userId, data] of sorted.slice(0, 25)) {
              const isExpired = data.expiry && new Date(data.expiry) < new Date();
              if (isExpired) expiredCount++; else activeCount++;

              const statusIcon = isExpired ? "❌" : "✅";
              const expiryText = data.expiry
                ? (isExpired ? `Expired ${new Date(data.expiry).toLocaleDateString()}` : `Until ${new Date(data.expiry).toLocaleDateString()}`)
                : "♾️ Lifetime";

              list += `${statusIcon} <@${userId}>\n`;
              list += `   └ \`${userId}\` • ${expiryText}\n\n`;
            }

            list += `📊 **Total**: ${entries.length} | ✅ Active: ${activeCount} | ❌ Expired: ${expiredCount}`;
            if (entries.length > 25) list += `\n\n_Showing first 25 entries_`;
            if (list.length > 2000) list = list.slice(0, 1990) + "\n...";

            return interaction.editReply({ content: list }).catch(() => {});
          }

          if (sub === "check") {
            const targetUser = interaction.options.getUser("user");
            const premium = readPremium();
            const entry = premium[String(targetUser.id)];

            if (!entry) {
              return interaction.editReply({
                content: `🆓 <@${targetUser.id}> is **not** a Premium user.`
              }).catch(() => {});
            }

            const isExpired = entry.expiry && new Date(entry.expiry) < new Date();

            const embed = new EmbedBuilder()
              .setTitle("👑 Premium Status")
              .setColor(EMBED_COLOR)
              .addFields(
                { name: "👤 User", value: `<@${targetUser.id}>`, inline: true },
                { name: "🆔 ID", value: targetUser.id, inline: true },
                { name: "📊 Status", value: isExpired ? "❌ Expired" : "✅ Active", inline: true },
                { name: "📅 Since", value: entry.since ? new Date(entry.since).toLocaleString() : "Unknown", inline: false },
                { name: "⏱️ Expiry", value: entry.expiry ? new Date(entry.expiry).toLocaleString() : "♾️ Lifetime", inline: false }
              )
              .setFooter({ text: "Kingmor 👑" })
              .setTimestamp();

            return interaction.editReply({ embeds: [embed] }).catch(() => {});
          }

        } catch (err) {
          console.error("❌ premiumwhitelist error:", err);
          return interaction.editReply({ content: "❌ Failed to process command." }).catch(() => {});
        }
      }

      if (commandName === "premiuminfo") {
        if (!(await deferEphemeral(interaction))) return;
        const premium = await checkPremium(interaction.user.id);
        const statusText = premium ? "✅ **You are Premium!**" : "🆓 You are currently on the Free plan.";

        const embed = new EmbedBuilder()
          .setTitle("👑 Kingmor Premium")
          .setDescription(
            `${statusText}\n\n` +
            `**Free plan:** 3 scripts, 5 panels, lifetime whitelist, key system & HWID lock.\n\n` +
            `**Unlock Premium features:**\n` +
            `• 📜 **10 scripts** (Free: 3)\n` +
            `• 🎛️ \`/setuppanel\` — panel limits (Free: 5 · Premium: 15 · Ultra: 30 · Super Premium: unlimited)\n` +
            `• 🚫 \`/blacklistrole\` — Blacklist roles from using your scripts\n` +
            `• 🔓 \`/unblacklist role\` — Unblacklist roles\n` +
            `• ⏱️ \`/cooldownhwid\` — Set custom HWID reset cooldown (default is 1 day)\n` +
            `• 🔄 \`/resethwiduser\` — Reset HWID for any user on any of your scripts\n\n` +
            `**Price:**\n` +
            `🇮🇩 Indonesia: **${PREMIUM_INFO.priceIDR}**\n` +
            `🌍 International: **${PREMIUM_INFO.priceUSD}**\n\n` +
            `**How to buy:**\n` +
            `1. Join our Discord server (button below)\n` +
            `2. Open a **ticket** in the ticket channel\n` +
            `3. Pay and receive a **Premium key** from staff\n` +
            `4. Redeem it on the website: ${CONFIG.apiBase}/redeem`
          )
          .setColor(EMBED_COLOR)
          .setFooter({ text: "Kingmor 👑" })
          .setTimestamp();

        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder()
            .setLabel("💎 Join & Buy")
            .setStyle(ButtonStyle.Link)
            .setURL(PREMIUM_INFO.discord),
          new ButtonBuilder()
            .setLabel("🔑 Redeem Key")
            .setStyle(ButtonStyle.Link)
            .setURL(`${CONFIG.apiBase}/redeem`)
        );

        return interaction.editReply({ embeds: [embed], components: [row] }).catch(() => {});
      }

      if (commandName === "clearcache") {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: "❌ Admin only.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        clearCache();
        return interaction.reply({ content: "✅ Cache cleared successfully!", flags: MessageFlags.Ephemeral }).catch(() => {});
      }

      if (commandName === "checkconnection") {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: "❌ Admin only.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const start = Date.now();
          await axios.get(`${CONFIG.apiBase}/health`, { timeout: 8000 });
          const ms = Date.now() - start;

          let secretStatus = "❓ Not checked";
          try {
            await axios.get(`${CONFIG.apiBase}/api/scripts/internal`, {
              headers: internalHeaders, params: { ownerId: interaction.user.id, guildId: String(interaction.guildId) }, timeout: 8000
            });
            secretStatus = "✅ API_SECRET matches";
          } catch (err) {
            secretStatus = err.response?.status === 403
              ? "❌ API_SECRET MISMATCH between bot and web"
              : `❌ Check failed: ${describeAxiosError(err)}`;
          }

          return interaction.editReply({
            content: `🔗 **Connection Check**\n\n• API_BASE: \`${CONFIG.apiBase}\`\n• Health check: ✅ OK (${ms}ms)\n• Secret check: ${secretStatus}`
          }).catch(() => {});
        } catch (err) {
          return interaction.editReply({
            content: `🔗 **Connection Check**\n\n• API_BASE: \`${CONFIG.apiBase}\`\n• Health check: ❌ FAILED — ${describeAxiosError(err)}`
          }).catch(() => {});
        }
      }

      if (commandName === "manager" && interaction.options.getSubcommand() === "bind") {
        if (!interaction.guild || !interaction.guildId) return respondEphemeral(interaction, "❌ Use this command in the script's own server.");
        if (!(await deferEphemeral(interaction))) return;
        try {
          const scriptId = String(interaction.options.getString('script') || '').trim();
          const script = await linkOwnedScript(interaction, scriptId);
          return interaction.editReply({ content: `✅ **${displayScriptName(script.name)}** is linked to this server only. Now run /setuppanel.`, allowedMentions: { parse: [] } }).catch(() => {});
        } catch (error) {
          return interaction.editReply({ content: scriptLinkFailure(error), allowedMentions: { parse: [] } }).catch(() => {});
        }
      }

      if (commandName === "manager" && interaction.options.getSubcommand() === "role") {
        if (!interaction.guild || !interaction.guildId) {
          return respondEphemeral(interaction, "❌ Use this command in the server whose staff you want to add.");
        }
        const admin = isGuildAdmin(interaction.member);
        const targetUser = interaction.options.getUser("owner");
        const action = String(interaction.options.getString("action") || "add");
        const role = interaction.options.getRole("role");
        const ownerId = String(targetUser ? targetUser.id : interaction.user.id);
        if (targetUser && !admin) {
          return respondEphemeral(interaction, "❌ Only administrators can change staff roles for another owner.");
        }
        if (targetUser && targetUser.bot) {
          return respondEphemeral(interaction, "❌ A bot account cannot own scripts.");
        }
        if (action !== "list" && !role) {
          return respondEphemeral(interaction, "❌ Choose a role, or use `action:list` to see the current staff roles.");
        }
        let checked = { ok: true, role };
        if (role) {
          checked = validateRoleOption(interaction, role, { allowManaged: true });
          if (!checked.ok) return respondEphemeral(interaction, checked.error);
        }
        if (!(await deferEphemeral(interaction))) return;
        if (!admin && action === "add" && !(await checkPremium(ownerId))) {
          return respondEphemeral(interaction, "❌ Giving a role access to your scripts needs Premium. Ask a server administrator to run it otherwise.");
        }
        let data;
        try {
          data = await staffRoleRequest(interaction, { action, ownerId, roleId: checked.role?.id });
        } catch (err) {
          const status = err.response?.status;
          const message = err.response?.data?.error;
          return interaction.editReply({ content: status && message ? `❌ ${message}` :
            "❌ The website could not save the staff role. Check the server and try again." }).catch(() => {});
        }
        const roles = Array.isArray(data.roles) ? data.roles : [];
        const list = roles.length ? roles.map(id => roleLabel(interaction.guild, id)).join(", ") : "_none_";
        if (action === "list") {
          return interaction.editReply({ content: roles.length
            ? `👥 Roles with access to ${ownerId === String(interaction.user.id) ? "your" : `<@${ownerId}>'s`} scripts in this server: ${list}`
            : `📭 ${ownerId === String(interaction.user.id) ? "You have" : `<@${ownerId}> has`} not delegated any role yet.` }).catch(() => {});
        }
        const verb = action === "remove" ? "removed from" : "added to";
        return interaction.editReply({ content: `✅ ${roleLabel(interaction.guild, checked.role.id)} ${verb} the staff of ` +
          `${ownerId === String(interaction.user.id) ? "your" : `<@${ownerId}>'s`} scripts.\n` +
          (action === 'remove' ? 'That role no longer grants management access. Remaining roles apply to ' :
            'Members with that role can use /genkey, /whitelist, /revoke, /resethwid, /compensate and panel commands for ') +
          `only that owner's scripts linked to this server. Never scripts from another owner or server.\nCurrent roles: ${list}` }).catch(() => {});
      }

      if (commandName === "setbuyerrole") {
        if (!interaction.member.permissions.has(PermissionFlagsBits.Administrator)) {
          return interaction.reply({ content: "❌ Admin only.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const rawRole = interaction.options.getRole("role");
          const checked = validateRoleOption(interaction, rawRole);
          if (!checked.ok) {
            return interaction.editReply({ content: checked.error }).catch(() => {});
          }
          const role = checked.role;

          const myScripts = await getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true });
          if (myScripts.length === 0) return interaction.editReply({ content: "❌ You don't have any scripts yet." }).catch(() => {});

          if (myScripts.length === 1) {
            await panelConfigRequest(interaction, myScripts[0].id, { action: 'buyer-role', roleId: String(role.id) });
            return interaction.editReply({
              content: `✅ Buyer role **${role.name}** (<@&${role.id}>) has been set for **${myScripts[0].name}**!`
            }).catch(() => interaction.editReply({
              content: `✅ Buyer role **${role.name}** has been set for **${myScripts[0].name}**!`
            }).catch(() => {}));
          }

          buyerRoleTempData.set(interaction.user.id, { roleId: String(role.id), roleName: role.name, guildId: String(interaction.guildId), allowed: myScripts.map(s => String(s.id)) });
          const select = new StringSelectMenuBuilder()
            .setCustomId("setbuyerrole_select").setPlaceholder("Select a script...").addOptions(scriptSelectOptions(myScripts));

          return interaction.editReply({
            content: `Select a script to assign buyer role **${role.name}**:`,
            components: [new ActionRowBuilder().addComponents(select)]
          }).catch(() => {});
        } catch (err) {
          console.error("setbuyerrole error:", err);
          return interaction.editReply({ content: "❌ Failed to set buyer role. Make sure you picked a real server role." }).catch(() => {});
        }
      }

      if (commandName === "deletepanel") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, PANEL_NO_PERMISSION);
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const selection = await guildScriptForCommand(interaction, 'owner-panel');
          if (selection.pending) return;
          if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
          const scriptId = String(selection.script.id);
          const currentPanel = guildPanelForScript(interaction.guildId, scriptId);
          const panelOwner = currentPanel && currentPanel.ownerId ? String(currentPanel.ownerId) : "";
          const delegatedOwners = staffOwners(interaction.member, interaction.guildId);
          if (!currentPanel || (panelOwner && panelOwner !== String(interaction.user.id) && !delegatedOwners.has(panelOwner))) {
            return interaction.editReply({ content: "❌ That panel is not yours in this server, or the panel cache needs to refresh." }).catch(() => {});
          }
          const ok = await removePanel(interaction, scriptId);
          const lim = await checkPanelLimit(panelOwner || interaction.user.id);
          return interaction.editReply({ content: ok
            ? `✅ Panel slot removed for **${selection.script.name}**.\nPanel usage: **${lim.count}/${lim.max}**`
            : "❌ No panel found for that script in this server." }).catch(() => {});
        } catch (e) {
          console.error("deletepanel:", e);
          return interaction.editReply({ content: "❌ Failed to delete panel." }).catch(() => {});
        }
      }

      if (commandName === "panelcheck") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, PANEL_NO_PERMISSION);
        }
        if (!(await deferEphemeral(interaction))) return;
        const lines = [];
        const good = (label, extra = "") => lines.push(`✅ **${label}**${extra ? ` — ${extra}` : ""}`);
        const bad = (label, extra = "") => lines.push(`❌ **${label}**${extra ? ` — ${extra}` : ""}`);

        const ownerId = String(interaction.user.id);
        try {
          const { data } = await axios.get(`${CONFIG.apiBase}/api/panels/count`, {
            headers: internalHeaders, params: { ownerId, guildId: interaction.guildId }, timeout: 8000,
          });
          const plan = data.plan || (data.ultra ? "ultra" : data.premium ? "premium" : "free");
          good("Website + API secret", `plan **${plan}**, panels **${data.count}/${data.max === "unlimited" ? "∞" : data.max}**`);
          if (data.canCreate === false) bad("Panel limit", `${data.count}/${data.max} used — run \`/deletepanel\` or upgrade`);
        } catch (err) {
          bad("Website + API secret", describeAxiosError(err));
        }

        if (storeHydrated) good("Bot data loaded");
        else bad("Bot data loaded", "the bot could not load its store — check **API_BASE**/**API_SECRET** and restart");

        const problems = await panelChannelProblems(interaction.channel);
        if (problems.length) bad("Channel permissions", problems.join(", "));
        else good("Channel permissions", `<#${interaction.channelId}>`);

        try {
          const page = await fetchScriptChoices(interaction, { scope: "manager", timeout: 8000 });
          const mine = page.scripts.filter(s => String(s.ownerId) === String(interaction.user.id));
          if (page.total > 0) good("Scripts visible to you", `**${page.total}** linked to this server`);
          else bad("Scripts visible to you", "none available — upload using the same Discord account, then select it in `/setuppanel`; no bind command is needed");
          if (page.total > 0 && !mine.length) {
            bad("Scripts you own", "panels must be created by the script's owner (or its whitelisted/delegated role)");
          }
          if (mine.length) good("Scripts you own", mine.map(s => s.name).slice(0, 5).join(", "));
        } catch (err) {
          bad("Script list", describeAxiosError(err));
        }

        return interaction.editReply({
          content: `**Panel diagnostics**\n${lines.join("\n")}\n\nFix any ❌ above, then run \`/setuppanel\` again.`
        }).catch(() => {});
      }

      if (commandName === "setuppanel") {
        if (!await canUseScriptTools(interaction)) return respondEphemeral(interaction, PANEL_NO_PERMISSION);
        if (!(await deferEphemeral(interaction))) return;
        try {
          const text = validatePanelText(interaction.options.getString("title"), interaction.options.getString("description"));
          if (!text.ok) return respondEphemeral(interaction, text.error);
          if (!storeHydrated) return respondEphemeral(interaction, panelFailureMessage(new Error("Store not hydrated")));
          const channelProblems = await panelChannelProblems(interaction.channel);
          if (channelProblems.length) return respondEphemeral(interaction,
            `❌ The bot cannot post panels in <#${interaction.channelId}>: missing **${channelProblems.join("**, **")}**.\nFix the channel permissions for the bot's role, then run \`/setuppanel\` again.`);

          const explicit = String(interaction.options.getString('script') || '').trim();
          const page = await fetchScriptChoices(interaction, { scriptId: explicit });
          if (!explicit || !page.scripts.length) {
            // Always offer the scoped picker, even at zero/one results. A new
            // unlinked upload must not silently disappear behind old scripts,
            // or cause the sole older script to be posted automatically.
            const available = explicit ? await fetchScriptChoices(interaction) : page;
            await showScriptPicker(interaction, 'manager', available, { notice: explicit
              ? '❌ That script is not available in this server. Choose a linked script, or explicitly link a new upload you own below.' : '' });
            return;
          }
          const selected = page.scripts[0], ownerId = String(selected.ownerId);
          const quota = await checkPanelLimit(ownerId, interaction.guildId, selected.id);
          if (!quota.canCreate) return respondEphemeral(interaction,
            `❌ Panel limit reached (${quota.count}/${quota.max}). Existing panels can still be replaced.`);
          await sendPanelEmbed(interaction.channel, text.title, text.description, selected.id, selected.name, ownerId, interaction.guildId, interaction);
          const used = (quota.replacing || quota.alreadyCounted) ? quota.count : (quota.max === 'unlimited' ? quota.count + 1 : Math.min(quota.count + 1, quota.max));
          return interaction.editReply({ content: `✅ Panel ${quota.replacing ? "updated" : "created"} with script: **${selected.name}**!\nPanel usage: **${used}/${quota.max}**`,
            components: [], allowedMentions: { parse: [] } }).catch(() => {});
        } catch (err) {
          console.error('setuppanel failed:', Number(err?.response?.status) || 'unavailable');
          return interaction.editReply({ content: panelFailureMessage(err), components: [] }).catch(() => {});
        }
      }

      if (commandName === "deletescript") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const myScripts = await getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true });
          if (myScripts.length === 0) return interaction.editReply({ content: "❌ You don't have any scripts yet." }).catch(() => {});

          const select = new StringSelectMenuBuilder()
            .setCustomId("deletescript_select").setPlaceholder("Select a script to delete...").addOptions(scriptSelectOptions(myScripts));

          return interaction.editReply({
            content: "Select the script to delete permanently:",
            components: [new ActionRowBuilder().addComponents(select)]
          }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to load scripts." }).catch(() => {});
        }
      }

      if (commandName === "freemode") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }

        if (!(await deferEphemeral(interaction))) return;
        try {
          const options = [
            new StringSelectMenuOptionBuilder()
              .setLabel("Enable Free Mode").setDescription("Allow all users to use the script without a key")
              .setValue("enable").setEmoji("✅"),
            new StringSelectMenuOptionBuilder()
              .setLabel("Disable Free Mode").setDescription("Require a key to use the script")
              .setValue("disable").setEmoji("❌"),
          ];
          const select = new StringSelectMenuBuilder()
            .setCustomId("freemode_mode_select").setPlaceholder("Select mode...").addOptions(options);

          return interaction.editReply({
            content: "Select whether to enable or disable free mode:",
            components: [new ActionRowBuilder().addComponents(select)]
          }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to open free mode menu." }).catch(() => {});
        }
      }

      if (commandName === "setwebhook") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          return interaction.reply({ content: "❌ No permission in this server.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const url = discordWebhookUrl(interaction.options.getString("url"));
          if (!url) {
            return interaction.editReply({ content: "❌ Invalid URL. Use an official Discord HTTPS webhook URL without query parameters or fragments." }).catch(() => {});
          }

          const myScripts = await getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true });
          if (myScripts.length === 0) return interaction.editReply({ content: "❌ You don't have any scripts yet." }).catch(() => {});

          if (myScripts.length === 1) {
            await saveExecutionWebhook(myScripts[0].id, interaction.user.id, url, interaction.guildId);
            return interaction.editReply(executionWebhookReply(myScripts[0].name)).catch(() => {});
          }

          const offered = myScripts.slice(0, 25);
          webhookTempData.set(interaction.user.id, { url, guildId: String(interaction.guildId), allowed: offered.map(s => String(s.id)) });
          const select = new StringSelectMenuBuilder()
            .setCustomId("setwebhook_select").setPlaceholder("Select a script...").addOptions(scriptSelectOptions(offered));

          return interaction.editReply({
            content: "Select a script for private run logs:",
            components: [new ActionRowBuilder().addComponents(select)]
          }).catch(() => {});
        } catch (err) {
          console.error(`❌ setwebhook failed: ${Number(err?.response?.status) || 'request failed'}`);
          return interaction.editReply({ content: "❌ Failed to set webhook." }).catch(() => {});
        }
      }

      if (commandName === "cooldownhwid") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        const premium = await checkPremium(interaction.user.id);
        if (!premium) {
          return interaction.editReply(premiumRequiredReply("cooldownhwid")).catch(() => {});
        }

        if (!(await deferEphemeral(interaction))) return;
        try {
          const action = interaction.options.getString("action");
          const durationOpt = interaction.options.getString("duration");

          const myScripts = await getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true });
          if (myScripts.length === 0) {
            return interaction.editReply({ content: "❌ You don't have any scripts yet." }).catch(() => {});
          }

          if (action === "disable") {
            if (myScripts.length === 1) {
              await axios.post(`${CONFIG.apiBase}/api/cooldown/clear`,
                { scriptId: myScripts[0].id, userId: interaction.user.id, guildId: String(interaction.guildId) },
                { headers: internalHeaders, timeout: 8000 }
              );
              return interaction.editReply({
                content: `✅ HWID reset cooldown for **${myScripts[0].name}** disabled. Default cooldown applies.`
              }).catch(() => {});
            }
            cooldownTempData.set(interaction.user.id, { action: "disable", guildId: String(interaction.guildId), allowed: myScripts.map(s => String(s.id)) });
            const select = new StringSelectMenuBuilder()
              .setCustomId("cooldownhwid_select").setPlaceholder("Select a script...").addOptions(scriptSelectOptions(myScripts));
            return interaction.editReply({
              content: "Select a script to **disable** HWID reset cooldown:",
              components: [new ActionRowBuilder().addComponents(select)]
            }).catch(() => {});
          }

          if (action === "enable") {
            if (myScripts.length === 1) {
              await axios.post(`${CONFIG.apiBase}/api/cooldown/set`,
                { scriptId: myScripts[0].id, userId: interaction.user.id, guildId: String(interaction.guildId), cooldownMs: 24 * 60 * 60 * 1000 },
                { headers: internalHeaders, timeout: 8000 }
              );
              return interaction.editReply({
                content: `✅ HWID reset cooldown for **${myScripts[0].name}** enabled (default: 24 hours).`
              }).catch(() => {});
            }
            cooldownTempData.set(interaction.user.id, { action: "enable", guildId: String(interaction.guildId), allowed: myScripts.map(s => String(s.id)) });
            const select = new StringSelectMenuBuilder()
              .setCustomId("cooldownhwid_select").setPlaceholder("Select a script...").addOptions(scriptSelectOptions(myScripts));
            return interaction.editReply({
              content: `Select a script to **enable** HWID reset cooldown (default 24h):`,
              components: [new ActionRowBuilder().addComponents(select)]
            }).catch(() => {});
          }

          // action === "set"
          if (!durationOpt) {
            return interaction.editReply({
              content: "❌ Duration is required when action is 'set'. Use format like `30m`, `1h`, `6h`, `1d`, `3d`, `1w`. Minimum 1 minute."
            }).catch(() => {});
          }
          const ms = parseDuration(durationOpt.trim().toLowerCase());
          if (!ms || ms < 60 * 1000) {
            return interaction.editReply({
              content: "❌ Invalid duration. Use format like `30m`, `1h`, `6h`, `1d`, `3d`, `1w`. Minimum 1 minute."
            }).catch(() => {});
          }

          if (myScripts.length === 1) {
            await axios.post(`${CONFIG.apiBase}/api/cooldown/set`,
              { scriptId: myScripts[0].id, userId: interaction.user.id, guildId: String(interaction.guildId), cooldownMs: ms },
              { headers: internalHeaders, timeout: 8000 }
            );
            return interaction.editReply({
              content: `✅ HWID reset cooldown for **${myScripts[0].name}** set to **${formatDuration(ms)}**.`
            }).catch(() => {});
          }

          cooldownTempData.set(interaction.user.id, { ms, guildId: String(interaction.guildId), allowed: myScripts.map(s => String(s.id)) });

          const select = new StringSelectMenuBuilder()
            .setCustomId("cooldownhwid_select").setPlaceholder("Select a script...").addOptions(scriptSelectOptions(myScripts));

          return interaction.editReply({
            content: `Select a script to set cooldown **${formatDuration(ms)}**:`,
            components: [new ActionRowBuilder().addComponents(select)]
          }).catch(() => {});
        } catch (err) {
          console.error(`❌ cooldownhwid failed: ${describeAxiosError(err)}`);
          return interaction.editReply({ content: "❌ Failed to set cooldown." }).catch(() => {});
        }
      }

      if (commandName === "resethwiduser") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const targetUser = interaction.options.getUser("user");
          const myScripts = await manageableScripts(interaction);
          if (myScripts.length === 0) {
            return interaction.editReply({ content: "❌ You don't have any scripts yet." }).catch(() => {});
          }
          // The plan that counts is the script owner's, so delegated staff can
          // reset HWIDs on a paid owner's scripts.
          let premium = await checkPremium(interaction.user.id);
          if (!premium) {
            for (const ownerId of staffOwners(interaction.member, interaction.guildId)) {
              if (await checkPremium(ownerId)) { premium = true; break; }
            }
          }
          if (!premium) return interaction.editReply(premiumRequiredReply("resethwiduser")).catch(() => {});

          const keys = await readCommittedBotKeys();
          const myScriptIds = myScripts.map(s => s.id);
          const targetKeys = keys.filter(k =>
            String(k.userId) === String(targetUser.id) &&
            myScriptIds.includes(k.scriptId) &&
            (k.hwid || (Array.isArray(k.hwids) && k.hwids.length > 0))
          );

          if (targetKeys.length === 0) {
            return interaction.editReply({
              content: `❌ <@${targetUser.id}> doesn't have any HWID-bound keys for your scripts.`
            }).catch(() => {});
          }

          if (targetKeys.length === 1) {
            const tk = targetKeys[0];
            const scriptName = myScripts.find(s => s.id === tk.scriptId)?.name || tk.scriptId;
            const result = await guildAccessRequest(interaction, tk.scriptId, { action: 'reset', userId: String(targetUser.id) });
            return interaction.editReply({ content: result.resetCount
              ? `✅ HWID reset for <@${targetUser.id}> on script **${scriptName}**.`
              : `ℹ️ No HWID is currently bound on **${scriptName}**.` }).catch(() => {});
          }

          resetHwidUserTempData.set(interaction.user.id, { targetUserId: targetUser.id, guildId: String(interaction.guildId), allowed: targetKeys.map(k => String(k.scriptId)) });

          const options = targetKeys.slice(0, 25).map(k => {
            const scriptName = myScripts.find(s => s.id === k.scriptId)?.name || k.scriptId;
            return new StringSelectMenuOptionBuilder()
              .setLabel(scriptName.length > 50 ? scriptName.slice(0, 47) + "..." : scriptName)
              .setValue(k.scriptId);
          });
          const select = new StringSelectMenuBuilder()
            .setCustomId("resethwiduser_select").setPlaceholder("Select a script...").addOptions(options);

          return interaction.editReply({
            content: `Select which script's HWID to reset for <@${targetUser.id}>:`,
            components: [new ActionRowBuilder().addComponents(select)]
          }).catch(() => {});
        } catch (err) {
          console.error(`❌ resethwiduser failed: ${describeAxiosError(err)}`);
          return interaction.editReply({ content: "❌ Failed to reset HWID." }).catch(() => {});
        }
      }

      if (commandName === "blacklist" || commandName === "blacklistrole") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const isRole = commandName === "blacklistrole";
          const target = isRole ? interaction.options.getRole("role") : interaction.options.getUser("user");
          if (!target?.id) return interaction.editReply({ content: "❌ Invalid target." }).catch(() => {});
          if (isRole) {
            const checked = validateRoleOption(interaction, target, { allowManaged: true });
            if (!checked.ok) return interaction.editReply({ content: checked.error }).catch(() => {});
          }
          const selection = await guildScriptForCommand(interaction);
          if (selection.pending) return;
          if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
          // Premium is a property of the script owner's plan, so delegated staff
          // can use role features on a paid owner's scripts.
          if (isRole && !(await checkPremium(String(selection.script.ownerId || interaction.user.id)))) {
            return interaction.editReply({ content: "❌ Blacklisting roles requires Premium on the script owner's plan." }).catch(() => {});
          }
          const scriptId = String(selection.script.id), reason = String(interaction.options.getString("reason") || "No reason provided").slice(0, 256);
          const targetField = isRole ? { roleId: String(target.id) } : { userId: String(target.id) };
          const result = await guildAccessRequest(interaction, scriptId, { action: "blacklist", ...targetField, reason });
          if (!result.already) storeCache.blacklist = [...readBlacklist(), {
            type: isRole ? "role" : "user", ...targetField, scriptId, reason,
            blacklistedBy: String(interaction.user.id), blacklistedAt: new Date().toISOString()
          }];
          if (!isRole && result.revoked) storeCache.keys = (Array.isArray(storeCache.keys) ? storeCache.keys : []).filter(k =>
            !(String(k.scriptId) === scriptId && String(k.userId) === String(target.id)));
          return interaction.editReply({ content: isRole
            ? `✅ Role is ${result.already ? "already " : ""}blocked for Discord redeem and panel checks on **${selection.script.name}**. Existing issued keys can still work with a previously saved loader; revoke users' keys to disable them.`
            : `✅ User is ${result.already ? "already " : ""}blacklisted for **${selection.script.name}**; ${result.revoked} key(s) revoked.`
          }).catch(() => {});
        } catch (err) {
          console.error("blacklist failed:", describeAxiosError(err));
          return interaction.editReply({ content: "❌ Could not confirm the blacklist update. Retry to check its status." }).catch(() => {});
        }
      }

      if (commandName === "unblacklist") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const user = interaction.options.getUser("user"), role = interaction.options.getRole("role");
          if (!!user === !!role) return interaction.editReply({ content: "❌ Choose exactly one user OR role." }).catch(() => {});
          if (role) {
            const checked = validateRoleOption(interaction, role, { allowManaged: true });
            if (!checked.ok) return interaction.editReply({ content: checked.error }).catch(() => {});
          }
          const selection = await guildScriptForCommand(interaction);
          if (selection.pending) return;
          if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
          if (role && !(await checkPremium(String(selection.script.ownerId || interaction.user.id)))) return interaction.editReply({
            content: "❌ Unblacklisting roles requires Premium on the script owner's plan; user entries remain available on Free."
          }).catch(() => {});
          const scriptId = String(selection.script.id);
          const request = user ? { userId: String(user.id) } : { roleId: String(role.id) };
          const result = await guildAccessRequest(interaction, scriptId, { action: "unblacklist", ...request });
          storeCache.blacklist = readBlacklist().filter(b => !(String(b.scriptId || "") === scriptId &&
            (user ? b.type !== "role" && String(b.userId) === String(user.id) : b.type === "role" && String(b.roleId) === String(role.id))));
          return interaction.editReply({ content: result.removed
            ? `✅ Removed ${result.removed} blacklist entry/entries for **${selection.script.name}**.`
            : "ℹ️ No matching script-specific blacklist entry. Legacy global entries are not removed by this command."
          }).catch(() => {});
        } catch (err) {
          console.error("unblacklist failed:", describeAxiosError(err));
          return interaction.editReply({ content: "❌ Could not confirm the blacklist update. Please retry." }).catch(() => {});
        }
      }

      if (commandName === "genkey") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const days = interaction.options.getInteger("days");
          const amount = interaction.options.getInteger("amount") ?? 1;
          if (!Number.isInteger(days) || days < 0 || days > 36500 || !Number.isInteger(amount) || amount < 1 || amount > 50) {
            return interaction.editReply({ content: "❌ Use 0–36500 days and generate 1–50 keys." }).catch(() => {});
          }
          const selection = await guildScriptForCommand(interaction, 'owner');
          if (selection.pending) return;
          if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
          const scriptId = selection.script.id;
          const result = await guildAccessRequest(interaction, scriptId, { action: 'generate', amount, durationMs: days === 0 ? null : days * 86400000 });
          const generated = result.generated;
          if (!Array.isArray(generated) || generated.length !== amount || new Set(generated).size !== amount ||
              generated.some(key => typeof key !== 'string' || !/^[a-f0-9]{40}$/.test(key))) throw Error('Invalid key generation response');
          const text = generated.map(k => `\`${k}\``).join("\n");
          const summary = `✅ **${amount} key(s)** generated for **${selection.script.name}**!`;
          return interaction.editReply(text.length + summary.length < 1900
            ? { content: `${summary}\n\n${text}` }
            : { content: `${summary}\nKeys are attached privately.`, files: [{ attachment: Buffer.from(generated.join("\n")), name: 'keys.txt' }] }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Key generation was not confirmed. Some keys may have been created; check the dashboard before retrying." }).catch(() => {});
        }
      }

      if (commandName === "setlogs") {
        if (!interaction.guild || !isGuildAdmin(interaction.member)) {
          return interaction.reply({ content: "❌ Administrator permission is required for server-wide activity logging.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        try { await interaction.deferReply({ flags: MessageFlags.Ephemeral }); } catch { return; }
        const webhook = String(interaction.options.getString("webhook") || "").trim();
        const disable = interaction.options.getBoolean("disable") === true;
        if ((disable && webhook) || (!disable && !validLogsWebhook(webhook))) {
          return interaction.editReply({ content: "❌ Provide a valid Discord webhook URL, or set `disable` to true." }).catch(() => {});
        }
        const previous = readConfig(), cfg = JSON.parse(JSON.stringify(previous));
        if (!cfg[interaction.guildId]) cfg[interaction.guildId] = {};
        if (disable) delete cfg[interaction.guildId].logsWebhookUrl;
        else cfg[interaction.guildId].logsWebhookUrl = webhook;
        try { await writeConfig(cfg); }
        catch {
          if (storeCache.botconfig === cfg) storeCache.botconfig = previous;
          return interaction.editReply({ content: "❌ Could not save activity logging." }).catch(() => {});
        }
        return interaction.editReply({ content: disable ? "✅ Activity logging disabled." :
          "✅ Activity attempt logging enabled. Keys, HWIDs and command options are not logged." }).catch(() => {});
      }

      if (commandName === "compensate") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        const days = interaction.options.getInteger("days");
        if (interaction.options.getBoolean("confirm") !== true || !Number.isInteger(days) || days < 1 || days > 36500) {
          return interaction.editReply({ content: "❌ Provide 1–36500 days and set `confirm` to true." }).catch(() => {});
        }
        const selection = await guildScriptForCommand(interaction, 'manager');
        if (selection.pending) return;
        if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
        if (!interaction.id) return interaction.editReply({ content: "❌ Interaction ID unavailable; no changes were made." }).catch(() => {});
        let result;
        try {
          const body = { action: "compensate", durationMs: days * 86400000, operationId: String(interaction.id) };
          try { result = await guildAccessRequest(interaction, String(selection.script.id), body); }
          catch (first) {
            if (first.response) throw first;
            result = await guildAccessRequest(interaction, String(selection.script.id), body);
          }
          if (!Number.isInteger(result.extended) || !Number.isInteger(result.lifetime)) throw new Error("Incomplete confirmation");
        } catch (err) {
          if (err.response?.status === 403 && /Premium/i.test(err.response.data?.error || "")) {
            return interaction.editReply({ content: "❌ The server is running an older version. Update the website server before using compensation on Free." }).catch(() => {});
          }
          return interaction.editReply({ content: "❌ Compensation was not confirmed and may have committed. Check key expiries before running it again." }).catch(() => {});
        }
        return interaction.editReply({ content: `✅ Added **${days} day(s)** to **${result.extended}** timed key(s). ${result.lifetime} lifetime key(s) unchanged.` }).catch(() => {});
      }

      if (commandName === "revoke" || commandName === "unwhitelist") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const key = commandName === "revoke" ? String(interaction.options.getString("key") || "").trim().toLowerCase() : "";
          const targetUser = interaction.options.getUser("user");
          if (!!key === !!targetUser) return interaction.editReply({ content: "❌ Choose exactly one key OR user." }).catch(() => {});
          const selection = await guildScriptForCommand(interaction);
          if (selection.pending) return;
          if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
          const scriptId = String(selection.script.id);
          const result = await guildAccessRequest(interaction, scriptId, {
            action: "revoke", ...(key ? { key } : { userId: String(targetUser.id) })
          });
          if (!Number.isSafeInteger(result.removed) || result.removed < 0) throw new Error("Incomplete revoke confirmation");
          storeCache.keys = (Array.isArray(storeCache.keys) ? storeCache.keys : []).filter(k => !(String(k.scriptId) === scriptId &&
            (key ? String(k.key || "").trim().toLowerCase() === key : String(k.userId) === String(targetUser.id))));
          let details = result.removed
            ? `✅ Revoked ${result.removed} key(s) for **${selection.script.name}**.`
            : `ℹ️ No key was found for this ${key ? "key" : "user"} on **${selection.script.name}**.`;
          if (commandName === "unwhitelist" && result.buyerRoleId && result.removed > 0) {
            if (result.sharedRoleAccess !== false) {
              details += " Buyer role was kept because it may be shared with another active script.";
            } else if (!/^\d{5,22}$/.test(result.buyerRoleId)) {
              details += " ⚠️ Buyer role could not be verified; remove it manually if needed.";
            } else {
              try {
                // A fresh check also avoids stripping the role after a re-grant.
                const keys = await readCommittedBotKeys(scriptId);
                if (keys.some(k => String(k.userId) === String(targetUser.id) && activeBotKey(k))) {
                  details += " ⚠️ The user has access again; buyer role was kept.";
                } else {
                  await interaction.client.rest.delete(Routes.guildMemberRole(interaction.guildId, String(targetUser.id), result.buyerRoleId));
                  details += " Buyer role removed.";
                }
              } catch (err) {
                console.warn("Buyer role removal failed:", describeAxiosError(err));
                details += " ⚠️ Could not remove the buyer role; check the bot's role permissions or remove it manually.";
              }
            }
          } else if (commandName === "unwhitelist" && result.freeMode === undefined) {
            details += " ⚠️ Update the website server to check buyer role and Free Mode status.";
          }
          if (result.freeMode === true) details += " ⚠️ Free Mode is active for this script, so it remains accessible without a key.";
          return interaction.editReply({ content: details }).catch(() => {});
        } catch (err) {
          console.error("revoke failed:", describeAxiosError(err));
          return interaction.editReply({ content: "❌ Could not confirm the revoke. Retry to check its status." }).catch(() => {});
        }
      }

      if (commandName === "resethwid") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const targetUser = interaction.options.getUser("user");
          const selection = await guildScriptForCommand(interaction);
          if (selection.pending) return;
          if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
          const result = await guildAccessRequest(interaction, String(selection.script.id), { action: "reset", userId: String(targetUser.id) });
          return interaction.editReply({ content: result.resetCount
            ? `✅ Reset ${result.resetCount} HWID binding(s) for <@${targetUser.id}> on **${selection.script.name}**.`
            : `ℹ️ No HWID is bound for this user on **${selection.script.name}**.` }).catch(() => {});
        } catch (err) {
          console.error("HWID reset failed:", describeAxiosError(err));
          return interaction.editReply({ content: "❌ Could not confirm the HWID reset. Please retry." }).catch(() => {});
        }
      }

      if (commandName === "listkeys") {
        if (!await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const [response, myScripts] = await Promise.all([
            axios.get(`${CONFIG.apiBase}/api/internal/owner-key-summary`, {
              headers: internalHeaders, params: { ownerId: String(interaction.user.id), guildId: String(interaction.guildId) }, timeout: 10000,
            }),
            getScriptsByOwner(interaction.user.id, { guildId: interaction.guildId, requireFresh: true }),
          ]);
          const data = response.data;
          if (!Array.isArray(data?.keys) || data.keys.length > 25 || !Number.isSafeInteger(data.total) ||
              !Number.isSafeInteger(data.used) || !Number.isSafeInteger(data.unused) ||
              data.total < data.keys.length || data.used < 0 || data.unused < 0 || data.used + data.unused !== data.total ||
              data.keys.some(k => String(k?.createdBy || "") !== String(interaction.user.id))) throw new Error("Invalid key summary");
          const scriptMap = {};
          myScripts.forEach(s => { scriptMap[s.id] = s.name; });

          const myKeys = data.keys;
          if (data.total === 0) return interaction.editReply({ content: "📭 You haven't generated any keys yet." }).catch(() => {});

          let list = "🔑 **YOUR GENERATED KEYS**\n\n";
          myKeys.sort((a, b) => (scriptMap[a.scriptId] || "").localeCompare(scriptMap[b.scriptId] || ""))
            .forEach(k => {
              const scriptName = scriptMap[k.scriptId] || "❓ Script deleted";
              list += `**${scriptName}**\n`;
              list += `  • Key: \`${k.key}\`\n`;
              list += `  • Status: ${k.userId ? `✅ Used by <@${k.userId}>` : "⏳ Unused"}\n`;
              list += `  • HWID: ${k.hwid ? "🔒 Bound" : "🔓 Free"}\n`;
              list += `  • Expiry: ${k.expiry ? new Date(k.expiry).toLocaleDateString() : "♾️ Lifetime"}\n\n`;
            });

          if (data.total > myKeys.length) list += `Showing ${myKeys.length} of ${data.total} keys.\n`;
          list += `📊 **Total**: ${data.total} | Used: ${data.used} | Unused: ${data.unused}`;
          if (list.length > 2000) list = list.slice(0, 1990) + "\n... (truncated)";

          return interaction.editReply({ content: list }).catch(() => {});
        } catch {
          return interaction.editReply({ content: "❌ Failed to list keys." }).catch(() => {});
        }
      }

      if (commandName === "userinfo") {
        if (!interaction.guild || !await canUseScriptTools(interaction)) {
          return respondEphemeral(interaction, "❌ No permission.");
        }
        if (!(await deferEphemeral(interaction))) return;
        try {
          const targetUser = interaction.options.getUser("user");
          const selection = await guildScriptForCommand(interaction);
          if (selection.pending) return;
          if (selection.error) return interaction.editReply({ content: selection.error }).catch(() => {});
          const scriptId = String(selection.script.id);
          const keys = (await readCommittedBotKeys(scriptId)).filter(k =>
            String(k.scriptId) === scriptId && String(k.userId) === String(targetUser.id));
          const active = keys.filter(k => !k.expiry || new Date(k.expiry).getTime() > Date.now());
          const bound = keys.some(k => k.hwid || (Array.isArray(k.hwids) && k.hwids.length));
          const embed = new EmbedBuilder().setTitle(`User status: ${targetUser.username}`)
            .setColor(EMBED_COLOR).addFields(
              { name: "User", value: `<@${targetUser.id}>`, inline: true },
              { name: "Script", value: String(selection.script.name).slice(0, 256), inline: true },
              { name: "Keys", value: `${active.length} active / ${keys.length} total`, inline: true },
              { name: "HWID", value: bound ? "Bound" : "Not bound", inline: true },
              { name: "Blacklist", value: isBlacklisted(targetUser.id, scriptId) ? "Listed" : "Not listed in cached user entries", inline: true }
            ).setFooter({ text: "Only this panel's script is shown" }).setTimestamp();
          return interaction.editReply({ embeds: [embed] }).catch(() => {});
        } catch (err) {
          console.error("userinfo failed:", describeAxiosError(err));
          return interaction.editReply({ content: "❌ Failed to get user info." }).catch(() => {});
        }
      }

      if (commandName === "profile") {
        // Already acknowledged before any HTTP. Never reply/defer twice.
        const inputColor = interaction.options.getString("embedcolor");
        const selectedColor = inputColor == null ? undefined : resolveProfileColor(inputColor);
        const inputName = interaction.options.getString("displayname");
        const displayName = inputName == null ? undefined : inputName.trim();
        const avatar = interaction.options.getAttachment("avatar");
        const respond = content => interaction.editReply({content, allowedMentions: {parse: []}}).catch(() => {});
        if (inputColor != null && !selectedColor) return respond("❌ Choose a color by name, such as blue or red. Only colors from the profile palette are supported.");
        if (displayName !== undefined && (!displayName || displayName.length > 32 || /[\u0000-\u001f\u007f]/.test(inputName))) {
          return respond("❌ Display name must be 1–32 characters.");
        }
        // Capture the current guild, never an option-supplied guild/bot/user ID.
        const avatarGuildId = String(interaction.guildId || '');
        let avatarBytes, avatarMime;
        if (avatar) {
          if (!interaction.guild || !/^\d{1,22}$/.test(avatarGuildId) || String(interaction.guild.id) !== avatarGuildId) {
            return respond("❌ Use the avatar option in the server where you want to change this bot's avatar, not in DMs.");
          }
          if (!canManageGuildAppearance(interaction)) return respond("❌ Only this server's owner, administrators or members with Manage Server can change its bot avatar.");
          let url;
          try { url = new URL(avatar.url); } catch {}
          const tooLarge = `❌ Avatar exceeds the ${PROFILE_AVATAR_MAX_LABEL} maximum. Smaller images are allowed.`;
          if (!Number.isSafeInteger(avatar.size) || avatar.size < 1) return respond("❌ Could not read the attachment size. Attach the image again.");
          if (avatar.size > PROFILE_AVATAR_MAX_BYTES) return respond(tooLarge);
          // Slash-command uploads can use ephemeral-attachments, even when the
          // reply itself is not ephemeral. It is a CDN path, not a size error.
          if (!url || url.protocol !== 'https:' || !['cdn.discordapp.com','media.discordapp.net'].includes(url.hostname) ||
              url.username || url.password || url.port || url.hash || !/^\/(?:ephemeral-attachments|attachments)\//.test(url.pathname)) {
            return respond("❌ Unsupported Discord attachment URL. Attach the image directly to this command again.");
          }
          let mime = typeof avatar.contentType === 'string' ? avatar.contentType.split(';', 1)[0].trim().toLowerCase()
            : avatar.contentType == null ? '' : null;
          if (mime === 'image/jpg') mime = 'image/jpeg';
          if (mime === null || (mime && !/^image\/(jpeg|png|gif)$/.test(mime))) {
            return respond("❌ Unsupported image type. Use JPG, PNG or GIF; changing the file extension is not enough.");
          }
          try {
            const response = await axios.get(url.toString(), {responseType: 'arraybuffer', timeout: 8000,
              maxRedirects: 0, maxContentLength: PROFILE_AVATAR_MAX_BYTES, maxBodyLength: PROFILE_AVATAR_MAX_BYTES});
            avatarBytes = Buffer.from(response.data);
            if (avatarBytes.length > PROFILE_AVATAR_MAX_BYTES) return respond(tooLarge);
            const detected = avatarBytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ? 'image/png' :
              avatarBytes[0] === 255 && avatarBytes[1] === 216 && avatarBytes[2] === 255 ? 'image/jpeg' :
              /^GIF8[79]a$/.test(avatarBytes.subarray(0,6).toString()) ? 'image/gif' : null;
            // Discord's attachment content_type is nullable. Missing metadata
            // never skips validation: detect only the same three image signatures.
            if (!detected || (mime && mime !== detected)) return respond("❌ Invalid image attachment. Use an actual JPG, PNG or GIF file.");
            avatarMime = detected;
          } catch (error) {
            if (error?.code === 'ERR_BAD_RESPONSE' && /^maxContentLength size of \d+ exceeded$/.test(String(error.message))) return respond(tooLarge);
            if ([403,404,410].includes(error?.response?.status)) return respond("❌ Could not download the avatar: the attachment expired or is unavailable. Attach the image again.");
            if (error?.response?.status === 429) return respond("❌ Could not download the avatar: Discord is rate-limiting downloads. Wait before retrying; this is not a file-size limit.");
            return respond("❌ Could not download the avatar. Attach it again and retry.");
          }
        }
        try {
          let profile;
          if (selectedColor || displayName !== undefined) {
            const result = await axios.post(`${CONFIG.apiBase}/api/me/profile`,
              {userId: String(interaction.user.id), ...(selectedColor ? {embedColor: selectedColor.hex} : {}),
                ...(displayName !== undefined ? {displayName} : {})},
              {headers: internalHeaders, timeout: 8000});
            profile = result.data?.profile;
            if (result.data?.success !== true || !profile ||
                (selectedColor && resolveProfileColor(profile.embedColor)?.hex !== selectedColor.hex) ||
                (displayName !== undefined && profile.displayName !== displayName)) throw new Error('Unconfirmed profile save');
          } else {
            const result = await axios.get(`${CONFIG.apiBase}/api/me/profile`,
              {params: {userId: String(interaction.user.id)}, headers: internalHeaders, timeout: 8000});
            profile = result.data;
          }
          if (avatarBytes) {
            try {
              if (typeof interaction.client?.rest?.patch !== 'function') throw new Error('Bot unavailable');
              // Modify Current Member is guild-scoped. Use the invoking client's
              // own REST auth, never /users/@me, BOTS[0], or a global fallback.
              // Explicit REST body also works with the minimum discord.js 14.16.3;
              // newer editMe({avatar}) convenience support is not required.
              await interaction.client.rest.patch(Routes.guildMember(avatarGuildId, '@me'), {
                body: {avatar: `data:${avatarMime};base64,${avatarBytes.toString('base64')}`},
                reason: `Server avatar via /profile by ${String(interaction.user.id)}`,
              });
            } catch (error) {
              if (error?.status === 429 || error?.response?.status === 429) {
                return respond("❌ Discord is rate-limiting avatar changes. Wait before retrying; this is not a file-size limit. Any saved display name and embed color were kept.");
              }
              if (error?.code === 50035 || error?.status === 400) {
                return respond(`❌ Discord rejected the image. Try re-exporting it as JPG, PNG or GIF up to ${PROFILE_AVATAR_MAX_LABEL}. Any saved display name and embed color were kept.`);
              }
              return respond("❌ Avatar update failed for this server. Any saved display name and embed color were kept; try the avatar again later. The global avatar was not changed.");
            }
          }
          const profileColor = resolveProfileColor(profile?.embedColor) || DEFAULT_PROFILE_COLOR;
          const embed = new EmbedBuilder().setColor(profileColor.hex)
            .setTitle('Panel profile')
            .setDescription(`${profileColor.name} · Color for new panels`)
            .setFooter(panelSenderFooter(interaction.user))
            .setTimestamp();
          return interaction.editReply({content: avatarBytes ? '✅ Profile updated. Avatar changed only in this server.' :
            selectedColor || displayName !== undefined ? '✅ Profile updated.' : null,
            embeds: [embed], allowedMentions: {parse: []}}).catch(() => {});
        } catch (err) {
          console.error('Profile request failed:', Number(err?.response?.status) || 'unavailable');
          return respond("❌ Profile unavailable. Try again later.");
        }
      }

      if (commandName === "cookie") {
        if (!interaction.guild || !interaction.guildId) {
          return interaction.reply({ content: "❌ Use this command in a server.", flags: MessageFlags.Ephemeral }).catch(() => {});
        }
        if (!interaction.deferred && !interaction.replied) {
          try { await interaction.deferReply({flags:0}); } catch { return; }
        }
        if (await replyIfMaintenance(interaction)) return;

        const scriptId = String(interaction.options.getString("script") || "").trim() || null;
        let scriptName = null;

        if (scriptId) {
          try {
            const scripts = await guildScriptCandidates(interaction, scriptId);
            const scriptInfo = scripts[0];
            if (!scriptInfo) {
              return respondEphemeral(interaction, "❌ That script is not available in this server.");
            }
            scriptName = scriptInfo.name;
          } catch (err) {
            console.error(`❌ cookie script lookup failed: ${err?.message || err}`);
            return respondEphemeral(interaction, "❌ Failed to look up script.");
          }
        }

        const game = {
          channelId: String(interaction.channelId),
          guildId: String(interaction.guildId),
          creatorId: String(interaction.user.id),
          scriptId,
          scriptName,
          countdown: 5,
          intervalId: null,
          firstClickerId: null,
          clickerIds: new Set(),
          buttonVisible: false,
          createdAt: Date.now(),
        };
        cookieGames.set(String(interaction.id), game);

        try {
          const sent = await interaction.editReply({
            embeds: [cookieGameEmbed(game)],
            components: cookieGameComponents(game, String(interaction.id)),
            fetchReply: true,
          });

          // Countdown 5 -> 0, then show cookie button
          let remaining = 5;
          const interval = setInterval(async () => {
            remaining--;
            const g = cookieGames.get(String(interaction.id));
            if (!g || remaining < 0) {
              clearInterval(interval);
              return;
            }
            g.countdown = remaining;
            if (remaining === 0) {
              g.buttonVisible = true;
              clearInterval(interval);
            }
            try {
              await interaction.editReply({
                embeds: [cookieGameEmbed(g)],
                components: cookieGameComponents(g, String(interaction.id)),
              }).catch(() => {});
            } catch {}
          }, 1000);
          game.intervalId = interval;

        } catch (err) {
          console.error(`❌ cookie command failed: ${err?.message || err}`);
          cookieGames.delete(String(interaction.id));
          await interaction.editReply({ content: "❌ Failed to start cookie game.", components: [] }).catch(() => {});
        }
        return;
      }

      // Catch-all for any command without a dedicated handler — never leave Discord hanging
      return interaction.reply({ content: "❌ Unknown command. Please try again or contact support.", flags: MessageFlags.Ephemeral }).catch(() => {});
    }

  } catch (err) {
    console.error("❌ Unhandled interaction error:", err);
    try {
      if (interaction.deferred) await interaction.editReply({ content: "❌ An error occurred. Please try again later." });
      else if (!interaction.replied) await interaction.reply({ content: "❌ An error occurred. Please try again later.", flags: MessageFlags.Ephemeral });
    } catch {}
  }
}

process.on("unhandledRejection", (error) => {
  console.error("❌ Unhandled rejection:", error);
});

// ==================== START ALL BOTS ====================
async function startAllBots() {
  console.log(`🚀 Starting ${BOTS.length} bot(s)...`);
  console.log(`📦 Loading shared data from server (PostgreSQL)...`);
  await initStoreFromServer();
  // Soft refresh cache periodically (does not wipe — only replaces after successful pull)
  setInterval(async () => {
    if (!storeHydrated) {
      await initStoreFromServer();
      return;
    }
    try {
      for (const name of ["botconfig", "blacklist", "premium", "hwid_cooldowns"]) {
        const data = await pullStore(name);
        if (data != null) storeCache[name] = data;
      }
    } catch (e) {
      console.warn("Periodic store refresh failed:", e.message);
    }
  }, 5 * 60 * 1000);

  for (const botConfig of BOTS) {
    const client = new Client(discordClientOptions());
    clients.push(client);
    attachClientHandlers(client, botConfig);

    // Attach the big interactionCreate handler (defined below in original code)
    // We re-bind it after the handler is defined by moving the listener registration here is hard;
    // so we will register it right after the original client.on("interactionCreate"...) is replaced.
    client.login(botConfig.token).then(() => {
      console.log(`✅ [${botConfig.name}] Logged in as ${client.user?.tag || botConfig.name} (${client.user?.id || '?'})`);
    }).catch(err => {
      console.error(`❌ [${botConfig.name}] Login failed:`, err.message);
    });
  }
}

// Note: interactionCreate is still attached later; we will fix that next.
startAllBots();
