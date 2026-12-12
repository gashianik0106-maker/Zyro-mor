// Presentation metadata only. Call this AFTER authorizing a Team view, with
// exactly the people in that view. Discord names never grant access, replace
// stored membership IDs, or come from a custom /profile panel display name.
function text(value) {
  return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 80) : '';
}
function person(id, user) {
  const username = text(user?.username), displayName = text(user?.global_name ?? user?.globalName);
  if ((!username || username === 'Unknown' || username === id) && (!displayName || displayName === id)) return null;
  return { id, username: username && username !== id && username !== 'Unknown' ? username : null,
    displayName: displayName && displayName !== id ? displayName : username, nameUnavailable: false };
}

function createTeamIdentityResolver({ query, http, token = '' }) {
  const cache = new Map(), inFlight = new Map();
  let blockedUntil = 0;
  async function lookup(id) {
    const cached = cache.get(id);
    if (cached && cached.until > Date.now()) return cached.person;
    if (!token || Date.now() < blockedUntil) return null;
    if (inFlight.has(id)) return inFlight.get(id);
    const pending = (async () => {
      let value = null;
      try {
        const { data } = await http.get('https://discord.com/api/v10/users/' + encodeURIComponent(id), {
          headers: { Authorization: 'Bot ' + token }, timeout: 1500, maxRedirects: 0, maxContentLength: 64 * 1024,
        });
        if (String(data?.id) === id) value = person(id, data);
      } catch (error) {
        // Do not hammer a rate-limited/invalid token, or expose tokens/URLs in
        // logs or responses. Name lookup failure must not block team cleanup.
        if ([401, 403, 429].includes(error?.response?.status)) blockedUntil = Date.now() + 60000;
      }
      if (cache.size >= 1000) cache.delete(cache.keys().next().value);
      cache.set(id, { person: value, until: Date.now() + (value ? 5 * 60000 : 30000) });
      return value;
    })();
    inFlight.set(id, pending);
    try { return await pending; } finally { inFlight.delete(id); }
  }
  return async function resolveTeamPeople(ids, currentUser, sharedScripts = []) {
    const wanted = [...new Set(ids.map(String))], allowed = new Set(wanted), people = new Map();
    if (!wanted.length) return people;
    try {
      const result = await query('SELECT discord_id, username, global_name FROM users WHERE discord_id = ANY($1::text[])', [wanted]);
      for (const row of result.rows) {
        const id = String(row.discord_id), value = person(id, row);
        if (allowed.has(id) && value) people.set(id, value);
      }
    } catch { /* Names are best effort; committed membership is not. */ }
    const self = String(currentUser?.id), ownName = person(self, currentUser);
    if (allowed.has(self) && !people.has(self) && ownName) people.set(self, ownName);

    // Invited friends may never have signed in to this website. Resolve them
    // via Discord, in a bounded batch, without creating website accounts or
    // providing a public user-directory endpoint. At most ~7.5s cold latency.
    const missing = wanted.filter(id => !people.has(id) && /^\d{5,30}$/.test(id)).slice(0, 20);
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(4, missing.length) }, async () => {
      while (next < missing.length) {
        const id = missing[next++], value = await lookup(id);
        if (value) people.set(id, value);
      }
    }));
    // Legacy shared-script owner names remain useful without Discord being
    // reachable, but do not override newer OAuth/Discord identity metadata.
    for (const script of sharedScripts) {
      const id = String(script.ownerId), value = person(id, { username: script.ownerUsername });
      if (allowed.has(id) && !people.has(id) && value) people.set(id, value);
    }
    for (const id of wanted) if (!people.has(id)) {
      people.set(id, { id, username: null, displayName: 'Discord member', nameUnavailable: true });
    }
    return people;
  };
}

module.exports = { createTeamIdentityResolver };
