'use strict';
const { EMBED_COLOR } = require('./discord-theme');

// Shared bot/server validation. Never send credentials to arbitrary URLs or
// follow a webhook redirect; the token in this URL is itself a credential.
function discordWebhookUrl(input) {
  if (typeof input !== 'string' || input.length > 600) return null;
  try {
    const url = new URL(input.trim());
    if (url.protocol !== 'https:' || !['discord.com', 'discordapp.com'].includes(url.hostname) ||
        url.port || url.username || url.password || url.search || url.hash ||
        !/^\/api\/(?:v\d{1,2}\/)?webhooks\/\d{5,22}\/[A-Za-z0-9._-]{20,256}$/.test(url.pathname)) return null;
    return url.toString();
  } catch { return null; }
}

function text(value, max = 1024) {
  let result = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
  if (/[\uD800-\uDBFF]$/.test(result)) result = result.slice(0, -1);
  return result;
}
function display(value, max = 1024) {
  return text(text(value).replace(/([\\`*_~|])/g, '\\$1'), max) || '—';
}
const id = value => /^\d{1,22}$/.test(String(value ?? '')) ? String(value) : '';

function executionEmbed(event, now = Date.now()) {
  const userId = id(event.userId), robloxId = id(event.robloxId), placeId = id(event.placeId);
  const player = [event.robloxName, event.displayName].filter(Boolean).map(value => display(value, 100)).join(' · ');
  return {
    title: 'Loader start · ' + (event.mode === 'free' ? 'Free' : 'Key'), color: EMBED_COLOR,
    fields: [
      {name: 'Script', value: `${display(event.scriptName, 160)} · ${display(event.scriptId, 128)}`},
      {name: 'User', value: userId ? `<@${userId}>${event.username ? ' · ' + display(event.username, 100) : ''}` : '—', inline: true},
      {name: 'Key', value: event.mode === 'free' ? 'Free' : display(event.key)},
      {name: 'HWID', value: display(event.hwid)},
      {name: 'Roblox*', value: [player, robloxId].filter(Boolean).join(' · ') || '—', inline: true},
      {name: 'Place*', value: placeId || '—', inline: true},
      {name: 'Executor*', value: display(event.executor, 128), inline: true},
    ],
    timestamp: new Date(now).toISOString(),
    footer: {text: 'Kingmor · * reported'},
  };
}

// Non-blocking and bounded. Only initial delivery grants are submitted by the
// server, never periodic runtime tokens. Dedupe covers transport retries within
// this process; neither logging nor a failed Discord request can grant access.
function createExecutionLogger({post, onError = () => {}, now = Date.now, maxActive = 20, maxRecent = 2000}) {
  const recent = new Map();
  let active = 0, nextPrune = 0;
  function log(event) {
    try {
      const url = discordWebhookUrl(event.webhookUrl), time = now();
      if (!url || typeof event.id !== 'string' || !event.id || event.id.length > 128 || active >= maxActive) return false;
      if (time >= nextPrune || recent.size >= maxRecent) {
        for (const [key, expiry] of recent) if (expiry <= time) recent.delete(key);
        nextPrune = time + 30000;
      }
      if (recent.has(event.id) || recent.size >= maxRecent) return false;
      const expiry = Math.min(Number(event.expiresAt) || time + 180000, time + 180000);
      if (expiry <= time) return false;
      const payload = {embeds: [executionEmbed(event, time)], allowed_mentions: {parse: [], users: [], roles: []}};
      recent.set(event.id, expiry);
      active++;
      Promise.resolve().then(() => post(url, payload, {timeout: 5000, maxRedirects: 0}))
        .catch(error => {
          const status = Number(error?.response?.status);
          try { onError(Number.isSafeInteger(status) && status >= 100 && status <= 599 ? status : 'network'); } catch {}
        }).finally(() => { active--; });
      return true;
    } catch { return false; }
  }
  return {log, stats: () => ({active, recent: recent.size})};
}

module.exports = {discordWebhookUrl, executionEmbed, createExecutionLogger};
