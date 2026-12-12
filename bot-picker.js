/* Real Discord profiles + installed-bot handoff. Selection is a preference,
 * never authority to bind scripts, manage a guild or change Discord profiles. */
(function () {
  'use strict';
  var picker, serverSelect, note, widgets, currentBot = '', switchMode = false;
  var pendingInvite = null, lastScan = null, selecting = false, stopped = false, polling = false;
  var timer, lastPoll = 0, retryAfter = 0;
  var cdnAvatar = /^https:\/\/cdn\.discordapp\.com\/(?:avatars\/\d{1,20}\/(?:a_)?[a-f0-9]{32}\.(?:png|gif)|guilds\/\d{1,20}\/users\/\d{1,20}\/avatars\/(?:a_)?[a-f0-9]{32}\.(?:png|gif)|embed\/avatars\/[0-5]\.png)\?size=128$/;
  function validIdentity(value) {
    return value && value.source === 'discord' && ['name', 'username', 'tag'].every(function (key) {
      return typeof value[key] === 'string' && value[key].length > 0 && value[key].length <= 100;
    }) && typeof value.avatar === 'string' && cdnAvatar.test(value.avatar);
  }
  function setIdentity(widget, identity) {
    var image = widget.querySelector('.bot-avatar'), placeholder = widget.querySelector('.bot-avatar-placeholder');
    var name = widget.querySelector('.bot-tag'), username = widget.querySelector('.bot-username');
    var valid = validIdentity(identity);
    name.textContent = valid ? identity.name : 'Discord profile pending';
    username.textContent = valid ? (identity.tag === identity.username ? '@' + identity.username : identity.tag) : '';
    username.hidden = !valid;
    if (widget.classList.contains('bot-row')) widget.setAttribute('aria-label', 'Select ' + name.textContent + ' · ' + widget.querySelector('.bot-slot').textContent);
    if (!valid) { image.hidden = true; image.removeAttribute('src'); image.alt = ''; placeholder.hidden = false; return; }
    if (image.getAttribute('src') !== identity.avatar) { image.dataset.failed = ''; image.src = identity.avatar; }
    image.alt = identity.name;
    image.hidden = image.dataset.failed === identity.avatar;
    placeholder.hidden = !image.hidden;
  }
  async function request(path, options) {
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 8000);
    try {
      var response = await fetch(path, Object.assign({cache: 'no-store', credentials: 'same-origin', signal: controller.signal}, options));
      var data = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(typeof data.error === 'string' && data.error.length <= 240 ? data.error : 'Connection could not be saved. Please try again.');
      return data;
    } finally { clearTimeout(timeout); }
  }
  function tell(message, error) {
    if (note) { note.textContent = message; note.classList.toggle('is-error', !!error); }
  }
  function busy(value) {
    selecting = value;
    if (picker) {
      picker.setAttribute('aria-busy', String(value));
      picker.querySelectorAll('.bot-use').forEach(function (button) { button.disabled = value; });
    }
  }
  async function selectBot(id, automatic, guildId) {
    var row = picker && picker.querySelector('.bot-row[data-bot="' + id + '"]');
    if (!row || stopped || selecting) return;
    if (row.dataset.configured !== '1') { tell('This bot is not configured. Choose another bot.', true); return; }
    if (!automatic) pendingInvite = null;
    busy(true); tell('Saving your bot and opening the workspace…');
    try {
      var body = {bot: id, automatic: !!automatic};
      if (automatic && guildId) body.guildId = guildId;
      var saved = await request('/api/select-bot', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      if (saved.ok !== true || saved.selectedBot !== id) throw new Error('The bot selection could not be confirmed. Please try again.');
      if (stopped) return;
      currentBot = id; pendingInvite = null;
      picker.querySelectorAll('.bot-row').forEach(function (element) {
        var chosen = element.dataset.bot === id; element.classList.toggle('selected', chosen); element.setAttribute('aria-pressed', String(chosen));
      });
      document.getElementById('bot-continue').hidden = false; document.getElementById('bot-hint').hidden = true;
      stopped = true; clearTimeout(timer);
      // Both automatic and manual choices leave the picker. replace() also
      // prevents Back from reopening an already-completed onboarding step.
      location.replace('/dashboard');
    } catch (error) {
      busy(false); retryAfter = Date.now() + 10000;
      tell(error.message || 'Could not save your bot. Please try again.', true);
    }
  }
  function updateInviteLinks() {
    picker.querySelectorAll('.bot-invite').forEach(function (link) {
      var base = link.dataset.base;
      if (!base || base === '#') return;
      try {
        var url = new URL(base, location.origin);
        if (url.hostname === 'discord.com' && serverSelect.value) { url.searchParams.set('guild_id', serverSelect.value); url.searchParams.set('disable_guild_select', 'true'); }
        link.href = url.href;
      } catch (_) {}
    });
  }
  function isInstalled(entry, match, needsGuilds) {
    return !needsGuilds && !!match && match.installed === true && match.available !== false && ['online', 'commands_pending', 'sync_pending'].includes(entry.state);
  }
  function status(entry, match, target, needsGuilds) {
    if (entry.state === 'unconfigured') return 'Not configured';
    if (isInstalled(entry, match, needsGuilds)) {
      if (entry.state === 'commands_pending') return 'Added to your server · commands getting ready';
      if (entry.state === 'sync_pending') return 'Added to your server · data sync finishing';
      return target ? 'Already in this server · ready' : 'Already in your server · ready';
    }
    if (entry.state === 'id_mismatch') return 'Bot identity needs operator attention';
    if (entry.state === 'offline') return match ? 'Last seen in this server · bot connection unavailable' : 'Bot offline or connection expired';
    if (needsGuilds) return 'Refresh your server list to check installation, or choose manually';
    if (match && match.available === false) return 'Discord server temporarily unavailable';
    if (entry.state === 'waiting') return 'Checking the bot connection';
    if (['online', 'commands_pending', 'sync_pending'].includes(entry.state)) return target ? 'Not in this server yet' : 'Not found in your servers yet';
    return 'Connection status unavailable';
  }
  function render(data) {
    if (!data || !Array.isArray(data.guilds) || data.guilds.length > 200 || !data.stats || typeof data.stats !== 'object') throw new Error('Invalid scan');
    lastScan = data;
    if (picker) {
      var previous = serverSelect.value, signature = JSON.stringify(data.guilds);
      // Do not rebuild an open native server menu on every background poll.
      if (serverSelect.dataset.guilds !== signature) {
        serverSelect.textContent = '';
        var all = document.createElement('option'); all.value = ''; all.textContent = 'All your servers'; serverSelect.appendChild(all);
        data.guilds.forEach(function (guild) { var option = document.createElement('option'); option.value = guild.id; option.textContent = guild.name; serverSelect.appendChild(option); });
        if (Array.from(serverSelect.options).some(function (option) { return option.value === previous; })) serverSelect.value = previous;
        serverSelect.dataset.guilds = signature;
      }
      tell(data.needsDiscordGuilds ? 'Refresh your Discord server list to detect installed bots. You can still choose manually.' :
        !data.guilds.length ? 'No Discord servers found. Refresh after joining or creating a server.' :
        switchMode ? 'Choose the bot you want to use. Installed bots do not need another invite.' : 'Checking for a bot already in your server…');
    }
    var target = serverSelect ? serverSelect.value : '', installed = [];
    widgets.forEach(function (widget) {
      var id = widget.dataset.discordBot, entry = data.stats[id] || {}, matches = Array.isArray(entry.matches) ? entry.matches : [];
      var match = target ? matches.find(function (guild) { return guild.id === target; }) :
        matches.find(function (guild) { return guild.installed; }) || matches.find(function (guild) { return guild.available; }) || matches[0];
      setIdentity(widget, (target && match && match.identity) || entry.identity);
      var present = isInstalled(entry, match, data.needsDiscordGuilds);
      var out = widget.querySelector('.bot-status'); out.textContent = status(entry, match, target, data.needsDiscordGuilds); out.classList.toggle('ready', present);
      if (present) installed.push(id);
      if (picker) {
        widget.querySelector('.bot-invite').hidden = present;
        widget.querySelector('.bot-use').hidden = !present;
      }
    });
    if (!picker) return;
    updateInviteLinks();
    if (!data.needsDiscordGuilds && data.guilds.length && !installed.length) tell('Choose a bot to continue. Invite only if it is not already in your server.');
    if (installed.length > 1) tell('Multiple bots are already added. Choose one—no need to invite it again.');
    if (data.needsDiscordGuilds || selecting || stopped || Date.now() < retryAfter || (switchMode && !pendingInvite)) return;
    var wanted = pendingInvite && pendingInvite.server === target && installed.includes(pendingInvite.bot) ? pendingInvite.bot : null;
    if (!wanted && !pendingInvite && !switchMode) wanted = installed.includes(currentBot) ? currentBot : installed.length === 1 ? installed[0] : null;
    if (wanted) selectBot(wanted, true, target);
  }
  function unavailable() {
    lastScan = null;
    tell('Connection check unavailable. You can retry or choose a bot manually.', true);
    widgets.forEach(function (widget) { var out = widget.querySelector('.bot-status'); out.textContent = 'Connection check unavailable'; out.classList.remove('ready'); });
  }
  async function poll() {
    if (stopped || polling || document.hidden) return;
    clearTimeout(timer); polling = true; lastPoll = Date.now();
    try { var data = await request('/api/bot-stats'); if (!stopped) render(data); }
    catch (_) { if (!stopped) unavailable(); }
    finally { polling = false; if (!stopped) timer = setTimeout(poll, picker ? 5000 : 30000); }
  }
  function init() {
    picker = document.querySelector('[data-bot-picker]'); widgets = Array.from(document.querySelectorAll('[data-discord-bot]'));
    if (!widgets.length) return;
    widgets.forEach(function (widget) {
      var image = widget.querySelector('.bot-avatar');
      image.addEventListener('error', function () { image.dataset.failed = image.getAttribute('src'); image.hidden = true; widget.querySelector('.bot-avatar-placeholder').hidden = false; });
      if (image.hasAttribute('src') && image.complete && !image.naturalWidth) image.dispatchEvent(new Event('error'));
    });
    if (picker) {
      serverSelect = document.getElementById('scan-server'); note = document.getElementById('scan-note');
      currentBot = picker.dataset.currentBot; switchMode = picker.dataset.switchMode === '1';
      window.selectBot = selectBot;
      serverSelect.addEventListener('change', function () { pendingInvite = null; retryAfter = 0; if (lastScan) render(lastScan); });
      picker.querySelectorAll('.bot-invite').forEach(function (link) {
        link.addEventListener('click', function (event) {
          if (link.getAttribute('aria-disabled') === 'true' || selecting) { event.preventDefault(); return; }
          pendingInvite = {bot: link.closest('.bot-row').dataset.bot, server: serverSelect.value}; retryAfter = 0;
          tell('After Discord adds the bot, this picker will close automatically. No second invite is needed.');
        });
      });
    }
    document.addEventListener('visibilitychange', function () { if (!document.hidden && Date.now() - lastPoll > 1000) poll(); });
    window.addEventListener('focus', function () { if (Date.now() - lastPoll > 1000) poll(); });
    window.addEventListener('pagehide', function () { stopped = true; clearTimeout(timer); });
    window.addEventListener('pageshow', function (event) { if (event.persisted) { stopped = false; busy(false); poll(); } });
    poll();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once: true}); else init();
})();
