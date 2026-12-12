'use strict';
// Dashboard script transfer: owner types a Kingmor username, waits 5 seconds,
// then confirms. Pure helpers — server.js owns persistence and auth.

const CONFIRM_DELAY_MS = 5000;
const USERNAME_PATTERN = /^[a-zA-Z0-9._-]{2,32}$/;

function isValidUsername(value) {
  return typeof value === 'string' && USERNAME_PATTERN.test(value.trim());
}

function normalizeUsername(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}

/**
 * Build a pending transfer record. The client must wait CONFIRM_DELAY_MS
 * before enabling the final Confirm action.
 */
function createPendingTransfer({
  scriptId,
  fromUserId,
  toUsername,
  now = Date.now(),
} = {}) {
  const target = normalizeUsername(toUsername);
  if (!scriptId) return { ok: false, error: 'Script is required.' };
  if (!fromUserId) return { ok: false, error: 'Owner account is required.' };
  if (!isValidUsername(target)) {
    return { ok: false, error: 'Enter a valid Kingmor username (2–32 characters).' };
  }
  return {
    ok: true,
    transfer: {
      id: `xfer_${fromUserId}_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      scriptId: String(scriptId),
      fromUserId: String(fromUserId),
      toUsername: target,
      createdAt: new Date(now).toISOString(),
      confirmAfter: new Date(now + CONFIRM_DELAY_MS).toISOString(),
      status: 'pending',
    },
  };
}

function canConfirm(transfer, { now = Date.now() } = {}) {
  if (!transfer || transfer.status !== 'pending') {
    return { ok: false, error: 'This transfer is no longer pending.' };
  }
  const after = Date.parse(transfer.confirmAfter || '');
  if (!Number.isFinite(after) || now < after) {
    const waitMs = Number.isFinite(after) ? Math.max(0, after - now) : CONFIRM_DELAY_MS;
    return {
      ok: false,
      error: `Wait ${Math.ceil(waitMs / 1000)} more second(s) before confirming.`,
      waitMs,
    };
  }
  return { ok: true };
}

const WARNING =
  'Transfer is permanent. The recipient will own this script. You will lose edit access unless they transfer it back.';

module.exports = {
  CONFIRM_DELAY_MS,
  USERNAME_PATTERN,
  WARNING,
  isValidUsername,
  normalizeUsername,
  createPendingTransfer,
  canConfirm,
};
