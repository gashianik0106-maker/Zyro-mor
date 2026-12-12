# -*- coding: utf-8 -*-
"""Kingmor Protection - Kingmor-VM runtime generator.

Renders the Lua 5.1/Luau runtime that deserializes and executes a
Kingmor-VM tape. Per-build parameters are baked in as constants.
"""

RUNTIME_TEMPLATE = r'''--[[
    Kingmor Protection :: Kingmor-VM runtime
    build %(buildid)s | tape v%(N)s.%(O)s
]]

local %(STR)s = %(STRBASE)s

local function %(bxor_slow)s(_a, _b)
    local _c = _a %% 4294967296
    if _c < 0 then _c = _c + 4294967296 end
    local _d = _b %% 4294967296
    if _d < 0 then _d = _d + 4294967296 end
    local _e, _f = 0, 1
    for _ = 1, 32 do
        local _g, _h = _c %% 2, _d %% 2
        if _g + _h == 1 then _e = _e + _f end
        _c = (_c - _g) / 2
        _d = (_d - _h) / 2
        _f = _f * 2
        if _c == 0 and _d == 0 then break end
    end
    return _e
end

local %(SC1)s, %(SC2)s, %(SC3)s, %(SC4)s = %(SC1V)s, %(SC2V)s, %(SC3V)s, %(SC4V)s

local function %(tamper)s()
    if string.char(72, 73) ~= "HI" then return 1 end
    if %(bxor_slow)s(172, 91) ~= 247 then return 2 end
    if ("Z"):byte(1) ~= 90 then return 3 end
    local _ok, _v = pcall(function()
        if type(iscclosure) ~= "function" then return nil end
        return iscclosure(string.char)
    end)
    if _ok and _v == false then return %(SC4)s end
    -- debugger / analysis hooks: any installed hook line, replacement
    -- metatables on core types, or debug-table exposure poisons the run.
    local _hok, _hv = pcall(function()
        if type(debug) ~= "table" then return nil end
        if type(debug.gethook) ~= "function" then return nil end
        return debug.gethook()
    end)
    if _hok and _hv ~= nil then return %(SC1)s end
    local _mok, _mv = pcall(function()
        if type(getrawmetatable) ~= "function" then return nil end
        local _mt = getrawmetatable(string)
        if _mt == nil then return nil end
        -- standard hosts expose string's real table as __index; a hooked
        -- metatable points somewhere else
        if _mt.__index ~= string then return 1 end
        return nil
    end)
    if _mok and _mv ~= nil then return %(SC2)s end
    -- registry exposure only exists on platforms that also have iscclosure
    local _dok, _dv = pcall(function()
        if type(iscclosure) ~= "function" then return nil end
        if type(debug) ~= "table" then return nil end
        return debug.getregistry and 1 or nil
    end)
    if _dok and _dv ~= nil then return %(SC3)s end
    return 0
end

local _ty = %(tamper)s()

local function %(S)s(_h)
    local _o = {}
    local _k = (%(STR)s + _ty) %% 256
    for _i = 1, #_h, 2 do
        local _v = tonumber(_h:sub(_i, _i + 1), 16)
        _o[#_o + 1] = string.char((%(bxor_slow)s((_v or 0), _k)) %% 256)
        _k = (_k * 33 + 7) %% 256
    end
    return table.concat(_o)
end

local function %(u32)s(_x)
    _x = math.floor(tonumber(_x) or 0) %% 4294967296
    if _x < 0 then _x = _x + 4294967296 end
    return _x
end

local %(band)s, %(bor)s, %(bxor)s, %(lsh)s, %(rsh)s, %(rot)s
do
    local _b = bit32
    if type(_b) == "table" and type(_b.band) == "function" then
        %(band)s, %(bor)s, %(bxor)s, %(lsh)s, %(rsh)s, %(rot)s =
            _b.band, _b.bor, _b.bxor, _b.lshift, _b.rshift, _b.lrotate
    else
        local function _bits(_x, _y, _kind)
            local _x = %(u32)s(_x)
            local _y = %(u32)s(_y)
            local _r, _w = 0, 1
            for _ = 1, 32 do
                local _p, _q = _x %% 2, _y %% 2
                local _on
                if _kind == 1 then _on = (_p == 1 and _q == 1)
                elseif _kind == 2 then _on = (_p == 1 or _q == 1)
                else _on = (_p ~= _q) end
                if _on then _r = _r + _w end
                _x = (_x - _p) / 2
                _y = (_y - _q) / 2
                _w = _w * 2
                if _x == 0 and _y == 0 then break end
            end
            return _r
        end
        %(band)s = function(a, b) return _bits(a, b, 1) end
        %(bor)s = function(a, b) return _bits(a, b, 2) end
        %(bxor)s = function(a, b) return _bits(a, b, 3) end
        -- keep intermediates under 2^53 so double arithmetic stays exact
        %(lsh)s = function(a, b)
            if b == 0 then return %(u32)s(a) end
            return (%(u32)s(a) %% 2 ^ (32 - b)) * 2 ^ b %% 4294967296
        end
        %(rsh)s = function(a, b) return math.floor(%(u32)s(a) / 2 ^ b) end
        %(rot)s = function(a, b)
            if b == 0 then return %(u32)s(a) end
            local _hi = math.floor(%(u32)s(a) / 2 ^ (32 - b))
            return (%(u32)s(a) %% 2 ^ (32 - b)) * 2 ^ b + _hi
        end
    end
end

local %(mba1)s, %(mba2)s
%(mba1)s = function(_x, _y)
    local _o = %(u32)s(%(u32)s(_x) + %(u32)s(_y)) - %(u32)s(2 * (%(band)s(%(u32)s(_x), %(u32)s(_y))))
    if _o < 0 then _o = _o + 4294967296 end
    return %(u32)s(_o)
end
%(mba2)s = function(_x, _y)
    local _a = %(u32)s(_x)
    local _b = %(u32)s(_y)
    local _s = %(u32)s(_a + _b) - %(u32)s(2 * %(band)s(_a, _b))
    if _s < 0 then _s = _s + 4294967296 end
    return %(u32)s(_s)
end

local function %(mix)s(_x)
    _x = %(u32)s(_x)
    _x = %(bxor)s(_x, %(lsh)s(_x, 13))
    _x = %(bxor)s(_x, %(rsh)s(_x, 17))
    _x = %(bxor)s(_x, %(lsh)s(_x, 5))
    return _x
end

local %(F)s = %(SEED)s
local function _fold(_b) %(F)s = %(mix)s(%(bxor)s(%(F)s, %(u32)s(_b))) end
_fold(string.byte(%(S)s("%(P1HEX)s"), 1))
_fold(string.byte(string.char(%(B2)s), 1))
_fold(#%(S)s("%(P2HEX)s"))
_fold(string.byte(%(S)s("%(P3HEX)s"):sub(3, 4), 1))
_fold(%(bxor)s(240, 15))
_fold(%(band)s(255, 60))
_fold(%(lsh)s(1, 8))
_fold(%(rsh)s(256, 4))
_fold(%(rot)s(1, 4))
pcall(function()
    local _bf = buffer.create(2)
    buffer.writeu8(_bf, 0, 200)
    buffer.writeu8(_bf, 1, 37)
    _fold(%(band)s(buffer.readu8(_bf, 0), 255) * 256 + %(band)s(buffer.readu8(_bf, 1), 255))
end)
_fold(51237)
%(F)s = %(mix)s(%(F)s)

local %(KT)s = %(KTLIT)s
local %(IK)s = %(IKLIT)s
local %(M1)s, %(M2)s = %(M1V)s, %(M2V)s
local %(C1)s, %(C2)s, %(C3)s, %(C4)s = %(C1V)s, %(C2V)s, %(C3V)s, %(C4V)s

local %(OPMAP)s = %(OPMAPLIT)s

local %(env)s = (type(getfenv) == "function" and getfenv()) or _G

local %(pack)s = table.pack or function(...) local _t = {...}; _t.n = select("#", ...); return _t end
local %(unpack)s = unpack or table.unpack

local %(protos)s
local %(D)s
%(D)s = function(_data, _p, _ci)
    local _pr = %(protos)s[_p]
    local _ck = _pr and _pr.ckr or 0
    local _k = %(mba1)s(%(mba2)s(%(u32)s(2 * %(C1)s), %(u32)s(_p * %(C2)s)), %(u32)s(_ci * %(C3)s))
    _k = %(mba1)s(_k, %(C4)s)
    _k = %(mba2)s(_k, %(F)s)
    _k = %(mba1)s(_k, _ck)
    local _out = {}
    local _pos = 0
    local _n = #_data
    local _yield = 0
    for _blk = 1, _n, 256 do
        local _cnt = math.min(_blk + 255, _n) - _blk + 1
        local _buf = {}
        for _j = 1, _cnt do
            _k = %(mix)s(_k)
            _k = %(mba1)s(_k, %(KT)s[((_blk + _j - 2) %% 4) + 1])
            local _lo, _hi = %(band)s(_k, 255), %(band)s(%(rsh)s(_k, 8), 255)
            _buf[_j] = string.char((%(bxor)s((string.byte(_data, _blk + _j - 1) + 256 - _hi) %% 256, _lo)))
        end
        for _j = 1, _cnt do _out[#_out + 1] = _buf[_j] end
        _yield = _yield + 1
        if _yield >= 512 then
            _yield = 0
            if type(task) == "table" and type(task.wait) == "function" then task.wait() end
        end
    end
    return table.concat(_out)
end

local %(E)s
%(E)s = function(_data, _p, _ck)
    local _k = %(mba1)s(%(u32)s((_p + 1) * %(M1)s), %(M2)s)
    _k = %(mba2)s(_k, %(F)s)
    _k = %(mba1)s(_k, _ck)
    local _out = {}
    local _i = 0
    for _j = 1, #_data do
        _k = %(mix)s(_k)
        _k = %(mba2)s(_k, %(IK)s[(_i %% 4) + 1])
        _out[_j] = %(bxor)s(string.byte(_data, _j), %(band)s(_k, 255))
        _i = _i + 1
    end
    return _out
end

local %(TAPEFN)s
%(TAPEFN)s = function() return "%(TAPEHEX)s" end

local _hexbin
_hexbin = function(_h)
    local _o = {}
    for _i = 1, #_h, 2 do
        _o[#_o + 1] = string.char(tonumber(_h:sub(_i, _i + 1), 16) or 0)
    end
    return table.concat(_o)
end

%(protos)s = {}
local _pos, _src = 0, nil

local function _rbyte()
    local _b = string.byte(_src, _pos + 1)
    if _b == nil then error(%(S)s("%(E_SHORT)s"), 0) end
    _pos = _pos + 1
    return _b
end

local function _ru16()
    local _a = string.byte(_src, _pos + 1) or 0
    local _b = string.byte(_src, _pos + 2) or 0
    _pos = _pos + 2
    return _a + _b * 256
end

local function _ru32()
    local _a = string.byte(_src, _pos + 1) or 0
    local _b = string.byte(_src, _pos + 2) or 0
    local _c = string.byte(_src, _pos + 3) or 0
    local _d = string.byte(_src, _pos + 4) or 0
    _pos = _pos + 4
    return _a + _b * 256 + _c * 65536 + _d * 16777216
end

local function _rbytes(_n)
    local _s = string.sub(_src, _pos + 1, _pos + _n)
    if #_s ~= _n then error(%(S)s("%(E_SHORT)s"), 0) end
    _pos = _pos + _n
    return _s
end

local function _km_deserialize()
    _src = _hexbin(%(TAPEFN)s())
    if #_src < 4 or string.sub(_src, 1, 4) ~= %(S)s("%(MAGICHEX)s") then
        error(%(S)s("%(E_MAGIC)s"), 0)
    end
    _pos = 4
    if _rbyte() ~= %(N)s then error(%(S)s("%(E_VER)s"), 0) end
    if _rbyte() ~= %(O)s then error(%(S)s("%(E_VER)s"), 0) end
    local _np = _ru16()
    for _p = 0, _np - 1 do
        local _pr = {}
        _pr.numRegisters = _ru16()
        _pr.numParams = _rbyte()
        _pr.isVararg = _rbyte() ~= 0
        local _nc = _ru16()
        local _blob, _ct, _bool = {}, {}, {}
        for _ci = 0, _nc - 1 do
            local _t = _rbyte()
            _ct[_ci] = _t
            if _t == 1 then
                _bool[_ci] = _rbyte() ~= 0
            elseif _t == 2 or _t == 3 then
                local _len = _ru32()
                _blob[_ci] = _rbytes(_len)
            elseif _t ~= 0 then
                error(%(S)s("%(E_CONST)s"), 0)
            end
        end
        setmetatable(_pr, {
            __index = function(_tab, _key)
                local _t = _ct[_key]
                local _v
                if _t == 0 then
                    _v = nil
                elseif _t == 1 then
                    _v = _bool[_key]
                else
                    _v = %(D)s(_blob[_key], _p, _key)
                    if _t == 2 then
                        _v = tonumber(_v)
                        if _v == nil then error(%(S)s("%(E_CONST)s"), 0) end
                    end
                end
                rawset(_tab, _key, _v)
                return _v
            end,
            __metatable = false
        })
        local _nu = _ru16()
        local _uv = {}
        for _ui = 0, _nu - 1 do
            _uv[_ui + 1] = {_rbyte(), _ru16()}
        end
        _pr.upvals = _uv
        local _ckt = _ru32()
        local _ni = _ru32()
        if _ni > math.floor((#_src - _pos + 1) / 13) then
            error(%(S)s("%(E_SIZE)s"), 0)
        end
        local _raw = %(E)s(_rbytes(_ni * 13), _p, _ckt)
        -- fails-closed integrity: recompute the plaintext checksum; fold it
        -- into the const key. A single tampered byte corrupts every constant.
        local _ckr = %(u32)s(_ni * 13)
        for _bi = 0, _ni * 13 - 1 do
            _ckr = %(mix)s(%(bxor)s(_ckr, %(u32)s(_raw[_bi + 1] + (_bi * 8))))
            _ckr = %(rot)s(_ckr, (_bi %% 31) + 1)
        end
        _pr.ckr = _ckr
        local _code = {}
        local _off = 1
        for _ii = 0, _ni - 1 do
            local _op = %(OPMAP)s[_raw[_off]]
            if _op == nil then error(%(S)s("%(E_OP)s"), 0) end
            local _a = _raw[_off + 1] + _raw[_off + 2] * 256 + _raw[_off + 3] * 65536 + _raw[_off + 4] * 16777216
            if _a >= 2147483648 then _a = _a - 4294967296 end
            local _b = _raw[_off + 5] + _raw[_off + 6] * 256 + _raw[_off + 7] * 65536 + _raw[_off + 8] * 16777216
            if _b >= 2147483648 then _b = _b - 4294967296 end
            local _c = _raw[_off + 9] + _raw[_off + 10] * 256 + _raw[_off + 11] * 65536 + _raw[_off + 12] * 16777216
            if _c >= 2147483648 then _c = _c - 4294967296 end
            _code[_ii] = {_op, _a, _b, _c}
            _off = _off + 13
        end
        _pr.code = _code
        _pr.ninstr = _ni
        %(protos)s[_p] = _pr
    end
end

local %(interp)s

%(interp)s = function(_pid, _parentuv, _args)
    local _pr = %(protos)s[_pid]
    local _np = _pr.numParams
    local _va = _pr.isVararg
    local _code = _pr.code
    local _ninstr = _pr.ninstr
    local _K = _pr
    local _R = {}
    for _pi = 1, _np do _R[_pi - 1] = _args[_pi] end
    local _top = _np
    local _UV = _parentuv
    local pc = 0
    local _mark = nil
    while pc < _ninstr do
        local _ins = _code[pc]
        local _op, _A, _B, _C = _ins[1], _ins[2], _ins[3], _ins[4]
@@DISPATCH@@
        else
            error(%(S)s("%(E_OP)s"), 0)
        end
    end
    return
end

_km_deserialize()

local function _km_run(...)
    return %(interp)s(0, {}, %(pack)s(...))
end

return _km_run(...)
'''


