'use strict';
// Plan lifecycle rules that both the web app and the tests need:
// trial keys, plan ranking when two keys collide, and renewal reminders.
//
// Pure on purpose — no disk, no database, no clock access beyond the `now`
// argument — so every rule below can be asserted directly.

// Super Premium is the top unlimited tier. Ultra is intentionally capped.
const RANK = Object.freeze({
  free: 0,
  trial: 1,
  premium: 2,
  ultra: 3,
  super_premium: 4,
  'super-premium': 4,
  superpremium: 4,
});

const TRIAL_DAYS = 7;
const TRIAL_MAX_MS = TRIAL_DAYS * 24 * 60 * 60 * 1000;
/** A trial unlocks paid features but keeps the free counters. */
const TRIAL_LIMITS = Object.freeze({ scripts: 3, panels: 5, obf: 5 });

/** Published plan ceilings used by the dashboard and API. */
const PLAN_LIMITS = Object.freeze({
  free: Object.freeze({ scripts: 3, panels: 5, obf: 5 }),
  trial: Object.freeze({ scripts: 3, panels: 5, obf: 5 }),
  premium: Object.freeze({ scripts: 10, panels: 15, obf: 15 }),
  // Nerf: Ultra is no longer unlimited.
  ultra: Object.freeze({ scripts: 20, panels: 30, obf: 30 }),
  // New top tier — everything unlimited.
  super_premium: Object.freeze({ scripts: Infinity, panels: Infinity, obf: Infinity }),
});

const DAY_MS = 24 * 60 * 60 * 1000;

/** Normalize any stored plan string into a canonical plan id. */
function normalizePlan(value) {
  const raw = String(value == null ? '' : value).toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (raw === 'super_premium' || raw === 'superpremium') return 'super_premium';
  if (['ultra','ultra_premium','ultrapremium'].includes(raw)) return 'ultra';
  if (raw === 'trial') return 'trial';
  if (raw === 'free') return 'free';
  return raw === 'premium' ? 'premium' : 'free';
}

/** Stored paid entitlements win over an admin's default tier. Reads never upgrade accounts. */
function activeEntry(store, userId, {admin = false, now = Date.now()} = {}) {
  const entry = store && typeof store === 'object' && !Array.isArray(store) ? store[String(userId)] : null;
  if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
    const plan = normalizePlan(entry.plan || 'premium');
    const expiry = entry.expiry == null ? null : Date.parse(entry.expiry);
    if (plan !== 'free' && (expiry === null || Number.isFinite(expiry) && expiry > now)) return {...entry, plan};
  }
  return admin ? {plan:'super_premium',expiry:null,permanent:true} : null;
}

function rank(plan) {
  const value = normalizePlan(plan);
  return Object.prototype.hasOwnProperty.call(RANK, value) ? RANK[value] : 0;
}

function limitsFor(plan) {
  const id = normalizePlan(plan);
  return PLAN_LIMITS[id] || PLAN_LIMITS.free;
}

/**
 * Keep the better of two plans. Super Premium always wins; Ultra beats Premium;
 * redeeming a lower plan never downgrades an active higher one.
 */
function resolvePlan(currentPlan, incomingPlan) {
  const current = normalizePlan(currentPlan);
  const incoming = normalizePlan(incomingPlan);
  return rank(incoming) > rank(current) ? incoming : current;
}

/** Trial keys are always short: an explicit lifetime or 30d is capped at 7d. */
function trialDuration(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return TRIAL_MAX_MS;
  return Math.min(value, TRIAL_MAX_MS);
}

/** One free trial per account, tracked on the stored plan entry. */
function canActivateTrial(entry) {
  if (entry && entry.trialUsed) {
    return { ok: false, reason: 'This account already used its free trial. Ask staff for a paid key.' };
  }
  return { ok: true, reason: null };
}

/**
 * Which reminder (if any) is due for an expiry date.
 * Stages escalate: 7d -> 3d -> 1d -> expired, each delivered once.
 */
function renewalStage(expiry, now = Date.now()) {
  if (!expiry) return { stage: null, daysLeft: null };
  const at = Date.parse(expiry);
  if (!Number.isFinite(at)) return { stage: null, daysLeft: null };
  const daysLeft = Math.ceil((at - now) / DAY_MS);
  if (daysLeft < 0) return { stage: 'expired', daysLeft };
  if (daysLeft <= 1) return { stage: '1d', daysLeft };
  if (daysLeft <= 3) return { stage: '3d', daysLeft };
  if (daysLeft <= 7) return { stage: '7d', daysLeft };
  return { stage: null, daysLeft };
}

/** Copy for the in-app notification created for a renewal stage. */
function renewalNotice(stage, daysLeft, plan) {
  const label = planBadge(plan);
  switch (stage) {
    case 'expired':
      return {
        title: `${label} access expired`,
        body: 'Your plan ran out, so paid features are locked again. Redeem a key to switch them back on.',
      };
    case '1d':
      return {
        title: `${label} expires tomorrow`,
        body: `About ${Math.max(1, daysLeft)} day left. Redeem a key now so your scripts stay protected.`,
      };
    case '3d':
      return {
        title: `${label} expires in ${Math.max(2, daysLeft)} days`,
        body: 'Renew before it lapses to keep Kingmor builds and higher limits working.',
      };
    case '7d':
      return {
        title: `${label} expires in ${Math.max(4, daysLeft)} days`,
        body: 'Just a heads up — nothing changes until the expiry date.',
      };
    default:
      return null;
  }
}

/** Human label used in badges. */
function planBadge(plan) {
  const id = normalizePlan(plan);
  if (id === 'super_premium') return 'Super Premium';
  if (id === 'ultra') return 'Ultra';
  if (id === 'trial') return 'Trial';
  if (id === 'premium') return 'Premium';
  return 'Free';
}

module.exports = {
  RANK,
  TRIAL_DAYS,
  TRIAL_MAX_MS,
  TRIAL_LIMITS,
  PLAN_LIMITS,
  normalizePlan,
  activeEntry,
  rank,
  limitsFor,
  resolvePlan,
  trialDuration,
  canActivateTrial,
  renewalStage,
  renewalNotice,
  planBadge,
};
