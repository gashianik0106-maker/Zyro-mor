'use strict';
const crypto = require('node:crypto');
const BACKUP_LIMIT = 10;
const SCHEMA = `CREATE TABLE IF NOT EXISTS admin_source_versions (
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
);
CREATE INDEX IF NOT EXISTS admin_source_versions_script_idx
  ON admin_source_versions(script_id, created_at DESC, version_id DESC);`;

// Source edits/restore/rebuild and ownership or delivery-mode changes invalidate
// an open editor. Name/status changes do not: a save keeps those committed fields.
function revision(script, sourceVersion) {
  return crypto.createHash('sha256').update(JSON.stringify([
    String(script.id), String(script.ownerId), String(sourceVersion),
    !!script.protected, !!script.obfuscated, script.obfMode || '',
    script.obfEngine || '', script.obfMacro || '', Number(script.guardVersion) || 0,
  ])).digest('hex');
}
module.exports = {BACKUP_LIMIT, SCHEMA, revision};
