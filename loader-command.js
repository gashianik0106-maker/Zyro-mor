'use strict';

// Exact legacy copy format, shared by the bot, dashboard and browser action.
// Keep clocks, random values and URL/cache expressions out of the copy text.
// Native Kingmor optimization and nonce-bound revocation remain in the fetched
// bootstrap/runtime; server delivery keeps its no-store response headers.
module.exports = function kingmorLoaderCommand(url) {
  return 'loadstring(game:HttpGet(' + JSON.stringify(String(url)) + '))()';
};
