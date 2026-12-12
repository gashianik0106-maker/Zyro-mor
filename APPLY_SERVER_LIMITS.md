# Plan limits — shared policy, 3.6.25 entitlement precedence

No manual `server.js` patch is required. Do not paste the old helper that
silently treated an unknown plan as Premium.

`plan-lifecycle.js` is the shared source for the website, internal APIs and bot
fallbacks:

| Plan | Scripts | Discord panels | Standalone OBF uses, total |
| --- | ---: | ---: | ---: |
| Free / Trial | 3 | 5 | 5 |
| Premium | 10 | 15 | 15 |
| Ultra | 20 | 30 | 30 |
| Super Premium | Unlimited | Unlimited | Unlimited |

Use `PLAN.normalizePlan(value)`, `PLAN.rank(value)` and
`PLAN.limitsFor(value)` and `PLAN.activeEntry(store, userId, {admin})`. Null,
unknown and malformed plan names are Free. Super Premium retains its aliases;
`Ultra Premium`, `ultra-premium` and `ultrapremium` normalize to **Ultra**, not
Super. An active legacy paid row without a plan field still means Premium at
the stored-row boundary. Expired/non-date plans are Free for ordinary accounts.

An active stored paid entitlement takes precedence over an admin's default
Super Premium tier. An admin with an explicit Ultra row stays Ultra, with the
same expiry and quotas; admin authority is independent and retained. Admins
without an active paid row retain their default permanent Super Premium. These
are read-only resolutions: no migration, bulk upgrade/downgrade, expiry reset
or rewrite of stored account rows is performed. Genuine Super Premium rows
remain Super Premium.

Commercial infinity stays `Infinity` internally and becomes `"unlimited"` in
JSON or `∞` in counters. Do not serialize it as `null`, compare it with the old
999,999 sentinel, or feed a string to quota arithmetic. Lower-tier activations
cannot downgrade an active higher plan. Existing over-cap scripts and panels
are not deleted by a plan change.

Paid commands retain owner/guild/delegation checks; Super Premium is not admin
authority. Technical limits still apply to every plan: source/build sizes,
compiler time/memory, request rates, pagination, batch sizes, token lifetime,
retention and encrypted administrative backup rotation. See `SECURITY.md` for
other workspace caps and the transfer/backup security boundary.

Deploy the new server on every replica before restarting the full bot. Do not
reset accounts, recreate panels, change secrets or delete stored data to apply
these quotas.
