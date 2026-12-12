const { EMBED_COLOR } = require('./discord-theme');
// Kingmor — Obf Kingmor
const {
  SlashCommandBuilder,
  EmbedBuilder,
  MessageFlags
} = require("discord.js");
const axios = require("axios");

// Legacy optional module. The production bot uses its own scoped handlers.
// Do not restore the old panel-authorized/full-snapshot whitelist writer.
module.exports = function createExtras(ctx) {
  const {
    CONFIG, OWNER_ID, internalHeaders,
    parseDuration, formatDuration, describeAxiosError,
    hasPermission, getScriptsByOwner, writeKeyChanges, isBotOwner
  } = ctx;

  // ==================== COMMAND DEFINITIONS ====================
  const commands = [
    new SlashCommandBuilder()
      .setName("keypremium")
      .setDescription("[OWNER ONLY] Create Premium / Ultra / Super Premium key(s) for website redeem")
      .addStringOption(o =>
        o.setName("plan")
          .setDescription("Plan for the key")
          .setRequired(false)
          .addChoices(
            { name: "Premium", value: "premium" },
            { name: "Ultra (20 scripts / 30 panels)", value: "ultra" },
            { name: "Super Premium (unlimited)", value: "super_premium" },
          ))
      .addStringOption(o =>
        o.setName("duration")
          .setDescription("Premium duration, e.g. 7d, 30d, 12h, 1y, lifetime")
          .setRequired(true))
      .addIntegerOption(o =>
        o.setName("amount")
          .setDescription("Number of keys (1-20, default 1)")
          .setMinValue(1).setMaxValue(20)
          .setRequired(false))
      .toJSON(),
    new SlashCommandBuilder()
      .setName("keydrop")
      .setDescription("Public 1–10 countdown, then drop a redeem key for a script")
      .addStringOption(o =>
        o.setName("script")
          .setDescription("Script to drop a key for")
          .setAutocomplete(true)
          .setRequired(true))
      .toJSON()
  ];

  // ==================== HELPERS ====================
  // Returns { ms: number|null, label } or null if invalid. ms=null means lifetime.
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

  // ==================== HANDLER ====================
  // Return true when the interaction was handled here.
  async function handle(interaction) {
    try {
      // ---------- /keypremium ----------
      if (interaction.isChatInputCommand() && interaction.commandName === "keypremium") {
        if (interaction.user.id !== OWNER_ID) {
          await interaction.reply({ content: "❌ This command is restricted to the bot owner only.", flags: MessageFlags.Ephemeral }).catch(() => {});
          return true;
        }
        await interaction.deferReply({ flags: MessageFlags.Ephemeral }).catch(() => {});

        const parsed = parsePremiumDuration(interaction.options.getString("duration"));
        if (!parsed) {
          await interaction.editReply({
            content: "❌ Invalid duration. Examples: `7d`, `30d`, `12h`, `1w`, `1y`, `lifetime`.\nA plain number is read as days."
          }).catch(() => {});
          return true;
        }
        const amount = interaction.options.getInteger("amount") || 1;
        const plan = interaction.options.getString("plan") || "premium";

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

        const embed = new EmbedBuilder()
          .setTitle("👑 Premium Key(s) Created")
          .setColor(EMBED_COLOR)
          .setDescription(data.keys.map(k => `\`${k}\``).join("\n"))
          .addFields(
            { name: "Plan", value: plan, inline: true },
            { name: "⏱️ Duration", value: parsed.label, inline: true },
            { name: "🔑 Amount", value: String(data.keys.length), inline: true },
            { name: "🌐 Redeem at", value: `${CONFIG.apiBase}/redeem`, inline: false }
          )
          .setFooter({ text: "Each key can be redeemed once • Kingmor 👑" })
          .setTimestamp();

        await interaction.editReply({ embeds: [embed] }).catch(() => {});
        return true;
      }

      if (interaction.isChatInputCommand() && interaction.commandName === 'keydrop') {
        const payload = {content: 'This launcher is outdated. Restart the full Kingmor bot to use key drops.'};
        if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {});
        else await interaction.reply({...payload, flags: MessageFlags.Ephemeral}).catch(() => {});
        return true;
      }

      // Stale external launchers must fail closed instead of falling back to
      // a panel as management authority or writing an unscoped key snapshot.
      if ((interaction.isChatInputCommand() && interaction.commandName === 'whitelist') ||
          (interaction.isStringSelectMenu() && String(interaction.customId || '').startsWith('whitelist_pick:'))) {
        const payload = { content: '❌ This legacy handler is disabled. Update and restart the bot, then run /whitelist again.', components: [] };
        if (interaction.deferred || interaction.replied) await interaction.editReply(payload).catch(() => {});
        else await interaction.reply({ ...payload, flags: MessageFlags.Ephemeral }).catch(() => {});
        return true;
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
