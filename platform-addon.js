'use strict';

// Public policy/code metadata, never an authorization cache. A delivery version
// binds BOTH the untouched owner's stored source revision and the platform
// addition revision, so existing ticket/lease checks also revoke stale additions.
const STORE_KEY = 'platform_addon';
const MAX_SOURCE_BYTES = 64 * 1024;
const MAX_COMPILED_BYTES = 1024 * 1024;
const SOURCE_DOMAIN = 'kingmor:platform-addon';
const REVISION = /^[0-9a-f]{32}$/;
const VERSION_LIMIT = 10;
const MIN_GUARD_VERSION = 24;
// Bodies stay outside app_store so every authorization request reads only the
// small committed summary, not a megabyte of encrypted source.
const SCHEMA = `CREATE TABLE IF NOT EXISTS platform_addon_versions (
  revision TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  enabled BOOLEAN NOT NULL,
  raw_source TEXT NOT NULL,
  protected_source TEXT NOT NULL,
  guard_version INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);`;

function summary(value) {
  if (value == null) return {enabled: false, revision: '', title: 'Platform script', updatedAt: null, guardVersion: 0};
  if (typeof value !== 'object' || Array.isArray(value) || typeof value.enabled !== 'boolean' ||
      typeof value.revision !== 'string' || !REVISION.test(value.revision) ||
      typeof value.title !== 'string' || !value.title.trim() || value.title.length > 80 ||
      /[\u0000-\u001f\u007f]/.test(value.title) ||
      !Number.isSafeInteger(value.guardVersion) || value.guardVersion < 0 ||
      (value.updatedAt != null && (typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt))))) {
    throw new Error('Platform script state unavailable');
  }
  return {enabled: value.enabled, revision: value.revision, title: value.title,
    updatedAt: value.updatedAt || null, guardVersion: value.guardVersion};
}

function deliveryVersion(storedVersion, addon) {
  const base = String(storedVersion || '');
  return base && addon.revision ? base + '~' + addon.revision : base;
}
function storedVersion(version) {
  return String(version || '').replace(/~[0-9a-f]{32}$/, '');
}

function compose(userLua, addonLua) {
  if (!addonLua) return userLua;
  // The compiled addition is a SESSION-GATED FACTORY, not its user program:
  // only a successful gate returns a function. A refusal cannot be confused
  // with the addition's own `return nil/false` and must stop plain owners too.
  // Create the owner closure OUTSIDE the named wrapper's lexical scope, so none
  // of our local names can shadow readable user globals. Returns, nil holes,
  // varargs, errors and yields pass through normally. Storage is never changed.
  return 'return (function(_kmOriginal,...)\n' +
    'local _kmAddition=(function(...)\n' + addonLua + '\nend)(...)\n' +
    'if type(_kmAddition)~="function" then return end\n_kmAddition(...)\n' +
    'return _kmOriginal(...)\nend)(function(...)\n' + userLua + '\nend,...)\n';
}

module.exports = {STORE_KEY, MAX_SOURCE_BYTES, MAX_COMPILED_BYTES, SOURCE_DOMAIN,
  REVISION, VERSION_LIMIT, MIN_GUARD_VERSION, SCHEMA, summary, deliveryVersion, storedVersion, compose};
