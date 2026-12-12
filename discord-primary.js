'use strict';

// One source for the unnumbered main bot AND website OAuth application.
// ID 1 is the original persisted slot, not an environment-variable suffix.
const PRIMARY_BOT_ID = '1';
// Confirmed main application. Explicit unnumbered deployment settings still win.
const DEFAULT_PRIMARY_CLIENT_ID = '1545625902585487370';

function primaryDiscordBot(env = {}) {
  return {
    id: PRIMARY_BOT_ID,
    name: 'Bot-Main',
    token: env.BOT_TOKEN || '',
    clientId: String(env.DISCORD_CLIENT_ID || '').trim() || DEFAULT_PRIMARY_CLIENT_ID,
  };
}

module.exports = { PRIMARY_BOT_ID, primaryDiscordBot };
