// Public release messages only. No secrets, source code or bot configuration.
'use strict';
const STORE_KEY = 'site_changelog';
const SEEN_PREFIX = 'site_changelog_seen:';
const LIMIT = 50;
const ID = /^[a-f0-9]{32}$/;
const SEED = Object.freeze({
  id: '20261202000000000000000000000320',
  title: 'Three bots. A cleaner workspace.',
  version: '3.6.20',
  publishedAt: '2026-12-02T00:00:00.000Z',
  message: 'Only three bots remain: the unnumbered main bot, Bot 2 and Bot 3.\nBots 4–11 have been removed from the runner and Invite tab.\n\nMeet the new Changelog: a small update card, a permanent home for release notes, and an Admin editor for future announcements.\n\nYour accounts, scripts, panels and saved data stay intact.',
});
function seed() { return { entries: [{ ...SEED }] }; }
function fields(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const { title, version, message } = value;
  if (typeof title !== 'string' || typeof version !== 'string' || typeof message !== 'string') return null;
  if (!title.trim() || title.trim().length > 80 || !version.trim() || version.trim().length > 32 ||
      /[\u0000-\u001f\u007f]/.test(title + version)) return null;
  const body = message.replace(/\r\n?/g, '\n').trim();
  if (!body || body.length > 6000 || Buffer.byteLength(body, 'utf8') > 12000 || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(body)) return null;
  return { title: title.trim(), version: version.trim(), message: body };
}
function state(value) {
  if (value === undefined) return seed();
  if (!value || !Array.isArray(value.entries) || !value.entries.length || value.entries.length > LIMIT) throw Error('Changelog unavailable');
  const ids = new Set();
  return { entries: value.entries.map(entry => {
    const clean = fields(entry);
    if (!clean || !ID.test(entry.id) || ids.has(entry.id) || typeof entry.publishedAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(entry.publishedAt) ||
        !Number.isFinite(Date.parse(entry.publishedAt))) throw Error('Changelog unavailable');
    ids.add(entry.id);
    return { id: entry.id, ...clean, publishedAt: entry.publishedAt };
  }) };
}
module.exports = { STORE_KEY, SEEN_PREFIX, LIMIT, ID, SEED, seed, fields, state };
