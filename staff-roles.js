'use strict';
// Kingmor — Obf Kingmor
// Owner-scoped staff roles ("Luarmor style" team access).
//
// A script owner can grant one or more Discord roles the right to run Kingmor
// commands on every script that owner has in that server — generate keys,
// whitelist, revoke, reset HWID, compensate, set up panels — without being the
// script owner and without becoming a guild-wide bot admin.
//
// The same pure helpers are used by server.js (which authorizes the internal
// bot endpoints) and bot.js (which decides what to show in Discord), so both
// sides can never disagree about who may do what.

const ID_PATTERN = /^[0-9]{1,22}$/;
const MAX_ROLES_PER_OWNER = 10;
const MAX_OWNERS_PER_GUILD = 200;
const MAX_ACTOR_ROLES = 25;

function isSnowflake(value) {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/** Accepts an array or a comma-separated string and returns unique valid role ids. */
function sanitizeRoleIds(input, limit = MAX_ACTOR_ROLES) {
  const raw = Array.isArray(input) ? input : String(input == null ? '' : input).split(',');
  const out = [];
  for (const value of raw) {
    const id = String(value == null ? '' : value).trim();
    if (!isSnowflake(id) || out.includes(id)) continue;
    out.push(id);
    if (out.length >= limit) break;
  }
  return out;
}

/** Normalized copy of config[guildId].staffRoles: { ownerId: [roleId, ...] }. */
function roleMapForGuild(config, guildId) {
  const guild = config && typeof config === 'object' ? config[String(guildId)] : null;
  const source = guild && guild.staffRoles;
  const map = {};
  if (!source || typeof source !== 'object' || Array.isArray(source)) return map;
  for (const [ownerId, roles] of Object.entries(source)) {
    if (!isSnowflake(ownerId)) continue;
    const list = sanitizeRoleIds(roles, MAX_ROLES_PER_OWNER);
    if (list.length) map[ownerId] = list;
  }
  return map;
}

function rolesForOwner(map, ownerId) {
  const list = map && typeof map === 'object' ? map[String(ownerId)] : null;
  return Array.isArray(list) ? list.slice() : [];
}

/**
 * Adds a role for an owner. Returns { map, changed, error }.
 * The returned map is a new object; the input is never mutated.
 */
function withRole(map, ownerId, roleId) {
  if (!isSnowflake(ownerId)) return { map, changed: false, error: 'Invalid owner id' };
  if (!isSnowflake(roleId)) return { map, changed: false, error: 'Invalid role id' };
  const next = { ...(map || {}) };
  const current = rolesForOwner(next, ownerId);
  if (current.includes(roleId)) return { map: next, changed: false, error: null };
  if (current.length >= MAX_ROLES_PER_OWNER) {
    return { map: next, changed: false, error: `An owner can delegate to at most ${MAX_ROLES_PER_OWNER} roles` };
  }
  if (!current.length && Object.keys(next).length >= MAX_OWNERS_PER_GUILD) {
    return { map: next, changed: false, error: `This server can delegate at most ${MAX_OWNERS_PER_GUILD} owners` };
  }
  next[ownerId] = [...current, roleId];
  return { map: next, changed: true, error: null };
}

/** Removes a role from an owner. Returns { map, changed }. */
function withoutRole(map, ownerId, roleId) {
  const source = map || {};
  const next = {};
  for (const [key, value] of Object.entries(source)) {
    next[key] = Array.isArray(value) ? value.slice() : [];
  }
  const current = rolesForOwner(next, ownerId);
  const filtered = current.filter(id => id !== roleId);
  // Nothing to remove: keep the whole map untouched.
  if (filtered.length === current.length) return { map: { ...source }, changed: false };
  if (filtered.length) next[String(ownerId)] = filtered;
  else delete next[String(ownerId)];
  return { map: next, changed: true };
}

/** Owner ids whose scripts this actor may manage through a delegated role. */
function ownersForActor(actorRoles, staffRoles) {
  const roles = new Set(sanitizeRoleIds(actorRoles));
  const owners = new Set();
  if (!roles.size || !staffRoles || typeof staffRoles !== 'object') return owners;
  for (const [ownerId, list] of Object.entries(staffRoles)) {
    if (!isSnowflake(ownerId) || !Array.isArray(list)) continue;
    if (list.some(roleId => roles.has(String(roleId)))) owners.add(ownerId);
  }
  return owners;
}

/** True when the actor may manage the owner's scripts (owner, or delegated role). */
function coversOwner({ actorId, actorRoles, ownerId, staffRoles }) {
  if (!isSnowflake(ownerId)) return false;
  if (actorId != null && String(actorId) === String(ownerId)) return true;
  return ownersForActor(actorRoles, staffRoles).has(String(ownerId));
}

/** True when the member holds any delegated role in the guild (any owner). */
function hasDelegatedRole(actorRoles, staffRoles) {
  return ownersForActor(actorRoles, staffRoles).size > 0;
}

/** All delegated roles in a guild, for "who can manage here" summaries. */
function allRoles(staffRoles) {
  const out = new Set();
  for (const list of Object.values(staffRoles || {})) {
    if (Array.isArray(list)) for (const roleId of list) if (isSnowflake(String(roleId))) out.add(String(roleId));
  }
  return out;
}

module.exports = {
  ID_PATTERN,
  MAX_ROLES_PER_OWNER,
  MAX_OWNERS_PER_GUILD,
  MAX_ACTOR_ROLES,
  isSnowflake,
  sanitizeRoleIds,
  roleMapForGuild,
  rolesForOwner,
  withRole,
  withoutRole,
  ownersForActor,
  coversOwner,
  hasDelegatedRole,
  allRoles,
};
