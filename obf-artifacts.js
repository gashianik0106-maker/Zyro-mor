'use strict';
// Authenticated downloads keep payloads on the server, not in app_store/history.
// The random handle is a distributable capability, NOT the server signing key.
const ID = /^[0-9a-f]{64}$/;
const SCRIPT_ID = /^obf_[0-9a-f]{64}$/;
const SCHEMA = `CREATE TABLE IF NOT EXISTS obf_artifacts (
  build_id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  protected_source TEXT NOT NULL,
  revision TEXT NOT NULL,
  guard_version INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS obf_artifacts_owner_created ON obf_artifacts(owner_id,created_at DESC,build_id);`;
function scriptId(id) { if (!ID.test(id)) throw Error('Invalid OBF build'); return 'obf_' + id; }
function publicEntry(row) {
  return {id:row.build_id, name:row.name, mode:'kingmor', engine:'kingmor', authRequired:true,
    createdAt:new Date(row.created_at).toISOString(), revoked:!!row.revoked_at, uses:0, devices:0};
}
module.exports = {ID, SCRIPT_ID, SCHEMA, scriptId, publicEntry};
