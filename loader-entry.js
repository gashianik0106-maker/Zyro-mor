'use strict';

// Cache-safe, credential-free entry script behind the normal copied URL.
// Even if an executor caches this response, each execution fetches a fresh
// secure bootstrap. All authorization stays in that bootstrap/server. This
// adds one startup HTTP hop, never a frame/event callback or polling loop.
module.exports = function loaderEntry(freshUrl) {
  return `local url=${JSON.stringify(String(freshUrl))}..tostring(os.clock()).."-"..tostring(math.random(100000000,999999999))
local ok,body=pcall(function() return game:HttpGet(url,true) end)
if not ok or type(body)~="string" or #body==0 then
  ok,body=pcall(function() return game:HttpGet(url) end)
end
if not ok or type(body)~="string" or #body==0 then
  if type(warn)=="function" then warn("[Kingmor] Loader download failed — retry in a moment") end
  return
end
local compile=loadstring or load
if type(compile)~="function" then
  if type(warn)=="function" then warn("[Kingmor] Executor compiler unavailable") end
  return
end
local compiled,fn=pcall(compile,body)
body=nil
if not compiled or type(fn)~="function" then
  if type(warn)=="function" then warn("[Kingmor] Loader compilation failed — retry in a moment") end
  return
end
return fn(...)
`;
};
