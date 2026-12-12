'use strict';
// Premium key sharing with owner verification.
//
// A key owner can reserve a premium key for one Discord account. The key can
// only be activated by that account, and only after the owner verifies the
// claim — so a leaked key string is useless to anyone else. Every blocked
// attempt is reported back to the owner in the Profile tab.
//
// This module is pure: no disk, no database, no Express. server.js owns the
// storage and passes records in and out, and the tests can drive every
// transition without booting the app.

const KEY_PATTERN = /^KINGMOR-[0-9A-F]{6}-[0-9A-F]{6}-[0-9A-F]{6}$/;
const ID_PATTERN = /^[0-9]{5,22}$/;

const STATUS = Object.freeze({
  OFFERED: 'offered',   // owner reserved the key for a target, target has not answered
  CLAIMED: 'claimed',   // target asked for it, waiting for owner verification
  APPROVED: 'approved', // owner verified, target may activate
  REDEEMED: 'redeemed', // activated by the target
  DECLINED: 'declined', // owner refused the claim
  CANCELLED: 'cancelled', // owner withdrew the offer
});

const OPEN_STATUSES = Object.freeze([STATUS.OFFERED, STATUS.CLAIMED, STATUS.APPROVED]);
const MAX_SHARES = 5000;
const MAX_ATTEMPTS_KEPT = 25;
const MAX_NOTE = 160;
const TERMINAL_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const isOpen = (share) => !!share && OPEN_STATUSES.includes(share.status);