# ------------------------------------------------- polymorphic dispatcher
DISPATCH_BODIES = {
    1: '            _R[_A] = _R[_B]\n            pc = pc + 1',
    2: '            _R[_A] = _K[_B]\n            pc = pc + 1',
    3: '            _R[_A] = (_B ~= 0)\n            pc = pc + 1',
    4: '            _R[_A] = nil\n            pc = pc + 1',
    5: '            _R[_A] = %(env)s[_K[_B]]\n            pc = pc + 1',
    6: '            %(env)s[_K[_A]] = _R[_B]\n            pc = pc + 1',
    7: '            _R[_A] = _R[_B][_R[_C]]\n            pc = pc + 1',
    8: '            _R[_A][_R[_B]] = _R[_C]\n            pc = pc + 1',
    9: '            _R[_A] = _R[_B] + _R[_C]\n            pc = pc + 1',
    10: '            _R[_A] = _R[_B] - _R[_C]\n            pc = pc + 1',
    11: '            _R[_A] = _R[_B] * _R[_C]\n            pc = pc + 1',
    12: '            _R[_A] = _R[_B] / _R[_C]\n            pc = pc + 1',
    13: '            _R[_A] = _R[_B] %% _R[_C]\n            pc = pc + 1',
    14: '            _R[_A] = _R[_B] ^ _R[_C]\n            pc = pc + 1',
    15: '            _R[_A] = -_R[_B]\n            pc = pc + 1',
    16: '            _R[_A] = not _R[_B]\n            pc = pc + 1',
    17: '            _R[_A] = (_R[_B] == _R[_C])\n            pc = pc + 1',
    18: '            _R[_A] = (_R[_B] < _R[_C])\n            pc = pc + 1',
    19: '            _R[_A] = (_R[_B] <= _R[_C])\n            pc = pc + 1',
    20: '            _R[_A] = _R[_B] .. _R[_C]\n            pc = pc + 1',
    21: '            _R[_A] = #_R[_B]\n            pc = pc + 1',
    22: '            pc = pc + _B + 1',
    23: '            if not _R[_A] then pc = pc + _B + 1 else pc = pc + 1 end',
    24: '            _R[_A] = {}\n            pc = pc + 1',
    25: '            local _f = _R[_A]\n            local _ft = type(_f)\n            if _ft == "function" then\n                if _C == 0 then\n                    if _B == 0 then\n                        _f()\n                    elseif _B == 1 then\n                        _f(_R[_A + 1])\n                    elseif _B == 2 then\n                        _f(_R[_A + 1], _R[_A + 2])\n                    elseif _B == 3 then\n                        _f(_R[_A + 1], _R[_A + 2], _R[_A + 3])\n                    elseif _B < 0 then\n                        _f(%(unpack)s(_R, _A + 1, _top - 1))\n                    else\n                        _f(%(unpack)s(_R, _A + 1, _A + _B))\n                    end\n                    _top = _A\n                elseif _C == 1 then\n                    local _r\n                    if _B == 0 then\n                        _r = _f()\n                    elseif _B == 1 then\n                        _r = _f(_R[_A + 1])\n                    elseif _B == 2 then\n                        _r = _f(_R[_A + 1], _R[_A + 2])\n                    elseif _B == 3 then\n                        _r = _f(_R[_A + 1], _R[_A + 2], _R[_A + 3])\n                    elseif _B < 0 then\n                        _r = _f(%(unpack)s(_R, _A + 1, _top - 1))\n                    else\n                        _r = _f(%(unpack)s(_R, _A + 1, _A + _B))\n                    end\n                    _R[_A] = _r\n                    _top = _A + 1\n                else\n                    local _res\n                    if _B == 0 then\n                        _res = %(pack)s(_f())\n                    elseif _B == 1 then\n                        _res = %(pack)s(_f(_R[_A + 1]))\n                    elseif _B == 2 then\n                        _res = %(pack)s(_f(_R[_A + 1], _R[_A + 2]))\n                    elseif _B == 3 then\n                        _res = %(pack)s(_f(_R[_A + 1], _R[_A + 2], _R[_A + 3]))\n                    elseif _B < 0 then\n                        _res = %(pack)s(_f(%(unpack)s(_R, _A + 1, _top - 1)))\n                    else\n                        _res = %(pack)s(_f(%(unpack)s(_R, _A + 1, _A + _B)))\n                    end\n                    if _C < 0 then\n                        local _n = _res.n\n                        for _i = 1, _n do _R[_A + _i - 1] = _res[_i] end\n                        _top = _A + _n\n                    else\n                        for _i = 1, _C do _R[_A + _i - 1] = _res[_i] end\n                        _top = _A + _C\n                    end\n                end\n                pc = pc + 1\n            elseif _ft == "table" then\n                local _mt = getmetatable(_f)\n                local _fn = _mt and _mt.__call\n                if _fn then\n                    if _B == 0 then\n                        _fn(_f)\n                    elseif _B < 0 then\n                        _fn(_f, %(unpack)s(_R, _A + 1, _top - 1))\n                    else\n                        _fn(_f, %(unpack)s(_R, _A + 1, _A + _B))\n                    end\n                    if _C == 0 then\n                        _top = _A\n                    elseif _C == 1 then\n                        _R[_A] = nil\n                        _top = _A + 1\n                    elseif _C < 0 then\n                        _top = _A\n                    else\n                        for _i = 1, _C do _R[_A + _i - 1] = nil end\n                        _top = _A + _C\n                    end\n                    pc = pc + 1\n                else\n                    error(%(S)s("%(E_CALL)s"), 0)\n                end\n            else\n                error(%(S)s("%(E_CALL)s"), 0)\n            end',
    26: '            if _B <= 0 then\n                return\n            elseif _B < 0 then\n                local _n = _top - _A\n                if _n <= 0 then return end\n                local _out = {}\n                for _i = 0, _n - 1 do _out[_i + 1] = _R[_A + _i] end\n                return %(unpack)s(_out, 1, _n)\n            elseif _B == 1 then\n                return\n            elseif _B == 2 then\n                return _R[_A]\n            elseif _B == 3 then\n                return _R[_A], _R[_A + 1]\n            else\n                local _out = {}\n                for _i = 0, _B - 2 do _out[_i + 1] = _R[_A + _i] end\n                return %(unpack)s(_out, 1, _B - 1)\n            end',
    27: '            local _child = %(protos)s[_B]\n            local _cuv = {}\n            local _cdef = _child.upvals\n            for _i = 0, #_cdef - 1 do\n                local _d = _cdef[_i + 1]\n                if _d[1] == 0 then\n                    _cuv[_i] = {_R[_d[2]]}\n                else\n                    _cuv[_i] = _UV[_d[2]]\n                end\n            end\n            _R[_A] = function(...)\n                return %(interp)s(_B, _cuv, %(pack)s(...))\n            end\n            pc = pc + 1',
    28: '            _R[_A] = _UV[_B][1]\n            pc = pc + 1',
    29: '            _UV[_A][1] = _R[_B]\n            pc = pc + 1',
    30: '            local _nva = (_args.n or #_args) - _np\n            if _B < 0 then\n                for _i = 0, _nva - 1 do\n                    _R[_A + _i] = _args[_np + _i + 1]\n                end\n                _top = _A + _nva\n            else\n                for _i = 0, _B - 1 do\n                    if _i < _nva then\n                        _R[_A + _i] = _args[_np + _i + 1]\n                    else\n                        _R[_A + _i] = nil\n                    end\n                end\n                _top = _A + _B\n            end\n            pc = pc + 1',
    31: '            local _cnt = _B\n            if _cnt == 0 then _cnt = _top - (_A + 1) end\n            for _i = 0, _cnt - 1 do\n                _R[_A][_C + _i] = _R[_A + 1 + _i]\n            end\n            pc = pc + 1',
    32: '            _R[_A] = tonumber(_R[_A])\n            _R[_A + 1] = tonumber(_R[_A + 1])\n            _R[_A + 2] = tonumber(_R[_A + 2])\n            _mark = _A\n            pc = pc + _B + 1',
    33: '            if _mark == _A then\n                _mark = nil\n            else\n                _R[_A] = _R[_A] + _R[_A + 1]\n            end\n            local _st = _R[_A + 1]\n            local _ok\n            if _st > 0 then\n                _ok = _R[_A] <= _R[_A + 2]\n            else\n                _ok = _R[_A] >= _R[_A + 2]\n            end\n            if _ok then\n                _R[_A + 3] = _R[_A]\n                pc = pc + _B + 1\n            else\n                _R[_A + 3] = nil\n                pc = pc + 1\n            end',
    34: '            local _tbl = _R[_A]\n            local _st = _R[_A + 1]\n            local _ct = _R[_A + 2]\n            local _fn = _tbl\n            if type(_fn) ~= "function" then\n                local _mt = getmetatable(_fn)\n                if _mt and _mt.__iter then\n                    _fn, _st, _ct = _mt.__iter(_fn, _st, _ct)\n                else\n                    _fn = next\n                    _st = _tbl\n                end\n            end\n            local _r1, _r2\n            if _C >= 2 then\n                _r1, _r2 = _fn(_st, _ct)\n            else\n                _r1 = _fn(_st, _ct)\n            end\n            if _C >= 1 then _R[_A + 3] = _r1 end\n            if _C >= 2 then _R[_A + 4] = _r2 end\n            if _r1 ~= nil then\n                _R[_A + 2] = _r1\n                pc = pc + _B + 1\n            else\n                pc = pc + 1\n            end',
    35: '            _R[_A] = _R[_B][_K[_C]]\n            pc = pc + 1',
    36: '            _R[_A][_K[_B]] = _R[_C]\n            pc = pc + 1',
}


