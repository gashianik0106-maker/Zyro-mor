'use strict';

// Public revocation protocol, not a payload/source decryptor. A single delayed
// monitor per script renews every 15 seconds. No frame/callback/API wrapping.
module.exports = String.raw`(function(C)
  local ty, text, call = type, tostring, pcall
  local clock, random = os.clock, math.random
  local sub, format = string.gsub, string.format
  local entry = {active = true, failures = 0}
  local serial, lastOk, deadline = 0, -100, -100
  local token, unused, inflight = C.token, true, false
  local additionUnused = C.addition == true
  local details
  local schedule = ty(task) == "table" and task.delay
  if ty(schedule) ~= "function" then schedule = delay end
  local function encode(value)
    return (sub(text(value or ""), "([^%w%-_%.~])", function(ch) return format("%%%02X", string.byte(ch)) end))
  end
  -- Optional, bounded execution-log details. Collect once per loader start,
  -- not every renewal; none of these client claims authorize the player.
  local function report()
    local fields = {}
    local function add(name, value, limit)
      if ty(value) ~= "string" and ty(value) ~= "number" then return end
      local valueText = string.sub(text(value), 1, limit)
      if #valueText > 0 then fields[#fields + 1] = "&" .. name .. "=" .. encode(valueText) end
    end
    add("hwid", C.hwid, 512)
    call(function()
      local player = game:GetService("Players").LocalPlayer
      if player then
        add("robloxId", player.UserId, 22)
        add("robloxName", player.Name, 64)
        add("displayName", player.DisplayName, 64)
      end
    end)
    call(function() add("placeId", game.PlaceId, 22) end)
    local executor
    call(function()
      if ty(identifyexecutor) == "function" then
        local name, version = identifyexecutor()
        if ty(name) == "string" then
          executor = name
          if ty(version) == "string" and version ~= "" then executor = executor .. " " .. version end
        end
      end
    end)
    if not executor then call(function() if ty(getexecutorname) == "function" then executor = getexecutorname() end end) end
    add("executor", executor, 128)
    return table.concat(fields)
  end
  local function inactive()
    entry.active = false
    if entry.session then entry.session.ok = false end
  end
  local function stop(reason)
    if not entry.active then return end
    inactive()
    C.kick(reason)
  end
  local function refresh()
    if not entry.active then return false, "Session expired — run the loader again", true end
    serial = serial + 1
    local nonce = text(clock()) .. ":" .. text(random(100000000, 999999999)) .. ":" .. text(serial)
    local url = C.url .. "?scriptId=" .. encode(C.sid) .. "&dtok=" .. encode(token) .. "&nonce=" .. encode(nonce) .. (details or "")
    local ok, body = call(C.http, url)
    if not entry.active then return false, "Session expired — run the loader again", true end
    local decoded, data = false, nil
    if ok and ty(body) == "string" and #body <= 16384 then decoded, data = call(C.decode, body) end
    -- The echoed per-request nonce rejects a cached success or denial. HTTP
    -- status and a leftover _KM_AUTH marker alone are never authorization.
    if decoded and ty(data) == "table" and data.nonce == nonce then
      if data.valid == false and data.retryable ~= true then
        return false, text(data.reason or "Authorization required — use the Kingmor loader"), true
      end
      if data.valid == true and ty(data.leaseToken) == "string" and #data.leaseToken > 0 and
          #data.leaseToken <= 6000 and ty(data.expiresIn) == "number" and data.expiresIn >= 15 and data.expiresIn <= 120 then
        token, lastOk, deadline = data.leaseToken, clock(), clock() + data.expiresIn
        details = nil
        entry.failures = 0
        return true
      end
    end
    return false, "Authorization temporarily unavailable", false
  end
  entry.check = function(addition)
    -- One checked loader start may admit the separately compiled addition AND
    -- the existing owner gate. Both permits are single-use, expire after two
    -- seconds, and are never replenished by a refresh. No extra HTTP startup
    -- hop/monitor, and no reusable local/offline authorization allowance.
    local permit
    if addition == true then permit = additionUnused; additionUnused = false
    else permit = unused; unused = false end
    if entry.active and permit and clock() - lastOk < 2 then return true end
    local ok, reason = refresh()
    if not ok then inactive() end
    return ok, reason
  end
  entry.attach = function(session) entry.session = session end
  entry.cancel = inactive
  local function later(callback)
    local scheduled = call(schedule, 15, callback)
    if not scheduled then stop("Authorization temporarily unavailable") end
    return scheduled
  end
  local function renew()
    if not entry.active then return end
    if clock() >= deadline then stop("Authorization temporarily unavailable"); return end
    -- Schedule before a potentially yielding HTTP request. The next tick is
    -- also a deadline watchdog; a hung transport cannot keep the lease alive.
    -- In-flight checks prevent overlapping requests or unbounded task growth.
    if not later(renew) then return end
    if inflight then return end
    inflight = true
    local ok, reason, final = refresh()
    inflight = false
    if not entry.active then return end
    if not ok then
      entry.failures = entry.failures + 1
      if final or entry.failures >= 3 or clock() >= deadline then stop(reason) end
    end
  end
  entry.start = function()
    -- Without any delayed scheduler, ongoing deletion enforcement cannot be
    -- provided. Refuse execution instead of silently granting offline access.
    if ty(schedule) ~= "function" then stop("Executor scheduler unavailable"); return false end
    -- Re-executing one loader replaces its old renewal, rather than stacking
    -- active background checks. Old pending ticks become no-ops.
    local env
    call(function() if ty(getgenv) == "function" then env = getgenv() end end)
    if ty(env) ~= "table" then call(function() env = getfenv(0) end) end
    if ty(env) ~= "table" then env = _G end
    local registry
    call(function()
      registry = env._KM_RUNTIME_LEASES
      if ty(registry) ~= "table" then registry = {}; rawset(env, "_KM_RUNTIME_LEASES", registry) end
    end)
    if ty(registry) == "table" then
      local previous = registry[C.sid]
      if ty(previous) == "table" and ty(previous.cancel) == "function" then call(previous.cancel) end
      registry[C.sid] = entry
    end
    details = report()
    local ok, reason = refresh()
    if not ok then stop(reason); return false end
    return later(renew)
  end
  return entry
end)`;
