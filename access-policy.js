'use strict';

// Access is global to a script; a guild snapshot is never authority to waive
// its key. Old guild-only Free Mode requires explicit owner reconfirmation.
const crypto = require('node:crypto');
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
function policy(config, scriptId) {
  const map = config?.accessPolicy;
  if (map == null || !Object.hasOwn(map, scriptId)) return {freeMode:false,revision:''};
  if (!object(map) || !object(map[scriptId]) || typeof map[scriptId].freeMode !== 'boolean' ||
      !/^[0-9a-f]{32}$/.test(map[scriptId].revision || '')) throw Error('Access policy unavailable');
  return map[scriptId];
}
function isFree(config, scriptId) { return policy(config, scriptId).freeMode === true; }
function revision(config, scriptId) { return policy(config, scriptId).revision; }
function setPolicy(current, {scriptId,guildId,userId,enabled}) {
  if (typeof enabled !== 'boolean') throw TypeError('Boolean access policy required');
  let before;
  try {before=policy(current,scriptId);} catch {before={freeMode:false,revision:''};}
  const entry = {freeMode:enabled,revision:before.revision && before.freeMode === enabled ? before.revision : crypto.randomBytes(16).toString('hex'),
    updatedBy:userId,updatedAt:new Date().toISOString()};
  const next = {...current,accessPolicy:{...(object(current.accessPolicy)?current.accessPolicy:{}),[scriptId]:entry}};
  // Clear every historical guild flag, not only the server invoking /freemode.
  // This also keeps old status readers from claiming access remains free.
  for (const [id,guild] of Object.entries(current)) {
    if (id === 'accessPolicy' || !object(guild) || !object(guild.freeMode) || !Object.hasOwn(guild.freeMode,scriptId)) continue;
    const freeMode = {...guild.freeMode}; delete freeMode[scriptId];
    next[id] = {...guild,freeMode};
  }
  const guild = object(next[guildId]) ? next[guildId] : {};
  const freeMode = object(guild.freeMode) ? {...guild.freeMode} : {};
  if (enabled) freeMode[scriptId] = true; else delete freeMode[scriptId];
  next[guildId] = {...guild,freeMode};
  return {config:next,entry};
}
function preserve(current, snapshot) {
  // General panel/log/staff snapshot writers may change other settings, but
  // neither a stale nor a forged snapshot may change access or its revision.
  const next = {...snapshot};
  if (current.accessPolicy !== undefined) next.accessPolicy = current.accessPolicy;
  else delete next.accessPolicy;
  for (const id of new Set([...Object.keys(current),...Object.keys(snapshot)])) {
    if (id === 'accessPolicy') continue;
    const saved = object(current[id]) ? current[id] : {};
    const incoming = object(snapshot[id]) ? snapshot[id] : {};
    if (!Object.hasOwn(saved,'freeMode') && !Object.hasOwn(incoming,'freeMode')) continue;
    next[id] = {...incoming};
    if (object(saved.freeMode)) next[id].freeMode = {...saved.freeMode};
    else delete next[id].freeMode;
  }
  return next;
}
module.exports = {policy,isFree,revision,setPolicy,preserve};
