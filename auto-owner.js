'use strict';
// Guild ownership and global bot staff never imply ownership of user source.
function isGuildOwner(interaction) { return !!interaction?.guild?.ownerId && String(interaction.guild.ownerId) === String(interaction.user?.id); }
function isBotStaff(userId, ids = []) { return ids.map(String).includes(String(userId || '')); }
function canManageWithoutBind({actorId, scriptOwnerId} = {}) {
  const ok = !!actorId && !!scriptOwnerId && String(actorId) === String(scriptOwnerId);
  return {ok, reason: ok ? 'script_owner' : 'not_owner'};
}
module.exports = {isGuildOwner, isBotStaff, canManageWithoutBind};
