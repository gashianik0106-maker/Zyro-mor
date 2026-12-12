'use strict';
// Builds the "key activity" feed shown on the Profile tab.
//
// The feed is derived, never stored: keys and share records already carry the
// timestamps (createdAt / redeemedAt / claimedAt / approvedAt / attempts), so
// one pure function can turn them into a readable history for one account.

const MAX_EVENTS = 100;

function suffixOf(key) {
  return String(key == null ? '' : key).slice(-6);
}

function planWord(plan) {
  const value = String(plan == null ? '' : plan).toLowerCase();
  if (value === 'ultra') return 'Ultra';
  if (value === 'trial') return 'Trial';
  return 'Premium';
}

function buildTimeline({ keys = [], shares = [], userId, limit = 20 } = {}) {
  const me = String(userId == null ? '' : userId);
  const events = [];

  const add = (at, event) => {
    const stamp = Date.parse(at || '');
    if (!Number.isFinite(stamp)) return;
    events.push({ ...event, at: new Date(stamp).toISOString(), _ts: stamp });
  };

  for (const key of Array.isArray(keys) ? keys : []) {
    if (!key || typeof key.key !== 'string') continue;
    const createdByMe = String(key.createdBy || '') === me;
    const activatedByMe = String(key.redeemedBy || '') === me;
    if (!createdByMe && !activatedByMe) continue;

    if (createdByMe && key.createdAt) {
      add(key.createdAt, {
        type: 'key_created',
        tone: 'muted',
        title: 'Key created',
        detail: `${planWord(key.plan)} · ends in ${suffixOf(key.key)}`,
      });
    }
    if (activatedByMe && key.redeemedAt) {
      add(key.redeemedAt, {
        type: 'key_activated',
        tone: 'good',
        title: 'Key activated on your account',
        detail: `${planWord(key.plan)} · ends in ${suffixOf(key.key)}`,
      });
    } else if (createdByMe && key.redeemedBy && key.redeemedAt) {
      add(key.redeemedAt, {
        type: 'key_used_elsewhere',
        tone: 'muted',
        title: 'Key activated by another account',
        detail: `ends in ${suffixOf(key.key)}`,
      });
    }
  }

  for (const share of Array.isArray(shares) ? shares : []) {
    if (!share || typeof share.key !== 'string') continue;
    const isOwner = share.ownerId === me;
    const isTarget = share.targetId === me;
    if (!isOwner && !isTarget) continue;
    const who = String(isTarget ? share.ownerName || 'the owner' : share.targetName || 'the receiver');

    add(share.createdAt, {
      type: 'share_offered',
      tone: 'muted',
      title: isOwner ? 'Key reserved' : 'Key reserved for you',
      detail: `${suffixOf(share.key)} → ${who}`,
    });
    if (share.claimedAt) {
      add(share.claimedAt, {
        type: 'share_claimed',
        tone: 'warn',
        title: isOwner ? 'Receiver requested access' : 'You requested access',
        detail: `${suffixOf(share.key)} · waiting for verification`,
      });
    }
    if (share.approvedAt) {
      add(share.approvedAt, {
        type: 'share_approved',
        tone: 'good',
        title: isOwner ? 'You verified the claim' : 'Owner verified you',
        detail: suffixOf(share.key),
      });
    }
    if (share.redeemedAt) {
      add(share.redeemedAt, {
        type: 'share_redeemed',
        tone: 'good',
        title: isOwner ? 'Shared key activated' : 'You activated the shared key',
        detail: `${suffixOf(share.key)} → ${who}`,
      });
    }
    if (share.status === 'declined' || share.status === 'cancelled') {
      add(share.updatedAt, {
        type: share.status,
        tone: 'muted',
        title: share.status === 'declined' ? 'Claim declined' : 'Reservation withdrawn',
        detail: suffixOf(share.key),
      });
    }
    const attempts = Array.isArray(share.attempts) ? share.attempts : [];
    if (attempts.length) {
      const last = attempts[attempts.length - 1];
      add(last && last.at, {
        type: 'share_blocked',
        tone: 'warn',
        title: `${attempts.length} blocked attempt${attempts.length === 1 ? '' : 's'} on a reserved key`,
        detail: `ends in ${suffixOf(share.key)}`,
      });
    }
  }

  events.sort((a, b) => b._ts - a._ts);
  return events.slice(0, Math.min(Number(limit) || 20, MAX_EVENTS)).map(({ _ts, ...event }) => event);
}

module.exports = { buildTimeline, suffixOf, planWord, MAX_EVENTS };
