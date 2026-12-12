'use strict';
// Mobile View: send script source without code fences for easier mobile copy.

const { ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const CUSTOM_ID_PREFIX = 'km_mobile_view:';

function mobileViewButton(scriptId) {
  const id = String(scriptId || '').slice(0, 80);
  return new ButtonBuilder()
    .setCustomId(`${CUSTOM_ID_PREFIX}${id}`)
    .setLabel('Mobile View')
    .setEmoji('📱')
    .setStyle(ButtonStyle.Secondary);
}

function mobileViewRow(scriptId) {
  return new ActionRowBuilder().addComponents(mobileViewButton(scriptId));
}

function isMobileViewId(customId) {
  return typeof customId === 'string' && customId.startsWith(CUSTOM_ID_PREFIX);
}

function scriptIdFromCustomId(customId) {
  if (!isMobileViewId(customId)) return null;
  return customId.slice(CUSTOM_ID_PREFIX.length) || null;
}

/** Strip surrounding markdown code fences so mobile users can copy cleanly. */
function stripCodeFences(text) {
  let body = String(text == null ? '' : text);
  body = body.replace(/^```[a-zA-Z0-9_-]*\r?\n?/, '');
  body = body.replace(/\r?\n?```\s*$/, '');
  return body;
}

module.exports = {
  CUSTOM_ID_PREFIX,
  mobileViewButton,
  mobileViewRow,
  isMobileViewId,
  scriptIdFromCustomId,
  stripCodeFences,
};