def generate_dispatch(rng, junk_count=5):
    order = list(range(1, 37))
    rng.shuffle(order)
    junk_ops = []
    while len(junk_ops) < junk_count:
        jo = rng.randrange(64, 250)
        if jo not in junk_ops:
            junk_ops.append(jo)
    seq = []
    ji = 0
    for op in order:
        seq.append(('op', op))
        if ji < len(junk_ops) and rng.random() < 0.6:
            seq.append(('junk', junk_ops[ji]))
            ji += 1
    while ji < len(junk_ops):
        seq.append(('junk', junk_ops[ji]))
        ji += 1
    parts = []
    first = True
    for kind, val in seq:
        kw = 'if' if first else 'elseif'
        first = False
        if kind == 'op':
            parts.append('        %s _op == %d then\n%s' % (kw, val, DISPATCH_BODIES[val]))
        else:
            mixJ = val * 2654435761 % 4294967296
            mixJ ^= mixJ >> 17
            mixJ &= 0xFFFFFFFF
            mixJ ^= (mixJ << 5) & 0xFFFFFFFF
            mixJ &= 0xFFFFFFFF
            junk_body = '\n'.join([
                '            local _jk = %(mix)s(%(u32)s(_A))',
                '            _R[_B] = %(mba1)s(_jk, _C)',
                '            pc = pc + 1',
            ])
            parts.append('        ' + kw + ' _op == ' + str(val) + ' and %(mix)s(%(u32)s(_op)) == ' + str(mixJ) + ' then\n' + junk_body)
    return '\n'.join(parts)
