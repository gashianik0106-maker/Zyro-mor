'use strict';
// PIN-derived wrapping for a random vault key. PINs/keys never reach disk,
// logs, sessions or browser storage. Async, bounded scrypt avoids blocking HTTP.
const crypto = require('node:crypto');
const {promisify} = require('node:util');
const scrypt = promisify(crypto.scrypt);
const PIN_MIN = 6, PIN_MAX = 12, MAX_SOURCE_BYTES = 2 * 1024 * 1024;
const FORGOT_PIN_HELP = 'Forgot your PIN? Contact the Kingmor owner in the official Kingmor Discord. A reset deletes the old vault; staff cannot reveal its PIN or recover PIN-encrypted backups.';
let deriving = 0;
function isValidPin(pin) { return typeof pin === 'string' && /^\d{6,12}$/.test(pin); }
function serverKey(secret, purpose) { return crypto.createHmac('sha256', secret).update('kingmor-vault-v2\0' + purpose).digest(); }
function seal(value, key, context) {
  const iv = crypto.randomBytes(12), cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context));
  const data = Buffer.concat([cipher.update(value), cipher.final()]);
  return {v: 2, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64')};
}
function open(value, key, context) {
  if (!value || value.v !== 2 || typeof value.data !== 'string' || value.data.length > MAX_SOURCE_BYTES * 2) throw Error('Invalid vault envelope');
  const iv = Buffer.from(value.iv, 'base64'), tag = Buffer.from(value.tag, 'base64');
  if (iv.length !== 12 || tag.length !== 16) throw Error('Invalid vault envelope');
  const cipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(context)); cipher.setAuthTag(tag);
  return Buffer.concat([cipher.update(Buffer.from(value.data, 'base64')), cipher.final()]);
}
async function derive(pin, salt, secret) {
  if (!isValidPin(pin)) throw Object.assign(Error('Use a 6–12 digit PIN.'), {status: 400});
  if (deriving >= 4) throw Object.assign(Error('Vault is busy. Please try again.'), {status: 503});
  deriving++;
  try {
    const input = crypto.createHmac('sha256', serverKey(secret, 'pin-pepper')).update(pin).digest();
    return await scrypt(input, salt, 32, {N: 16384, r: 8, p: 1, maxmem: 40 * 1024 * 1024});
  } finally { deriving--; }
}
async function createVault(pin, owner, secret, master = crypto.randomBytes(32), id = crypto.randomBytes(16).toString('hex')) {
  const salt = crypto.randomBytes(16);
  const key = await derive(pin, salt, secret);
  return {v: 2, id, revision: crypto.randomBytes(16).toString('hex'), salt: salt.toString('base64'), wrapped: seal(master, key, 'vault:' + owner + ':' + id)};
}
async function unlockVault(pin, vault, owner, secret) {
  if (!vault || vault.v !== 2) throw Error('Vault is unavailable');
  const salt = Buffer.from(vault.salt, 'base64');
  if (salt.length !== 16) throw Error('Vault is unavailable');
  const key = await derive(pin, salt, secret);
  return open(vault.wrapped, key, 'vault:' + owner + ':' + vault.id);
}
function ticket(master, vault, owner, secret, now = Date.now()) {
  return Buffer.from(JSON.stringify(seal(Buffer.from(JSON.stringify({owner, revision: vault.revision, master: master.toString('base64'), expires: now + 600000})), serverKey(secret, 'ticket'), 'ticket:' + owner))).toString('base64url');
}
function readTicket(token, vault, owner, secret, now = Date.now()) {
  if (typeof token !== 'string' || token.length > 1600) throw Error('Unlock your backup vault again.');
  const data = JSON.parse(open(JSON.parse(Buffer.from(token, 'base64url').toString()), serverKey(secret, 'ticket'), 'ticket:' + owner));
  if (data.owner !== owner || data.revision !== vault.revision || !Number.isFinite(data.expires) || now >= data.expires) throw Error('Unlock your backup vault again.');
  const key = Buffer.from(data.master, 'base64');
  if (key.length !== 32) throw Error('Unlock your backup vault again.');
  return key;
}
module.exports = {PIN_MIN, PIN_MAX, MAX_SOURCE_BYTES, FORGOT_PIN_HELP, isValidPin, createVault, unlockVault, seal, open, ticket, readTicket};
