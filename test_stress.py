import sys, lupa
sys.path.insert(0, __import__("os").path.dirname(__import__("os").path.dirname(__import__("os").path.abspath(__file__))))
from lupa import LuaRuntime
from kmp.protect import protect

TESTS = [
    ("pairs traversal", "local t = {a = 1, b = 2} local n = 0 for k, v in pairs(t) do n = n + v end print(n)", lambda c: c[0] == "3"),
    ("table.remove", 'local t = {1, 2, 3, 4} table.remove(t, 2) table.insert(t, 9) print(table.concat(t, ","))', lambda c: c[0] == "1,3,4,9"),
    ("unpack/varargs round", "local function g(a, b, c) return a + b + c end local t = {10, 20, 30} print(g(table.unpack(t)))", lambda c: c[0] == "60"),
    ("nested closures", "local function outer(x) return function(y) return function(z) return x + y + z end end end print(outer(1)(2)(3))", lambda c: c[0] == "6"),
    ("string.format rep", 'print(string.format("%s-%d", string.rep("ab", 2):upper(), 7))', lambda c: c[0] == "ABAB-7"),
    ("math floor", "print(math.floor(3.7), math.max(1, 9, 4), math.abs(-5))", lambda c: c[0] == "3\t9\t5"),
    ("select negative", "print(select(2, 'a', 'b', 'c'))", lambda c: c[0] == "b\tc"),
    ("shadowing", "local x = 1 do local x = 2 print(x) end print(x)", lambda c: c == ["2", "1"]),
    ("and/or chains", 'local a = nil print((a or "d") .. (a and 1 or 2))', lambda c: c[0] == "d2"),
    ("tostring tonumber", 'print(tostring(42) == "42", tonumber("3.5") + 0.5, type(nil), type({}))', lambda c: c[0].startswith("true\t4")),
    ("while nested", "local s = 0 local i = 1 while i <= 3 do local j = 1 while j <= 2 do s = s + i * j j = j + 1 end i = i + 1 end print(s)", lambda c: c[0] == "18"),
    ("concat chain", 'local a, b, c = "x", 2, true print(a .. b .. tostring(c))', lambda c: c[0] == "x2true"),
    ("metatable newindex", 'local t = setmetatable({}, {__newindex = function(t, k, v) rawset(t, k, v * 2) end}) t.x = 5 print(t.x, rawget(t, "x"))', lambda c: c[0] == "10\t10"),
    ("method self", 'local obj = {v = 3} function obj:get() return self.v * 2 end print(obj:get())', lambda c: c[0] == "6"),
    ("tail multi assign", "local a, b = 1, 2 a, b = b, a print(a, b)", lambda c: c[0] == "2\t1"),
    ("goto", "local i = 0 ::top:: i = i + 1 if i < 3 then goto top end print(i)", lambda c: c[0] == "3"),
    ("string gsub find", 'local s = "hello world" print(s:find("wor"), (s:gsub("o", "0")))', lambda c: "hell0 w0rld" in c[0]),
    ("os clock exists", 'print(type(os.time), type(string.byte), type(table.sort))', lambda c: c[0] == "function\tfunction\tfunction"),
    ("error with level", 'local ok, e = pcall(function() error({code = 42}) end) print(ok, type(e), e.code)', lambda c: c[0].startswith("false\ttable\t42")),
    ("deep nested tables", 'local t = {a = {b = {c = {d = "deep"}}}} print(t.a.b.c.d)', lambda c: c[0] == "deep"),
]
fails = 0
for name, src, check in TESTS:
    try:
        out = protect(src)
        open("/tmp/tobf.lua","w").write(out)
        lua = LuaRuntime(encoding=None)
        lua.execute("_cap = {}")
        lua.execute('function print(...) local t = {...} for i=1,#t do t[i] = tostring(t[i]) end table.insert(_cap, table.concat(t, "\t")) end')
        f = lua.eval('function(s) return load(s) end')(open("/tmp/tobf.lua","rb").read())
        f()
        gt = lua.eval("_cap")
        caps = []
        i = 1
        while gt[i] is not None:
            v = gt[i]; caps.append(v.decode() if isinstance(v, bytes) else str(v)); i += 1
        ok = check(caps)
        if not ok: fails += 1
        print(("PASS" if ok else "FAIL got=" + repr(caps)), name)
    except Exception as ex:
        fails += 1
        print("ERR", name, repr(ex)[:150])
print(f"--- {len(TESTS)-fails}/{len(TESTS)} pass")
