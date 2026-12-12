# 3.6.1 — remove the Dashboard platform-addition banner

Remove the Platform addition ON/OFF/unavailable notice from Dashboard, together
with its now-unused browser status script and automatic status request.

The Platform script editor/status controls in Admin stay available. This does
not disable, reconfigure or change execution of an existing addition. Admin source
editing, backups, raw originals, key/HWID checks, delivery revisions and runtime
revocation are unchanged. Guard policy 24/KMR2 remain unchanged. The authenticated
status API remains available for compatibility; no database migration is needed.

Dashboard regressions cover ordinary owners and the platform admin with an
enabled/disabled addition. Existing admin, delivery, API and browser checks remain
in place. Reload Dashboard after deployment to receive the updated page.
