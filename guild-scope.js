'use strict';
// A Discord script belongs to one guild. Ownership and role delegation never
// widen that association. Shared by the API and bot; no source/keys live here.
const STAFF = require('./staff-roles');
const own = (object, key) => object && Object.prototype.hasOwnProperty.call(object, key);
function panelFor(config, guildId, script) {
  const guild = own(config, String(guildId)) ? config[String(guildId)] : null;
  if (!guild || !script?.id) return null;
  let panel = own(guild.panels, String(script.id)) ? guild.panels[String(script.id)] : null;
  if (!panel?.channelId && String(guild.panelScriptId || '') === String(script.id) && guild.panelChannelId) {
    panel = { channelId: guild.panelChannelId, ownerId: guild.panelOwnerId };
  }
  return panel?.channelId && (!panel.ownerId || String(panel.ownerId) === String(script.ownerId)) ? panel : null;
}
/**
 * Old uploads had no guildId. Keep a single owner-matched legacy panel working;
 * zero or conflicting guilds are unassigned, never globally available. A new
 * association is committed only after the verified owner selects a script.
 */
function guildForScript(script, config) {
  if (!script || !script.ownerId) return null;
  if (script.guildId != null && script.guildId !== '') {
    return typeof script.guildId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(script.guildId) ? script.guildId : null;
  }
  let found = null;
  for (const guildId of Object.keys(config || {})) {
    const panel = panelFor(config, guildId, script);
    // Missing-owner legacy panels cannot establish a script's guild by themselves.
    if (!panel || String(panel.ownerId || '') !== String(script.ownerId)) continue;
    if (found !== null && found !== guildId) return null;
    found = guildId;
  }
  return found;
}
// A conflicting/malformed legacy panel is NOT a new unassigned upload.
// Never silently steal an established association, even for its owner.
function isUnassigned(script, config) {
  if (!script?.ownerId || (script.guildId != null && script.guildId !== '')) return false;
  return !Object.values(config || {}).some(guild => own(guild?.panels, String(script.id)) ||
    String(guild?.panelScriptId || '') === String(script.id));
}
function isInGuild(script, guildId, config) {
  return !!guildId && guildForScript(script, config) === String(guildId);
}
function canManage({ script, guildId, actorId, actorRoles, config, ownerOnly = false }) {
  if (!guildId || !script?.ownerId) return false;
  // An authenticated script owner may use an unassigned upload directly.
  // Delegates still need a committed same-guild association; existing bindings
  // are never moved or widened by a picker.
  if (isUnassigned(script, config) && String(script.ownerId) === String(actorId)) return true;
  if (!isInGuild(script, guildId, config)) return false;
  if (String(script.ownerId) === String(actorId)) return true;
  return !ownerOnly && STAFF.ownersForActor(actorRoles, STAFF.roleMapForGuild(config, guildId)).has(String(script.ownerId));
}
module.exports = { panelFor, guildForScript, isUnassigned, isInGuild, canManage };
