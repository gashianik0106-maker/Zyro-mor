'use strict';
// No key is announced before persistence. No mentions or raw source in public.
const COUNT_FROM = 1, COUNT_TO = 10, COUNT_DELAY_MS = 1100;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function runKeydropCountdown(channel, {scriptName = 'Script', issueKey, beforePublish = async () => {}, wait = sleep, delayMs = COUNT_DELAY_MS} = {}) {
  if (typeof issueKey !== 'function') throw Error('A committed key issuer is required');
  const name = String(scriptName).replace(/[\r\n]/g, ' ').replace(/([\\*_~`|<>@])/g, '\\$1').slice(0, 100);
  const send = content => channel.send({content, allowedMentions: {parse: []}});
  await send(`**Kingmor Key Drop**\n${name} · First redeem wins. Counting to 10…`);
  for (let n = COUNT_FROM; n <= COUNT_TO; n++) {
    await send(String(n));
    if (n < COUNT_TO) await wait(delayMs);
  }
  const key = await issueKey();
  if (typeof key !== 'string' || !/^[a-zA-Z0-9-]{16,100}$/.test(key)) throw Error('Invalid committed key');
  // Mark publication before sending: a lost Discord response is not proof
  // that the message was never delivered. Never revoke an uncertain public key.
  await beforePublish();
  await send(`**Your key is ready.**\nScript: ${name}\nRedeem it using **Redeem Key** in this script’s panel.\n\`${key}\``);
  return key;
}
module.exports = {COUNT_FROM, COUNT_TO, COUNT_DELAY_MS, runKeydropCountdown};
