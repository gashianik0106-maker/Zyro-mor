'use strict';

// System/error/plan embeds use the purple default. Profiles and new panels
// share balanced, more visible rainbow tones instead of near-black shades.
const EMBED_COLOR = 0xa855f7;
const EMBED_HEX = '#a855f7';
// Product color names, search aliases and labels stay English-only. Legacy
// hex/name inputs keep the same hue; saved profiles need no bulk rewrite/reset.
const PROFILE_COLORS = Object.freeze([
  {name: 'Red', hex: '#ef4444', legacyHex: '#7f1d1d', aliases: ['red', 'dark red', 'maroon']},
  {name: 'Orange', hex: '#f97316', legacyHex: '#7c2d12', aliases: ['orange', 'dark orange']},
  {name: 'Yellow', hex: '#eab308', legacyHex: '#713f12', aliases: ['yellow', 'dark yellow']},
  {name: 'Green', hex: '#22c55e', legacyHex: '#14532d', aliases: ['green', 'dark green']},
  {name: 'Blue', hex: '#3b82f6', legacyHex: '#1e3a8a', aliases: ['blue', 'dark blue', 'navy', 'navy blue']},
  {name: 'Indigo', hex: '#6366f1', legacyHex: '#312e81', aliases: ['indigo', 'dark indigo']},
  {name: 'Violet', hex: '#8b5cf6', legacyHex: '#4c1d95', aliases: ['violet', 'dark violet']},
  {name: 'Purple', hex: EMBED_HEX, legacyHex: '#2e1065', aliases: ['purple', 'dark purple']},
].map(color => Object.freeze({...color, aliases: Object.freeze(color.aliases)})));
const DEFAULT_PROFILE_COLOR = PROFILE_COLORS.find(color => color.hex === EMBED_HEX);

function normalized(value) {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, ' ');
}
function validInput(value) {
  return typeof value === 'string' && value.length <= 64 && !/[\u0000-\u001f\u007f]/.test(value);
}
function colorNames(color) {
  return [color.hex, color.legacyHex, color.name, ...color.aliases].filter(Boolean);
}

// Both the bot and internal API canonicalize current and legacy inputs to the
// same current palette hex. Unlisted custom colors are never accepted.
function resolveProfileColor(value) {
  if (!validInput(value)) return null;
  const query = normalized(value);
  return PROFILE_COLORS.find(color => colorNames(color).some(name => normalized(name) === query)) || null;
}

// Autocomplete is local and available in DMs without script/manager authority.
function profileColorChoices(value = '') {
  if (!validInput(value)) return [];
  const tokens = normalized(value).split(' ').filter(Boolean);
  return PROFILE_COLORS.filter(color => {
    const names = normalized(colorNames(color).join(' '));
    return tokens.every(token => names.includes(token));
  }).slice(0, 25).map(color => ({name: color.name, value: color.hex}));
}

module.exports = {EMBED_COLOR, EMBED_HEX, PROFILE_COLORS, DEFAULT_PROFILE_COLOR, resolveProfileColor, profileColorChoices};
