'use strict';
// Committed, replica-safe workspace operations. No production bypass, raw-error
// responses, in-memory transfer authority or caller-supplied script ownership.
const crypto = require('node:crypto');
const VAULT = require('./source-backup');
const SETTINGS = require('./workspace-settings');
const ACCESS = require('./access-policy');
const CONFIRM_DELAY_MS = 5000;
const WARNING = 'This transfer is permanent. The recipient becomes the owner and you lose management access. Existing customer keys remain valid; old panels, project membership and private webhooks are detached. Personal backup copies remain with the account that saved them. Only transfer to someone you trust.';
const SCHEMA = `
CREATE TABLE IF NOT EXISTS workspace_preferences (owner_id TEXT PRIMARY KEY, value JSONB NOT NULL DEFAULT '{}');
CREATE TABLE IF NOT EXISTS script_transfer_intents (
 digest TEXT PRIMARY KEY, script_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL,
 script_revision TEXT NOT NULL, recipient_name TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(), confirmed_at TIMESTAMPTZ);
CREATE INDEX IF NOT EXISTS script_transfer_expiry ON script_transfer_intents(created_at);
CREATE TABLE IF NOT EXISTS source_vaults (owner_id TEXT PRIMARY KEY, value JSONB NOT NULL, failures INTEGER NOT NULL DEFAULT 0, locked_until TIMESTAMPTZ);
CREATE TABLE IF NOT EXISTS source_vault_backups (
 backup_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES source_vaults(owner_id) ON DELETE CASCADE,
 name TEXT NOT NULL, script_id TEXT, payload JSONB NOT NULL, bytes INTEGER NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT NOW());
CREATE INDEX IF NOT EXISTS source_backup_owner ON source_vault_backups(owner_id,created_at DESC);
CREATE TABLE IF NOT EXISTS keydrop_operations (
 channel_id TEXT PRIMARY KEY, operation_id TEXT UNIQUE NOT NULL, guild_id TEXT NOT NULL,
 actor_id TEXT NOT NULL, script_id TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'counting',
 expires_at TIMESTAMPTZ NOT NULL DEFAULT (clock_timestamp()+INTERVAL '90 seconds'));
`;
const randomId = () => crypto.randomBytes(16).toString('hex');
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const revision = script => digest(JSON.stringify(script));
const fail = (status, message) => Object.assign(Error(message), {status});
const id = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(value) && !['__proto__', 'constructor', 'prototype'].includes(value);
function register(app, deps) {
  const {pool, transaction, requireAuth, requireInternalSecret, requireMutation, secret,
    planFor, limitsFor, unseal, sealStore, readOriginal, onScripts, onConfig, onKeys,
    panelFor, detachPanel, rateLimit} = deps;
  const vaultTransaction = deps.vaultTransaction || transaction;
  const userId = req => String(req.session.user.id);
  const protect = work => async (req, res) => {
    res.set({'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer'});
    try { return await work(req, res); }
    catch (error) { return res.status(error.status || 503).json({error: error.status ? error.message : 'Workspace storage is temporarily unavailable. Please try again.'}); }
  };
  const limited = (req, name, max = 20, window = 60000) => {
    if (!rateLimit(name + ':' + userId(req), max, window)) throw fail(429, 'Too many attempts. Please try again later.');
  };
  async function scriptsAt(client, lock = 'SHARE') {
    const value = (await client.query(`SELECT value FROM app_store WHERE key='scripts' FOR ${lock}`)).rows[0]?.value;
    if (!Array.isArray(value)) throw Error('Script store unavailable');
    return value;
  }
  async function ownedAt(client, owner, scriptId, lock = 'SHARE') {
    const scripts = await scriptsAt(client, lock), script = scripts.find(item => item.id === scriptId && String(item.ownerId) === owner);
    if (!script) throw fail(404, 'Script not found or no longer owned by this account.');
    return {script, scripts};
  }
  async function configAt(client, lock = 'SHARE') {
    const value = unseal('botconfig', (await client.query(`SELECT value FROM app_store WHERE key='botconfig' FOR ${lock}`)).rows[0]?.value);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Panel configuration unavailable');
    return value;
  }
  app.get('/api/workspace/preferences', requireAuth, protect(async (req, res) => {
    const row = (await pool.query('SELECT value FROM workspace_preferences WHERE owner_id=$1', [userId(req)])).rows[0];
    return res.json(SETTINGS.normalize(row?.value));
  }));
  app.put('/api/workspace/preferences', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'preferences');
    if (!SETTINGS.valid(req.body)) throw fail(400, 'Choose a supported theme and language.');
    const result = await pool.query(`INSERT INTO workspace_preferences(owner_id,value) VALUES($1,$2::jsonb)
      ON CONFLICT(owner_id) DO UPDATE SET value=workspace_preferences.value || EXCLUDED.value RETURNING value`, [userId(req), JSON.stringify(req.body)]);
    return res.json({ok: true, ...SETTINGS.normalize(result.rows[0].value)});
  }));
  app.post('/api/script/transfer/start', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'transfer', 10);
    const owner = userId(req), scriptId = req.body?.scriptId, username = req.body?.toUsername;
    if (!id(scriptId) || typeof username !== 'string' || !username.trim() || username.length > 32) throw fail(400, 'Enter the recipient’s exact Kingmor login username.');
    const token = crypto.randomBytes(32).toString('hex');
    const result = await transaction(async client => {
      const {script, scripts} = await ownedAt(client, owner, scriptId);
      const people = (await client.query('SELECT discord_id,username FROM users WHERE LOWER(username)=LOWER($1) LIMIT 2', [username.trim()])).rows;
      if (people.length !== 1) throw fail(404, 'A unique registered account was not found. Use their exact login username.');
      const target = people[0];
      if (String(target.discord_id) === owner) throw fail(400, 'Choose a different account.');
      const plans = (await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE")).rows[0]?.value;
      if (!plans || typeof plans !== 'object' || Array.isArray(plans)) throw Error('Plan store unavailable');
      const limit = limitsFor(planFor(plans, target.discord_id)).scripts;
      if (scripts.filter(item => String(item.ownerId) === String(target.discord_id)).length >= limit) throw fail(409, 'The recipient has no free script slots.');
      await client.query("DELETE FROM script_transfer_intents WHERE created_at < clock_timestamp()-INTERVAL '15 minutes'");
      const intent = (await client.query(`INSERT INTO script_transfer_intents(digest,script_id,from_id,to_id,script_revision,recipient_name)
        VALUES($1,$2,$3,$4,$5,$6) RETURNING created_at`, [digest(token), scriptId, owner, String(target.discord_id), revision(script), target.username])).rows[0];
      return {recipient: {username: target.username, id: String(target.discord_id)}, script: {id: scriptId, name: script.name}, confirmAfter: new Date(new Date(intent.created_at).getTime() + CONFIRM_DELAY_MS).toISOString()};
    });
    return res.json({ok: true, transferId: token, warning: WARNING, confirmAfterMs: CONFIRM_DELAY_MS, ...result});
  }));
  app.post('/api/script/transfer/confirm', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'transfer-confirm', 10);
    const owner = userId(req), token = req.body?.transferId;
    if (typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)) throw fail(400, 'Invalid transfer. Start again.');
    const result = await transaction(async client => {
      // Global scripts lock first, matching edit/delete/panel lock order.
      const scripts = await scriptsAt(client, 'UPDATE');
      const intent = (await client.query(`SELECT *, clock_timestamp() >= created_at+INTERVAL '5 seconds' AS ready,
        clock_timestamp() < created_at+INTERVAL '15 minutes' AS fresh FROM script_transfer_intents WHERE digest=$1 FOR UPDATE`, [digest(token)])).rows[0];
      if (!intent || intent.from_id !== owner || intent.confirmed_at || !intent.fresh) throw fail(409, 'Transfer expired or already completed. Start again.');
      if (!intent.ready) throw fail(409, 'Read the warning and wait five seconds before confirming.');
      const script = scripts.find(item => item.id === intent.script_id && String(item.ownerId) === owner);
      if (!script || revision(script) !== intent.script_revision) throw fail(409, 'The script changed. Review a new transfer before confirming.');
      const person = (await client.query('SELECT username FROM users WHERE discord_id=$1 FOR SHARE', [intent.to_id])).rows[0];
      if (!person || person.username !== intent.recipient_name) throw fail(409, 'The recipient account changed. Start again.');
      const plans = (await client.query("SELECT value FROM app_store WHERE key='premium' FOR SHARE")).rows[0]?.value;
      if (!plans || typeof plans !== 'object' || Array.isArray(plans)) throw Error('Plan store unavailable');
      if (scripts.filter(item => String(item.ownerId) === intent.to_id).length >= limitsFor(planFor(plans, intent.to_id)).scripts) throw fail(409, 'The recipient has no free script slots.');
      let config = await configAt(client, 'UPDATE');
      config = ACCESS.setPolicy(config, {scriptId: script.id, guildId: script.guildId || '_transfer', userId: owner, enabled: false}).config;
      if (!script.guildId) delete config._transfer;
      for (const guild of Object.values(config)) {
        detachPanel(guild, script.id);
        if (guild?.buyerRoles) delete guild.buyerRoles[script.id];
        if (guild?.freeMode) delete guild.freeMode[script.id];
      }
      if (config.webhooks) delete config.webhooks[script.id];
      // No new owner inherits old staff/project capabilities or execution logs.
      for (const name of ['freemode', 'freeMode', 'cooldowns']) if (config[name]) delete config[name][script.id];
      delete script.teamId;
      Object.assign(script, {ownerId: intent.to_id, ownerUsername: person.username, updatedAt: new Date().toISOString(), guildId: null, guildBoundAt: null});
      await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='scripts'", [JSON.stringify(scripts)]);
      await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='botconfig'", [JSON.stringify(sealStore('botconfig', config))]);
      await client.query('DELETE FROM workspace_project_scripts WHERE script_id=$1', [script.id]);
      await client.query('UPDATE script_versions SET owner_id=$2 WHERE script_id=$1', [script.id, intent.to_id]);
      await client.query('UPDATE script_transfer_intents SET confirmed_at=clock_timestamp() WHERE digest=$1', [digest(token)]);
      await client.query(`INSERT INTO workspace_audit(event_id,owner_id,script_id,action,actor_type) VALUES
        ($1,$2,$3,'script.transferred_out','owner'),($4,$5,$3,'script.transferred_in','owner')`, [randomId(), owner, script.id, randomId(), intent.to_id]);
      return {scripts, config, script};
    }, {stores:['scripts','botconfig']});
    onScripts(result.scripts, result.script.id); onConfig(result.config);
    return res.json({ok: true, newOwnerId: result.script.ownerId});
  }));
  app.get('/api/backups/status', requireAuth, protect(async (req, res) => {
    const exists = (await pool.query('SELECT owner_id FROM source_vaults WHERE owner_id=$1', [userId(req)])).rows.length > 0;
    return res.json({configured: exists, locked: true, help: VAULT.FORGOT_PIN_HELP});
  }));
  app.post('/api/backups/setup', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'vault-setup', 3, 300000);
    const owner = userId(req), value = await VAULT.createVault(req.body?.pin, owner, secret);
    const result = await pool.query('INSERT INTO source_vaults(owner_id,value) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING owner_id', [owner, value]);
    if (!result.rows.length) throw fail(409, 'A PIN already exists. Unlock your vault instead.');
    return res.json({ok: true});
  }));
  app.post('/api/backups/unlock', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'vault-unlock', 8, 300000);
    const owner = userId(req);
    const result = await vaultTransaction(async client => {
      const row = (await client.query('SELECT *, locked_until > clock_timestamp() AS locked FROM source_vaults WHERE owner_id=$1 FOR UPDATE', [owner])).rows[0];
      if (!row) throw fail(409, 'Set up a backup PIN first.');
      if (row.locked) return {locked: true};
      let master;
      try { master = await VAULT.unlockVault(req.body?.pin, row.value, owner, secret); }
      catch (error) {
        if (error.status === 503) throw error;
        await client.query(`UPDATE source_vaults SET failures=failures+1,
          locked_until=CASE WHEN failures+1>=5 THEN clock_timestamp()+INTERVAL '15 minutes' ELSE NULL END WHERE owner_id=$1`, [owner]);
        return {denied: true};
      }
      await client.query('UPDATE source_vaults SET failures=0,locked_until=NULL WHERE owner_id=$1', [owner]);
      return {token: VAULT.ticket(master, row.value, owner, secret)};
    });
    if (result.locked || result.denied) throw fail(result.locked ? 429 : 403, result.locked ? 'Vault temporarily locked. Try again in 15 minutes.' : 'Incorrect PIN. Five failed attempts temporarily lock the vault.');
    return res.json({ok: true, token: result.token, expiresIn: 600});
  }));
  async function vaultAt(req, client, lock = 'SHARE') {
    const owner = userId(req), row = (await client.query(`SELECT value FROM source_vaults WHERE owner_id=$1 FOR ${lock}`, [owner])).rows[0];
    if (!row) throw fail(401, 'Set up and unlock your backup vault.');
    let master;
    try { master = VAULT.readTicket(req.headers['x-kingmor-vault'], row.value, owner, secret); }
    catch { throw fail(401, 'Vault locked. Enter your PIN again.'); }
    return {owner, value: row.value, master};
  }
  app.get('/api/backups', requireAuth, protect(async (req, res) => {
    const result = await vaultTransaction(async client => {
      const {owner} = await vaultAt(req, client);
      const offset = Number(req.query?.offset || 0);
      if (!Number.isSafeInteger(offset) || offset < 0) throw fail(400, 'Invalid backup page.');
      return (await client.query(`SELECT backup_id AS id,name,script_id AS "scriptId",bytes,created_at AS "createdAt"
        FROM source_vault_backups WHERE owner_id=$1 ORDER BY created_at DESC,backup_id DESC LIMIT 50 OFFSET $2`, [owner, offset])).rows;
    });
    return res.json({backups: result, more: result.length === 50});
  }));
  app.post('/api/backups', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'vault-save', 10);
    const {scriptId, source, name} = req.body || {};
    if ((scriptId != null && !id(scriptId)) || (source !== undefined && (typeof source !== 'string' || !source.trim() || Buffer.byteLength(source) > VAULT.MAX_SOURCE_BYTES)) ||
        (scriptId == null && source === undefined) || (name !== undefined && (typeof name !== 'string' || name.length > 80))) throw fail(400, 'Choose an owned script or upload a non-empty Lua source file up to 2 MiB.');
    const result = await vaultTransaction(async client => {
      // Same lock order as source mutations, even when uploading a local copy.
      const owned = scriptId ? await ownedAt(client, userId(req), scriptId) : null;
      const {owner, value, master} = await vaultAt(req, client);
      const text = source ?? await readOriginal(client, owned.script);
      if (typeof text !== 'string' || !text.length || Buffer.byteLength(text) > VAULT.MAX_SOURCE_BYTES) throw fail(409, 'Original source is unavailable or exceeds the 2 MiB backup-file limit.');
      const backupId = randomId(), label = (name || owned?.script.name || 'Source backup').trim().slice(0, 80) || 'Source backup';
      const payload = VAULT.seal(Buffer.from(text), master, 'source:' + owner + ':' + value.id + ':' + backupId);
      await client.query('INSERT INTO source_vault_backups(backup_id,owner_id,name,script_id,payload,bytes) VALUES($1,$2,$3,$4,$5,$6)', [backupId, owner, label, scriptId || null, payload, Buffer.byteLength(text)]);
      return {id: backupId};
    });
    return res.json({ok: true, ...result});
  }));
  app.post('/api/backups/:id/download', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'vault-download', 30);
    const result = await vaultTransaction(async client => {
      const {owner, value, master} = await vaultAt(req, client);
      const row = (await client.query('SELECT * FROM source_vault_backups WHERE owner_id=$1 AND backup_id=$2', [owner, String(req.params.id)])).rows[0];
      if (!row) throw fail(404, 'Backup not found.');
      return {name: row.name, source: VAULT.open(row.payload, master, 'source:' + owner + ':' + value.id + ':' + row.backup_id)};
    });
    const filename = result.name.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.lua$/i, '') + '.lua';
    res.set({'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${filename}"`});
    return res.send(result.source);
  }));
  app.delete('/api/backups/:id', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'vault-delete');
    await vaultTransaction(async client => {
      const {owner} = await vaultAt(req, client);
      await client.query('DELETE FROM source_vault_backups WHERE owner_id=$1 AND backup_id=$2', [owner, String(req.params.id)]);
    });
    return res.json({ok: true});
  }));
  app.post('/api/backups/pin', requireAuth, requireMutation, protect(async (req, res) => {
    limited(req, 'vault-pin', 3, 300000);
    await vaultTransaction(async client => {
      const {owner, value, master} = await vaultAt(req, client, 'UPDATE');
      let check;
      try { check = await VAULT.unlockVault(req.body?.currentPin, value, owner, secret); }
      catch { throw fail(403, 'Incorrect current PIN.'); }
      if (!crypto.timingSafeEqual(master, check)) throw fail(403, 'Vault verification failed.');
      if (req.body?.reset === true) {
        if (req.body.confirm !== 'DELETE ALL BACKUPS') throw fail(400, 'Type DELETE ALL BACKUPS to reset.');
        await client.query('DELETE FROM source_vaults WHERE owner_id=$1', [owner]);
      } else {
        const next = await VAULT.createVault(req.body?.newPin, owner, secret, master, value.id);
        await client.query('UPDATE source_vaults SET value=$2,failures=0,locked_until=NULL WHERE owner_id=$1', [owner, next]);
      }
    });
    return res.json({ok: true, locked: true});
  }));
  // No public PIN-recovery back door. Verified account recovery is coordinated
  // with the owner on Discord; this code cannot reveal an unknown PIN.
  app.post('/api/internal/keydrop', requireInternalSecret, protect(async (req, res) => {
    const {action, guildId, channelId, actorId, scriptId, operationId} = req.body || {};
    if (!['start', 'complete', 'publish', 'cancel'].includes(action) || ![guildId, channelId, actorId, scriptId, operationId].every(id)) throw fail(400, 'Invalid key drop.');
    const result = await transaction(async client => {
      let script;
      if (action !== 'cancel') {
        script = (await ownedAt(client, actorId, scriptId)).script;
        const config = await configAt(client);
        if (!panelFor(config, guildId, script)) throw fail(403, 'Create a panel for your script in this server first.');
      }
      if (action === 'start') {
        const reserved = await client.query(`INSERT INTO keydrop_operations(channel_id,operation_id,guild_id,actor_id,script_id)
          VALUES($1,$2,$3,$4,$5) ON CONFLICT(channel_id) DO UPDATE SET operation_id=EXCLUDED.operation_id,
          guild_id=EXCLUDED.guild_id,actor_id=EXCLUDED.actor_id,script_id=EXCLUDED.script_id,state='counting',expires_at=clock_timestamp()+INTERVAL '90 seconds'
          WHERE keydrop_operations.expires_at < clock_timestamp() RETURNING operation_id`, [channelId, operationId, guildId, actorId, scriptId]);
        if (!reserved.rows.length) throw fail(409, 'A drop or cooldown is already active in this channel.');
        return {scriptName: script.name};
      }
      const op = (await client.query('SELECT *,expires_at>clock_timestamp() AS fresh FROM keydrop_operations WHERE channel_id=$1 FOR UPDATE', [channelId])).rows[0];
      if (!op || op.operation_id !== operationId || op.actor_id !== actorId || op.script_id !== scriptId || op.guild_id !== guildId || !op.fresh) throw fail(409, 'Key drop expired.');
      const row = (await client.query("SELECT value FROM app_store WHERE key='keys' FOR UPDATE")).rows[0];
      const keys = unseal('keys', row?.value);
      if (!Array.isArray(keys)) throw Error('Key store unavailable');
      let key = keys.find(item => item.dropId === operationId);
      if (action === 'cancel') {
        // Only definitely unannounced keys may be removed. A send may have
        // reached Discord even when its acknowledgement was lost. A redeemed
        // key must never be removed by countdown cleanup either.
        if (op.state === 'publishing' || key?.userId || key?.redeemedAt) throw fail(409, 'Publication already started; the key remains valid.');
        const remaining = keys.filter(item => item.dropId !== operationId);
        await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='keys'", [JSON.stringify(sealStore('keys', remaining))]);
        await client.query("UPDATE keydrop_operations SET state='cancelled' WHERE channel_id=$1", [channelId]);
        return {keys: remaining};
      }
      if (!['counting', 'complete', 'publishing'].includes(op.state)) throw fail(409, 'Key drop was cancelled.');
      if (action === 'publish') {
        if (!key || op.state === 'counting') throw fail(409, 'Save the key before publication.');
        await client.query("UPDATE keydrop_operations SET state='publishing' WHERE channel_id=$1", [channelId]);
        return {key: key.key};
      }
      if (!key) {
        key = {key: crypto.randomBytes(20).toString('hex'), scriptId, userId: null, username: null, hwid: null, hwids: [], maxHwid: 1,
          expiry: null, redeemedAt: null, createdAt: new Date().toISOString(), createdBy: actorId, dropId: operationId, guildId};
        keys.push(key);
        await client.query("UPDATE app_store SET value=$1::jsonb,updated_at=NOW() WHERE key='keys'", [JSON.stringify(sealStore('keys', keys))]);
        await client.query("UPDATE keydrop_operations SET state='complete' WHERE channel_id=$1", [channelId]);
      }
      return {key: key.key, keys};
    }, {stores:['keys']});
    if (result.keys) onKeys(result.keys);
    return res.json({ok: true, ...(result.key ? {key: result.key} : {}), ...(result.scriptName ? {scriptName: result.scriptName} : {})});
  }));
}
module.exports = {SCHEMA, register, CONFIRM_DELAY_MS, WARNING};
