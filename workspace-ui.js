/* Account-scoped display preferences. This never changes Discord profiles. */
(function () {
  'use strict';
  var script = document.querySelector('[data-workspace-ui]'), viewer = script ? script.dataset.viewer : 'guest';
  var storageKey = 'kingmor-ui-v2:' + viewer, language = 'en', theme = 'blue', darkMode = false;
  var colors = {
    blue: ['#1769e8', '#edf4ff', '#83b9ff', '#142d4c'], violet: ['#6d42df', '#f1ecff', '#b49aff', '#322356'],
    green: ['#08775a', '#e5f6ee', '#61d5ae', '#11372e'], rose: ['#b43567', '#ffedf3', '#ff8bb7', '#3c1d30'],
    orange: ['#a4520b', '#fff2e3', '#ffc078', '#3f2a17'], cyan: ['#08758a', '#e6f7fa', '#61d9e9', '#103740'],
    red: ['#ba3543', '#ffedef', '#ff8791', '#411d24'], graphite: ['#3e4b60', '#eef1f5', '#b0bfd6', '#25354d']
  };
  var languages = ['en', 'ar', 'id', 'es', 'ms', 'pt-BR', 'pl', 'fr', 'de', 'ja', 'ko', 'tr'];
  var revision = 0, writing = Promise.resolve(), confirmed = {theme: theme, language: language, darkMode: darkMode};
  function t(key) { return window.KingmorI18n ? window.KingmorI18n.translate(language, key) : key; }
  window.kingmorT = t;
  function apply(value) {
    theme = Object.prototype.hasOwnProperty.call(colors, value.theme) ? value.theme : 'blue';
    language = languages.includes(value.language) ? value.language : 'en';
    darkMode = value.darkMode === true;
    var html = document.documentElement; html.dataset.theme = theme; html.dataset.mode = darkMode ? 'dark' : 'light'; html.lang = language; html.dir = language === 'ar' ? 'rtl' : 'ltr';
    html.style.setProperty('--accent', colors[theme][darkMode ? 2 : 0]);
    html.style.setProperty('--tint', colors[theme][darkMode ? 3 : 1]);
    html.style.setProperty('--accent-base', colors[theme][0]);
    document.querySelectorAll('[data-i18n]').forEach(function (node) { node.textContent = t(node.dataset.i18n); });
    document.querySelectorAll('[data-i18n-placeholder]').forEach(function (node) { node.placeholder = t(node.dataset.i18nPlaceholder); });
    document.querySelectorAll('[data-language-select]').forEach(function (select) { select.value = language; });
    document.querySelectorAll('[data-theme-choice]').forEach(function (button) { button.setAttribute('aria-pressed', String(button.dataset.themeChoice === theme)); });
    document.querySelectorAll('[data-dark-mode]').forEach(function (input) { input.checked = darkMode; });
    try { localStorage.setItem(storageKey, JSON.stringify({theme: theme, language: language, darkMode: darkMode})); } catch (_) {}
    document.dispatchEvent(new CustomEvent('kingmor:language', {detail: {language: language, darkMode: darkMode}}));
  }
  async function request(method, body) {
    var controller = new AbortController(), timeout = setTimeout(function () { controller.abort(); }, 8000);
    try {
      var response = await fetch('/api/workspace/preferences', {method: method, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        headers: {'Content-Type': 'application/json', 'X-Kingmor-Workspace': '1'}, body: body ? JSON.stringify(body) : undefined});
      var data = await response.json(); if (!response.ok) throw Error('Display preferences could not be saved. Please try again.'); return data;
    } finally { clearTimeout(timeout); }
  }
  function change(value) {
    var previous = {theme: theme, language: language, darkMode: darkMode}, next = Object.assign({}, previous, value), turn = ++revision;
    apply(next);
    var status = document.querySelector('[data-preferences-status]');
    if (viewer === 'guest') return;
    if (status) status.textContent = 'Saving display preferences…';
    writing = writing.then(async function () {
      try { var saved = await request('PUT', next); confirmed = {theme: saved.theme, language: saved.language, darkMode: saved.darkMode === true}; if (status && turn === revision) status.textContent = 'Display preferences saved.'; }
      catch (error) { if (turn === revision) { apply(confirmed); if (status) status.textContent = error.message; else if (window.toast) toast(error.message, 'err'); } }
    });
  }
  try { apply(JSON.parse(localStorage.getItem(storageKey) || '{}')); } catch (_) { apply({}); }
  confirmed = {theme: theme, language: language, darkMode: darkMode};
  document.querySelectorAll('[data-language-select]').forEach(function (select) { select.addEventListener('change', function () { change({language: select.value}); }); });
  document.querySelectorAll('[data-theme-choice]').forEach(function (button) { button.addEventListener('click', function () { change({theme: button.dataset.themeChoice}); }); });
  document.querySelectorAll('[data-dark-mode]').forEach(function (input) { input.addEventListener('change', function () { change({darkMode: input.checked}); }); });
  var workspaceMenu = document.querySelector('[data-workspace-menu]');
  if (workspaceMenu) {
    var menuScrim = workspaceMenu.querySelector('[data-menu-close]');
    if (menuScrim) menuScrim.addEventListener('click', function () { workspaceMenu.open = false; });
    workspaceMenu.addEventListener('click', function (event) { if (event.target.closest('a')) workspaceMenu.open = false; });
    document.addEventListener('keydown', function (event) { if (event.key === 'Escape') workspaceMenu.open = false; });
  }
  if (viewer !== 'guest') {
    var before = revision;
    request('GET').then(function (data) { confirmed = {theme: data.theme, language: data.language, darkMode: data.darkMode === true}; if (before === revision) apply(data); }).catch(function () { /* Keep cached local display, never affect login/access. */ });
  }
})();