function normalizeKey(value) {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

function isValidKey(value) {
  return KEY_PATTERN.test(normalizeKey(value));
}

function isValidUserId(value) {
  return typeof value === 'string' && ID_PATTERN.test(value);
}

/** Trimmed, control-character-free display name. */
function cleanName(value, fallback = 'A user') {
  const text = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return text ? text.slice(0, 40) : fallback;
}

function cleanNote(value) {
  const text = String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return text ? text.slice(0, MAX_NOTE) : '';
}

/** The open share occupying a key, if any. One key can only be reserved once. */
function blockingShare(shares, key) {
  const wanted = normalizeKey(key);
  return (Array.isArray(shares) ? shares : []).find((share) => share && share.key === wanted && isOpen(share)) || null;
}

/**
 * Validates and builds a new share record.
 * Returns { ok: true, share } or { ok: false, error }.
 */
function createShare(input = {}, { now = Date.now() } = {}) {
  const key = normalizeKey(input.key);
  const ownerId = String(input.ownerId == null ? '' : input.ownerId);
  const targetId = String(input.targetId == null ? '' : input.targetId);
  if (!isValidKey(key)) return { ok: false, error: 'That is not a valid premium key.' };
  if (!isValidUserId(ownerId)) return { ok: false, error: 'Invalid owner account.' };
  if (!isValidUserId(targetId)) return { ok: false, error: 'Enter the Discord ID of the person receiving the key.' };
  if (ownerId === targetId) return { ok: false, error: 'You cannot share a key with yourself.' };
  return {
    ok: true,
    share: {
      id: input.id || `share_${ownerId}_${now.toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
      key,
      ownerId,
      ownerName: cleanName(input.ownerName, 'Owner'),
      targetId,
      targetName: cleanName(input.targetName, 'Discord user'),
      note: cleanNote(input.note),
      status: STATUS.OFFERED,
      createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
      claimedAt: null,
      approvedAt: null,
      redeemedAt: null,
      attempts: [],
    },
  };
}

const ACTOR = Object.freeze({ OWNER: 'owner', TARGET: 'target' });

const ACTIONS = Object.freeze({
  claim: { by: ACTOR.TARGET, from: [STATUS.OFFERED], to: STATUS.CLAIMED },
  approve: { by: ACTOR.OWNER, from: [STATUS.CLAIMED], to: STATUS.APPROVED },
  decline: { by: ACTOR.OWNER, from: [STATUS.CLAIMED], to: STATUS.DECLINED },
  cancel: { by: ACTOR.OWNER, from: OPEN_STATUSES, to: STATUS.CANCELLED },
  redeem: { by: ACTOR.TARGET, from: [STATUS.APPROVED], to: STATUS.REDEEMED },
});

function actorId(share, role) {
  return role === ACTOR.OWNER ? share.ownerId : share.targetId;
}

/**
 * Applies one action to a share. Never mutates the input.
 * Returns { ok: true, share } or { ok: false, code, error, status? }.
 */
function transition(share, action, { userId, now = Date.now(), note } = {}) {
  const rule = ACTIONS[action];
  if (!share || typeof share !== 'object') return { ok: false, code: 'NOT_FOUND', error: 'Share not found.' };
  if (!rule) return { ok: false, code: 'UNKNOWN_ACTION', error: 'Unknown action.' };
  const actor = String(userId == null ? '' : userId);
  if (actor !== actorId(share, rule.by)) {
    return { ok: false, code: 'NOT_ALLOWED', error: rule.by === ACTOR.OWNER ? 'Only the key owner can do that.' : 'Only the receiver can do that.' };
  }
  if (!rule.from.includes(share.status)) {
    return { ok: false, code: 'BAD_STATE', error: `That is not possible while the share is ${share.status}.`, status: share.status };
  }
  const stamp = new Date(now).toISOString();
  const next = { ...share, status: rule.to, updatedAt: stamp };
  if (action === 'claim') next.claimedAt = stamp;
  if (action === 'approve') next.approvedAt = stamp;
  if (action === 'redeem') next.redeemedAt = stamp;
  if (note != null) next.note = cleanNote(note) || share.note;
  return { ok: true, share: next };
}

/**
 * Decides whether a redeem attempt may proceed.
 * Returns { allow, code, share }: code is 'RESERVED' when the key belongs to
 * someone else, 'PENDING' while the owner has not verified the claim.
 */
function canRedeem(shares, { key, userId } = {}) {
  const share = blockingShare(shares, key);
  if (!share) return { allow: true, code: null, share: null };
  const actor = String(userId == null ? '' : userId);
  if (share.targetId !== actor) return { allow: false, code: 'RESERVED', share };
  if (share.status !== STATUS.APPROVED) return { allow: false, code: 'PENDING', share };
  return { allow: true, code: null, share };
}

/** Returns a copy with the blocked attempt appended (bounded, newest last). */
function withAttempt(share, { userId, at = Date.now() } = {}) {
  const attempts = Array.isArray(share.attempts) ? share.attempts.slice() : [];
  attempts.push({ by: String(userId == null ? '' : userId), at: new Date(at).toISOString() });
  while (attempts.length > MAX_ATTEMPTS_KEPT) attempts.shift();
  return { ...share, attempts, lastAttemptAt: new Date(at).toISOString() };
}

/** Replaces one share in a list by id. Returns the next list. */
function replaceShare(shares, nextShare) {
  const list = Array.isArray(shares) ? shares.slice() : [];
  const index = list.findIndex((share) => share && share.id === nextShare.id);
  if (index >= 0) list[index] = nextShare;
  return list;
}

function findShare(shares, id) {
  return (Array.isArray(shares) ? shares : []).find((share) => share && share.id === String(id)) || null;
}

/** Drops resolved shares past their retention window and enforces the cap. */
function pruneShares(shares, { now = Date.now() } = {}) {
  const list = (Array.isArray(shares) ? shares : []).filter((share) => {
    if (!share || !isValidKey(share.key)) return false;
    if (isOpen(share)) return true;
    const at = Date.parse(share.updatedAt || share.createdAt || '');
    return !Number.isFinite(at) || now - at < TERMINAL_TTL_MS;
  });
  return list.length > MAX_SHARES ? list.slice(list.length - MAX_SHARES) : list;
}

/** Counters for the profile page. */
function summarize(shares, userId) {
  const me = String(userId == null ? '' : userId);
  const out = { sent: 0, received: 0, pendingOwner: 0, pendingTarget: 0, active: 0, redeemed: 0, blocked: 0 };
  for (const share of Array.isArray(shares) ? shares : []) {
    if (!share) continue;
    const owner = share.ownerId === me;
    const target = share.targetId === me;
    if (!owner && !target) continue;
    if (owner) out.sent++;
    if (target) out.received++;
    if (owner && share.status === STATUS.CLAIMED) out.pendingOwner++;
    if (target && share.status === STATUS.OFFERED) out.pendingTarget++;
    if (isOpen(share)) out.active++;
    if (share.status === STATUS.REDEEMED) out.redeemed++;
    if (Array.isArray(share.attempts) && share.attempts.length) out.blocked++;
  }
  return out;
}

/**
 * Notification payloads for an event. server.js turns these into stored
 * notifications; keeping them pure keeps the copy testable.
 * Returns an array of { userId, type, title, body }.
 */
function notificationsFor(action, share, { actorName } = {}) {
  if (!share) return [];
  const owner = share.ownerId;
  const target = share.targetId;
  const who = cleanName(actorName, 'Someone');
  const label = share.note ? ` (${share.note})` : '';
  switch (action) {
    case 'offer':
      return [{
        userId: target,
        type: 'share_offer',
        title: 'A premium key was reserved for you',
        body: `${cleanName(share.ownerName, 'A key owner')} reserved a ${share.key.slice(-6)} key for your account${label}. Open Profile to request it — nothing activates until the owner verifies you.`,
      }];
    case 'claim':
      return [
        {
          userId: owner,
          type: 'share_claim',
          title: 'Verify a key claim',
          body: `${who} (${target}) asked for the key you reserved${label}. Verify it in Profile to let them activate it.`,
        },
        { userId: target, type: 'share_claimed', title: 'Claim sent', body: 'Waiting for the key owner to verify you. You will be notified here.' },
      ];
    case 'approve':
      return [
        { userId: target, type: 'share_approved', title: 'Verified by the owner', body: 'Press Activate in Profile to redeem your premium key.' },
        { userId: owner, type: 'share_approved_owner', title: 'Key released', body: `${cleanName(share.targetName, 'The receiver')} can now activate the key they claimed.` },
      ];
    case 'decline':
      return [{ userId: target, type: 'share_declined', title: 'Claim declined', body: 'The key owner did not verify this claim. The key stays with them.' }];
    case 'cancel':
      return [{ userId: target, type: 'share_cancelled', title: 'Reserved key withdrawn', body: 'The key owner withdrew the key that was reserved for you.' }];
    case 'redeem':
      return [{ userId: owner, type: 'share_redeemed', title: 'Key activated', body: `${cleanName(share.targetName, 'The receiver')} activated the key you shared.` }];
    case 'blocked': {
      const last = Array.isArray(share.attempts) && share.attempts.length ? share.attempts[share.attempts.length - 1] : null;
      return [{
        userId: owner,
        type: 'share_blocked',
        title: 'Someone tried to use your reserved key',
        body: `Account ${last ? last.by : 'unknown'} tried to redeem the key reserved for ${cleanName(share.targetName, 'your receiver')}. The attempt was blocked.`,
      }];
    }
    default:
      return [];
  }
}

module.exports = {
  KEY_PATTERN,
  ID_PATTERN,
  STATUS,
  OPEN_STATUSES,
  MAX_SHARES,
  MAX_NOTE,
  MAX_ATTEMPTS_KEPT,
  isOpen,
  isValidKey,
  isValidUserId,
  normalizeKey,
  cleanName,
  cleanNote,
  blockingShare,
  createShare,
  transition,
  canRedeem,
  withAttempt,
  replaceShare,
  findShare,
  pruneShares,
  summarize,
  notificationsFor,
};
