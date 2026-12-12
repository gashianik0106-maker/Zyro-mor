// === DROP-IN REPLACEMENT for SCRIPT_LIMIT / PANEL_LIMIT / OBF_LIMIT + helpers in server.js ===
const SCRIPT_LIMIT = { free: 3, premium: 10, ultra: 20, super_premium: Infinity };
const PANEL_LIMIT  = { free: 5, premium: 15, ultra: 30, super_premium: Infinity };
const OBF_LIMIT    = { free: 5, premium: 15, ultra: 30, super_premium: Infinity };

function getUserPlan(userId) {
  const entry = getPlanEntry(userId);
  if (!entry) return null;
  const plan = String(entry.plan || "premium").toLowerCase().replace(/[-\s]+/g, "_");
  if (plan === "trial") return "trial";
  if (plan === "super_premium" || plan === "superpremium") return "super_premium";
  if (plan === "ultra") return "ultra";
  return "premium";
}

function scriptLimitFor(userId) {
  const plan = getUserPlan(userId);
  if (plan === "super_premium") return SCRIPT_LIMIT.super_premium;
  if (plan === "ultra") return SCRIPT_LIMIT.ultra;
  if (plan === "premium") return SCRIPT_LIMIT.premium;
  return SCRIPT_LIMIT.free;
}
function panelLimitFor(userId) {
  const plan = getUserPlan(userId);
  if (plan === "super_premium") return PANEL_LIMIT.super_premium;
  if (plan === "ultra") return PANEL_LIMIT.ultra;
  if (plan === "premium") return PANEL_LIMIT.premium;
  return PANEL_LIMIT.free;
}
function obfLimitFor(userId) {
  const plan = getUserPlan(userId);
  if (plan === "super_premium") return OBF_LIMIT.super_premium;
  if (plan === "ultra") return OBF_LIMIT.ultra;
  if (plan === "premium") return OBF_LIMIT.premium;
  return OBF_LIMIT.free;
}
