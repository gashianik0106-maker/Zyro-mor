/* Kingmor release cards + admin publisher. Messages are always plain text. */
(function () {
  'use strict';
  var mount = document.currentScript || document.querySelector('script[data-kingmor-changelog]');
  if (!mount) return;
  var base = new URL(mount.dataset.apiBase || location.origin, location.origin);
  var remote = base.origin !== location.origin;
  var viewer = mount.dataset.viewer || 'guest';
  var account = viewer !== 'guest' && !remote;
  var storageKey = 'kingmor:changelog:v1:' + viewer;
  var guestKey = 'kingmor:changelog:v1:guest', handoffKey = 'kingmor:changelog:handoff';
  var memory = Object.create(null), current = null, queued = null, previousFocus = null, polling = false, lastPoll = 0;
  var popup, history, editor, stopped = false, timer;
  function read(key) {
    try { var value = localStorage.getItem(key); if (value) return value; } catch (_) {}
    try { var fallback = sessionStorage.getItem(key); if (fallback) return fallback; } catch (_) {}
    return memory[key] || '';
  }
  function write(key, value) {
    memory[key] = value;
    try { localStorage.setItem(key, value); return; } catch (_) {}
    try { sessionStorage.setItem(key, value); } catch (_) {}
  }
  function remove(key) {
    delete memory[key];
    try { localStorage.removeItem(key); } catch (_) {}
    try { sessionStorage.removeItem(key); } catch (_) {}
  }
  function url(path) { return remote ? new URL(path, base).href : path; }
  async function request(path, options) {
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 8000);
    try {
      var response = await fetch(url(path), Object.assign({cache: 'no-store', credentials: remote ? 'omit' : 'same-origin', signal: controller.signal}, options));
      var data;
      try { data = await response.json(); } catch (_) { throw new Error('The server could not complete this request. Please try again.'); }
      if (!response.ok) throw new Error(data && typeof data.error === 'string' && data.error.length <= 240 ? data.error : 'Please try again.');
      return data;
    } finally { clearTimeout(timeout); }
  }
  function valid(entry) {
    return entry && /^[a-f0-9]{32}$/.test(entry.id) && typeof entry.title === 'string' && entry.title.length <= 80 &&
      typeof entry.message === 'string' && entry.message.length <= 6000 && typeof entry.version === 'string' && entry.version.length <= 32 &&
      Number.isFinite(Date.parse(entry.publishedAt));
  }
  function date(entry) { return new Date(entry.publishedAt).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC'}); }
  function seen(entry) {
    write(storageKey, entry.id);
    if (account) { write(guestKey, entry.id); if (read(handoffKey) === entry.id) remove(handoffKey); }
    else write(handoffKey, entry.id);
  }
  function close() {
    if (!popup) return;
    var restore = popup.contains(document.activeElement);
    popup.hidden = true; current = null;
    if (restore && previousFocus && previousFocus.isConnected) previousFocus.focus({preventScroll: true});
    if (queued) { var next = queued; queued = null; consider(next).catch(function () {}); }
  }
  function display(entry) {
    popup.querySelector('#changelog-popup-title').textContent = entry.title;
    popup.querySelector('#changelog-popup-message').textContent = entry.message;
    popup.querySelector('[data-changelog-popup-meta]').textContent = entry.version + ' · ' + date(entry);
    var link = popup.querySelector('[data-changelog-all]');
    var target = new URL(link.href); target.hash = 'update-' + entry.id; link.href = target.href;
    previousFocus = document.activeElement;
    current = entry.id; popup.hidden = false;
    // Non-modal: never move focus, lock scrolling, dim the site or trap a reader.
  }
  function renderHistory(entries) {
    if (!history || !Array.isArray(entries) || !entries.length || entries.length > 50 || !entries.every(valid)) return false;
    if (history.firstElementChild && history.firstElementChild.id === 'update-' + entries[0].id) return true;
    var fragment = document.createDocumentFragment();
    entries.forEach(function (entry, index) {
      var article = document.createElement('article'); article.className = 'changelog-entry'; article.id = 'update-' + entry.id;
      var marker = document.createElement('div'); marker.className = 'changelog-timeline-marker'; marker.setAttribute('aria-hidden', 'true'); marker.appendChild(document.createElement('span'));
      var meta = document.createElement('div'); meta.className = 'changelog-entry-meta';
      var version = document.createElement('span'); version.className = 'changelog-version'; version.textContent = entry.version;
      var time = document.createElement('time'); time.dateTime = entry.publishedAt; time.textContent = date(entry);
      meta.append(version, time);
      if (!index) { var latest = document.createElement('span'); latest.className = 'changelog-latest'; latest.textContent = 'LATEST'; meta.appendChild(latest); }
      var title = document.createElement('h2'); title.textContent = entry.title;
      var body = document.createElement('p'); body.className = 'changelog-entry-message'; body.textContent = entry.message;
      article.append(marker, meta, title, body); fragment.appendChild(article);
    });
    history.replaceChildren(fragment);
    return true;
  }
  function blockingDialog() {
    return Array.from(document.querySelectorAll('.modal-bg.show,dialog[open],[aria-modal="true"]')).some(function (element) {
      return !element.closest('[hidden],.modal-bg:not(.show)') && getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden';
    });
  }
  async function consider(data) {
    var entry = data.latest;
    if (!valid(entry) || !popup || stopped || document.hidden || blockingDialog()) return;
    if (current === entry.id) return;
    if (current) { queued = data; return; }
    var reading = !!history;
    var work = async function () {
      var localSeen = read(storageKey) === entry.id;
      if (account) {
        if (data.unseen === false) { seen(entry); return; }
        // A signed-out session must not be treated as a different guest viewer.
        if (data.unseen !== true) return;
        var handoff = read(handoffKey) === entry.id;
        var claim = await request('/api/changelog/seen', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Kingmor-Changelog': '1'}, body: JSON.stringify({revision: entry.id})});
        if (claim.stale) return;
        seen(entry);
        if (claim.claimed && !localSeen && !handoff && !reading) display(entry);
      } else if (!localSeen) {
        seen(entry);
        if (!reading) display(entry);
      }
    };
    // Web Locks coordinate simultaneous tabs on supporting browsers. Durable
    // server claims additionally serialize account readers across devices.
    if (navigator.locks && navigator.locks.request) await navigator.locks.request(storageKey, work);
    else await work();
  }
  async function poll() {
    if (polling || stopped) return;
    clearTimeout(timer);
    if (document.hidden) { timer = setTimeout(poll, 30000); return; }
    polling = true; lastPoll = Date.now();
    try {
      var data = await request('/api/changelog' + (history ? '' : '?latest=1'));
      if (!history || renderHistory(data.entries)) await consider(data);
    } catch (_) { /* Updates are optional; failure must never interrupt the app. */ }
    finally { polling = false; if (!stopped) timer = setTimeout(poll, 30000); }
  }
  function adminEditor(form) {
    var title = form.querySelector('#changelog-title'), version = form.querySelector('#changelog-version'), message = form.querySelector('#changelog-message');
    var status = form.querySelector('[role="status"]'), publish = form.querySelector('[type="submit"]'), reload = form.querySelector('[data-changelog-reload]');
    var revision = null, original = '', dirty = false, busy = false;
    function values() { return {title: title.value, version: version.value, message: message.value}; }
    function controls() {
      title.disabled = version.disabled = message.disabled = busy || !revision;
      reload.disabled = busy; publish.disabled = busy || !revision || !dirty;
    }
    function tell(text, error) { status.textContent = text; status.classList.toggle('is-error', !!error); }
    function preview() {
      var data = values(); dirty = JSON.stringify(data) !== original;
      form.querySelector('[data-changelog-count]').textContent = message.value.length.toLocaleString('en-US') + ' / 6,000';
      document.querySelector('[data-changelog-preview-title]').textContent = data.title || 'Your next update';
      document.querySelector('[data-changelog-preview-version]').textContent = data.version || 'New release';
      document.querySelector('[data-changelog-preview-message]').textContent = data.message || 'Your message will appear here. Keep it friendly, clear and to the point.';
      controls();
    }
    function fill(data) {
      if (!valid(data.entry) || !/^[a-f0-9]{32}$/.test(data.revision)) throw new Error('The saved update could not be loaded.');
      revision = data.revision; title.value = data.entry.title; version.value = data.entry.version; message.value = data.entry.message;
      original = JSON.stringify(values()); preview();
    }
    async function load() {
      if (busy || (dirty && !confirm('Discard this unsaved changelog draft and reload the saved update?'))) return;
      busy = true; controls(); tell('Loading the latest update…');
      try { fill(await request('/api/admin/changelog')); tell('Ready. Edit the message, then publish when you’re happy with it.'); }
      catch (_) { tell('The changelog could not be loaded. Your draft was kept. Try Reload saved.', true); }
      finally { busy = false; controls(); }
    }
    form.addEventListener('input', preview);
    reload.addEventListener('click', load);
    form.addEventListener('submit', async function (event) {
      event.preventDefault(); if (busy || !revision || !dirty) return;
      var data = values();
      if (!data.title.trim() || !data.version.trim() || !data.message.trim()) return tell('Add a title, version and message first.', true);
      if (new TextEncoder().encode(data.message).length > 12000) return tell('Message is limited to 12 KB. Please shorten it.', true);
      busy = true; controls(); tell('Publishing your update…');
      try {
        var saved = await request('/api/admin/changelog', {method: 'POST', headers: {'Content-Type': 'application/json', 'X-Kingmor-Admin': '1'}, body: JSON.stringify(Object.assign({revision: revision}, data))});
        fill(saved); tell('Published. Readers will see this update once; open tabs check within 30 seconds.');
      } catch (error) { tell(error.message || 'Not published. Your draft was kept. Please try again.', true); }
      finally { busy = false; controls(); }
    });
    window.addEventListener('beforeunload', function (event) { if (dirty) { event.preventDefault(); event.returnValue = ''; } });
    load();
  }
  function init() {
    popup = document.getElementById('changelog-popup'); history = document.querySelector('.changelog-feed'); editor = document.querySelector('[data-changelog-editor]');
    if (editor) adminEditor(editor);
    if (mount.dataset.popup !== '1') return;
    popup.querySelectorAll('[data-changelog-close]').forEach(function (button) { button.addEventListener('click', close); });
    popup.querySelector('[data-changelog-all]').addEventListener('click', close);
    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && current && !blockingDialog()) close();
    });
    window.addEventListener('storage', function (event) { if (event.key === storageKey && current === event.newValue) close(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden && Date.now() - lastPoll > 2000) poll(); });
    window.addEventListener('focus', function () { if (Date.now() - lastPoll > 2000) poll(); });
    window.addEventListener('pagehide', function () { stopped = true; clearTimeout(timer); });
    window.addEventListener('pageshow', function (event) { if (event.persisted) { stopped = false; close(); poll(); } });
    poll();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, {once: true}); else init();
})();
