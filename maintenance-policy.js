'use strict';
const crypto = require('node:crypto');
const VERSION = 1;
const DEFAULT_MESSAGE = 'Kingmor is under maintenance. Please try again later.';
const message = value => typeof value === 'string' ? value.slice(0, 500) : '';
function normalize(value) {
  const settings = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  // Old releases ignored this flag. Never reactivate a forgotten legacy true
  // merely by deploying the restored control; an admin must explicitly save it.
  return {...settings, maintenance: settings.maintenanceControlVersion === VERSION && settings.maintenance === true,
    maintenanceMessage: message(settings.maintenanceMessage)};
}
function revision(value) {
  return crypto.createHash('sha256').update(JSON.stringify({version: value?.maintenanceControlVersion || 0,
    enabled: value?.maintenance === true, message: message(value?.maintenanceMessage)})).digest('hex');
}
function adminView(value) { return {...normalize(value), revision: revision(value)}; }
function publicView(value) {
  const settings = normalize(value);
  return {maintenance: settings.maintenance, message: settings.maintenance ? settings.maintenanceMessage || DEFAULT_MESSAGE : ''};
}
function valid(input) {
  return input && typeof input === 'object' && !Array.isArray(input) &&
    Object.keys(input).every(key => ['maintenance', 'maintenanceMessage', 'revision'].includes(key)) &&
    typeof input.maintenance === 'boolean' && typeof input.maintenanceMessage === 'string' && input.maintenanceMessage.length <= 500 &&
    typeof input.revision === 'string' && /^[a-f0-9]{64}$/.test(input.revision);
}
module.exports = {VERSION, DEFAULT_MESSAGE, normalize, adminView, publicView, revision, valid};
