'use strict';
// Read-only Discord profile data. Never accept a prebuilt avatar URL or a
// website label as a Discord identity; construct CDN paths from verified IDs.
const SNOWFLAKE = /^\d{1,20}$/;
const AVATAR = /^(?:a_)?[a-f0-9]{32}$/;
function text(value) {
  return typeof value === 'string' && value.trim() && Array.from(value).length <= 32 && !/[\u0000-\u001f\u007f]/.test(value);
}
function user(value, expectedId) {
  if (!value || !SNOWFLAKE.test(value.id) || typeof value.id !== 'string' ||
      (expectedId && value.id !== expectedId) || !text(value.username) ||
      (value.globalName != null && !text(value.globalName)) ||
      (value.avatar !== null && (typeof value.avatar !== 'string' || !AVATAR.test(value.avatar))) ||
      (typeof value.discriminator !== 'string' || !/^(?:0|\d{4})$/.test(value.discriminator))) return null;
  return { id: value.id, username: value.username, globalName: value.globalName ?? null,
    discriminator: value.discriminator, avatar: value.avatar };
}
function member(value) {
  if (!value || (value.nickname != null && !text(value.nickname)) ||
      (value.avatar !== null && (typeof value.avatar !== 'string' || !AVATAR.test(value.avatar)))) return null;
  return { nickname: value.nickname ?? null, avatar: value.avatar };
}
function profile(value, guildMember, guildId) {
  const account = user(value);
  if (!account) return null;
  const local = SNOWFLAKE.test(guildId) ? member(guildMember) : null;
  const hash = local?.avatar || account.avatar;
  let path;
  if (local?.avatar) path = `guilds/${guildId}/users/${account.id}/avatars/${hash}`;
  else if (hash) path = `avatars/${account.id}/${hash}`;
  else {
    const index = account.discriminator === '0' ? Number((BigInt(account.id) >> 22n) % 6n) : Number(account.discriminator) % 5;
    path = `embed/avatars/${index}`;
  }
  return { source: 'discord', name: local?.nickname || account.globalName || account.username,
    username: account.username,
    tag: account.discriminator === '0' ? account.username : `${account.username}#${account.discriminator}`,
    avatar: `https://cdn.discordapp.com/${path}.${hash?.startsWith('a_') ? 'gif' : 'png'}?size=128` };
}
module.exports = { SNOWFLAKE, user, member, profile };
