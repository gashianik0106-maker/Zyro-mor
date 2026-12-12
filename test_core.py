import sys, lupa
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__))))
from lupa import LuaRuntime
from kmp.protect import protect

TESTS = [
    ("fib recursion", "local function fib(n) if n < 2 then return n end return fib(n-1) + fib(n-2) end print(fib(10))", lambda caps: caps[0] == "55"),
    ("ipairs", "local t = {1,2,3,4,5} local s = 0 for i,v in ipairs(t) do s = s + v end print(s)", lambda caps: caps[0] == "15"),
    ("closure isolation", "local function mk() local n = 0 return function() n = n + 1 return n end end local a = mk() local b = mk() print(a(), a(), b())", lambda caps: caps[0] == "1\t2\t1"),
    ("metatable index", 'local base = {greet = function(self) return "hi " .. self.n end} local obj = setmetatable({n = "bob"}, {__index = base}) print(obj:greet())', lambda caps: caps[0] == "hi bob"),
    ("metamethod add", 'local mt = setmetatable({}, {__add = function(a,b) return a.x + b.x end}) mt.x = 3 local o = setmetatable({x = 4}, mt) print((mt + o))', lambda caps: caps[0] == "7"),
    ("varargs", "local function f(...) local n = select(\"#\", ...) local t = {...} return n, t[1] end print(f(7,8,9))", lambda caps: caps[0] == "3\t7"),
    ("table.insert/sort", 'local t = {3,1,2} table.insert(t, 5) table.sort(t) print(table.concat(t, ","))', lambda caps: caps[0] == "1,2,3,5"),
    ("negative for", "local c = 0 for i = 10, 1, -2 do c = c + 1 end print(c)", lambda caps: caps[0] == "5"),
    ("repeat until", "local i = 0 repeat i = i + 1 until i >= 3 print(i)", lambda caps: caps[0] == "3"),
    ("break", "local s = 0 for i = 1, 10 do if i > 3 then break end s = s + i end print(s)", lambda caps: caps[0] == "6"),
    ("string ops", 'local s = ("ab"):rep(3) print(s:sub(2,4):upper(), #s, string.format("%d-%s", 5, "x"))', lambda caps: caps[0] == "BAB\t6\t5-x"),
    ("mixed ctor", 'local t = {x = 1, [10] = 2, 3, k = "v"} print(t.x, t[10], t[1], t.k)', lambda caps: caps[0] == "1\t2\t3\tv"),
    ("multi return", "local function f() return 1, 2, 3 end print(f()) print((f()))", lambda caps: caps == ["1\t2\t3", "1"]),
    ("pcall error", 'local ok, err = pcall(function() error("boom") end) print(ok, err)', lambda caps: caps and caps[0].startswith("false\t") and "boom" in caps[0]),
    ("deep recursion", "local function d(n) if n == 0 then return 0 end return 1 + d(n-1) end print(d(5000))", lambda caps: caps[0] == "5000"),
    ("loop var capture", "local fs = {} for i = 1, 3 do table.insert(fs, function() return i end) end print(fs[1](), fs[2](), fs[3]())", lambda caps: caps[0] == "1\t2\t3"),
    ("ternary", 'print(5 > 3 and "yes" or "no")', lambda caps: caps[0] == "yes"),
    ("sum 1000", "local s = 0 for i = 1, 1000 do s = s + i end print(s)", lambda caps: caps[0] == "500500"),
]
fails = 0
for name, src, check in TESTS:
    try:
        out = protect(src)
        open("/tmp/tobf.lua","w").write(out)
        lua = LuaRuntime(encoding=None)
        lua.execute("_cap = {}")
        lua.execute('function print(...) local t = {...} for i=1,#t do t[i] = tostring(t[i]) end table.insert(_cap, table.concat(t, "\\t")) end')
        f = lua.eval('function(s) return load(s) end')(open("/tmp/tobf.lua","rb").read())
        f()
        gt = lua.eval("_cap")
        caps = []
        i = 1
        while True:
            v = gt[i]
            if v is None: break
            caps.append(v.decode() if isinstance(v, bytes) else str(v))
            i += 1
        ok = check(caps)
        if not ok: fails += 1
        print(("PASS" if ok else "FAIL got=" + repr(caps)), name)
    except Exception as ex:
        fails += 1
        print("ERR", name, repr(ex)[:160])
print(f"--- {len(TESTS)-fails}/{len(TESTS)} pass")
