# -*- coding: utf-8 -*-
"""Kingmor Protection - Lua AST to custom register-bytecode compiler.

Emits a proto tree matching the Kingmor-VM runtime: per-proto constant pool
(strings and numbers encrypted at serialization), upvalue boxes, and a
13-byte-per-instruction encrypted instruction stream.

Canonical opcodes (remapped per build at serialization):
  1 MOVE   2 LOADK  3 LOADBOOL 4 LOADNIL 5 GETGLOBAL 6 SETGLOBAL
  7 GETTABLE 8 SETTABLE 9 ADD 10 SUB 11 MUL 12 DIV 13 MOD 14 POW
  15 UNM 16 NOT 17 EQ 18 LT 19 LE 20 CONCAT 21 LEN 22 JMP 23 TEST
  24 NEWTABLE 25 CALL 26 RETURN 27 CLOSURE 28 GETUPVAL 29 SETUPVAL
  30 VARARG 31 SETLIST 32 FORPREP 33 FORLOOP 34 TFORLOOP
  35 GETTABLEK 36 SETTABLEK
Jump encoding (matches the VM): target = pc + B + 1.
CALL: A=func, B=nargs (-1 = top-(A+1)), C=nresults (0,1,-1=expand, n=exact).
SETLIST: A=table, B=batch start reg, C=table index (1-based).
FORPREP/FORLOOP: R[A]=idx R[A+1]=step R[A+2]=limit R[A+3]=ctrl.
TFORLOOP: R[A]=iter R[A+1]=state R[A+2]=ctrl, vars at R[A+3..], C=nvars.
RETURN: B=n (0=none, -1=expand to top).
GETUPVAL/SETUPVAL operate on 1-element boxes: R[A] = UV[B][1] / UV[A][1] = R[B].
Captured locals live in 1-element boxes so closures share them by reference.
"""
from .lang import KmError

OP = dict(MOVE=1, LOADK=2, LOADBOOL=3, LOADNIL=4, GETGLOBAL=5, SETGLOBAL=6,
          GETTABLE=7, SETTABLE=8, ADD=9, SUB=10, MUL=11, DIV=12, MOD=13,
          POW=14, UNM=15, NOT=16, EQ=17, LT=18, LE=19, CONCAT=20, LEN=21,
          JMP=22, TEST=23, NEWTABLE=24, CALL=25, RETURN=26, CLOSURE=27,
          GETUPVAL=28, SETUPVAL=29, VARARG=30, SETLIST=31, FORPREP=32,
          FORLOOP=33, TFORLOOP=34, GETTABLEK=35, SETTABLEK=36)


P = OP


class Proto(object):
    def __init__(self, name="", parent=None):
        self.name = name
        self.parent = parent
        self.consts = []          # ('n', number) | ('s', string) | ('b', bool) | ('z',) nil
        self.const_map = {}
        self.protos = []          # child protos in CLOSURE order
        self.upvals = []          # (kind, index); 0 = parent local reg, 1 = parent upval idx
        self.upval_map = {}       # id(Local) -> upval index (for chaining)
        self.instrs = []          # [op, A, B, C]
        self.numParams = 0
        self.isVararg = False
        self.maxreg = 0
        self.localmap = {}
        self.labels = {}
        self.pending_gotos = []        # id(Local) -> (reg, boxed)
        self.locals_order = []
        self.freereg = 0

    def k(self, val):
        key = ('z',) if val is None else ('b', val) if isinstance(val, bool) \
            else ('n', val) if isinstance(val, (int, float)) else ('s', val)
        if key in self.const_map:
            return self.const_map[key]
        idx = len(self.consts)
        self.consts.append(key)
        self.const_map[key] = idx
        return idx

    def upval_add(self, ent):
        if ent in self.upvals:
            return self.upvals.index(ent)
        self.upvals.append(ent)
        return len(self.upvals) - 1

    def emit(self, op, a=0, b=0, c=0):
        self.instrs.append([op, a, b, c])
        return len(self.instrs) - 1

    def here(self):
        return len(self.instrs)

    def use_reg(self, r):
        if r + 1 > self.maxreg:
            self.maxreg = r + 1

    def reserve(self, n=1):
        r = self.freereg
        self.freereg += n
        self.use_reg(self.freereg - 1)
        return r


class Compiler(object):
    def __init__(self, name="main"):
        self.main = Proto(name)
        self.loops = []

    def compile(self, ast):
        self.block(self.main, ast)
        for g in self.main.pending_gotos:
            raise KmError("no visible label '%s' for goto" % g[0])
        self.main.emit(OP['RETURN'], 0, 0, 0)
        return self.main

    # -------------------------------------------------- name resolution
    def resolve_local(self, fs, loc):
        return fs.localmap.get(id(loc))

    def upval_for(self, fs, loc):
        """Create/find upval entry for loc from an ancestor scope. None if local."""
        if id(loc) in fs.localmap:
            return None
        if id(loc) in fs.upval_map:
            return fs.upval_map[id(loc)]
        parent = fs.parent
        if parent is None:
            return None
        ent = parent.localmap.get(id(loc))
        if ent is not None:
            idx = fs.upval_add((0, ent[0]))
            fs.upval_map[id(loc)] = idx
            return idx
        pidx = parent.upval_map.get(id(loc))
        if pidx is not None:
            idx = fs.upval_add((1, pidx))
            fs.upval_map[id(loc)] = idx
            return idx
        gp = self.upval_for(parent, loc)
        if gp is None:
            return None
        idx = fs.upval_add((1, gp))
        fs.upval_map[id(loc)] = idx
        return idx

    # -------------------------------------------------- expressions
    def exp_next(self, fs, e):
        r = fs.reserve(1)
        self.exp(fs, e, r)
        return r

    def exp(self, fs, e, target):
        kind = e[0]
        fs.use_reg(target)
        if kind == 'num' or kind == 'str':
            fs.emit(P['LOADK'], target, fs.k(e[1]), 0)
        elif kind == 'nil':
            fs.emit(P['LOADNIL'], target, 0, 0)
        elif kind == 'true':
            fs.emit(P['LOADBOOL'], target, 1, 0)
        elif kind == 'false':
            fs.emit(P['LOADBOOL'], target, 0, 0)
        elif kind == 'vararg':
            fs.emit(P['VARARG'], target, 1, 0)
        elif kind == 'name':
            self.load_name(fs, e, target)
        elif kind == 'index':
            obj = self.exp_next(fs, e[1])
            key = fs.reserve(1)
            self.exp(fs, e[2], key)
            fs.emit(P['GETTABLE'], target, obj, key)
            fs.freereg = obj
        elif kind == 'call':
            base, nb = self.compile_call(fs, e, target)
            fs.emit(P['CALL'], base, nb, 1)
            fs.freereg = target + 1
        elif kind == 'mcall':
            base, nb = self.compile_mcall(fs, e, target)
            fs.emit(P['CALL'], base, nb, 1)
            fs.freereg = target + 1
        elif kind == 'bin':
            self.exp_binop(fs, e, target)
        elif kind == 'un':
            r = self.exp_next(fs, e[2])
            if e[1] == '-':
                fs.emit(P['UNM'], target, r, 0)
            elif e[1] == 'not':
                fs.emit(P['NOT'], target, r, 0)
            elif e[1] == '#':
                fs.emit(P['LEN'], target, r, 0)
            else:
                raise KmError("bad unary op %s" % e[1])
            fs.freereg = r
        elif kind == 'and':
            self.exp(fs, e[1], target)
            saved = fs.freereg
            fs.freereg = target + 1
            j = fs.emit(P['TEST'], target, 0, 0)   # falsy -> skip to end
            self.exp(fs, e[2], target)
            fs.patch(j, fs.here())
            fs.freereg = max(saved, target + 1)
        elif kind == 'or':
            self.exp(fs, e[1], target)
            saved = fs.freereg
            fs.freereg = target + 1
            j = fs.emit(P['TEST'], target, 0, 0)   # falsy -> evaluate rhs
            jmp = fs.emit(P['JMP'], 0, 0, 0)       # truthy -> skip rhs
            bpc = fs.here()
            self.exp(fs, e[2], target)
            end = fs.here()
            fs.patch(jmp, end)
            fs.patch(j, bpc)
            fs.freereg = max(saved, target + 1)
        elif kind == 'table':
            self.exp_table(fs, e, target)
        elif kind == 'func':
            child = self.compile_function(fs, e)
            idx = len(fs.protos)
            fs.protos.append(child)
            fs.emit(P['CLOSURE'], target, idx, 0)
        elif kind == 'paren':
            self.exp(fs, e[1], target)
        else:
            raise KmError("bad expression %r" % (kind,))

    def exp_binop(self, fs, e, target):
        P = OP
        P = OP
        op = e[1]
        if op in ('==', '~=', '<', '<=', '>', '>='):
            r1 = self.exp_next(fs, e[2])
            r2 = fs.reserve(1)
            self.exp(fs, e[3], r2)
            if op in ('>', '>='):
                fs.emit(P['LT' if op == '>' else 'LE'], target, r2, r1)
            else:
                fs.emit(P['EQ' if op == '==' else ('LT' if op == '<' else 'LE')],
                        target, r1, r2)
            if op == '~=':
                fs.emit(P['NOT'], target, target, 0)
            fs.freereg = r1
            return
        r1 = self.exp_next(fs, e[2])
        r2 = fs.reserve(1)
        self.exp(fs, e[3], r2)
        name = {'+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '%': 'MOD',
                '^': 'POW', '..': 'CONCAT'}[op]
        fs.emit(P[name], target, r1, r2)
        fs.freereg = r1

    def load_name(self, fs, e, target):
        loc = e[2]
        if loc is None:
            fs.emit(OP['GETGLOBAL'], target, fs.k(e[1]), 0)
            return
        ent = self.resolve_local(fs, loc)
        if ent is not None:
            reg, boxed = ent
            if boxed:
                fs.emit(OP['GETTABLEK'], target, reg, fs.k(1))
            else:
                fs.emit(OP['MOVE'], target, reg, 0)
            return
        idx = self.upval_for(fs, loc)
        if idx is None:
            fs.emit(OP['GETGLOBAL'], target, fs.k(e[1]), 0)
            return
        tmp = fs.reserve(1)
        fs.emit(OP['GETUPVAL'], tmp, idx, 0)
        fs.emit(OP['GETTABLEK'], target, tmp, fs.k(1))
        fs.freereg = tmp

    def store_name(self, fs, e, src_reg):
        loc = e[2]
        if loc is None:
            fs.emit(OP['SETGLOBAL'], fs.k(e[1]), src_reg, 0)
            return
        ent = self.resolve_local(fs, loc)
        if ent is not None:
            reg, boxed = ent
            if boxed:
                fs.emit(OP['SETTABLEK'], reg, fs.k(1), src_reg)
            else:
                fs.emit(OP['MOVE'], reg, src_reg, 0)
            return
        idx = self.upval_for(fs, loc)
        if idx is None:
            fs.emit(OP['SETGLOBAL'], fs.k(e[1]), src_reg, 0)
            return
        tmp = fs.reserve(1)
        fs.emit(OP['GETUPVAL'], tmp, idx, 0)
        fs.emit(OP['SETTABLEK'], tmp, fs.k(1), src_reg)
        fs.freereg = tmp

    # -------------------------------------------------- calls
    def compile_function(self, fs, e):
        plocs = e[5]
        child = Proto(e[1] or "", parent=fs)
        child.numParams = len(e[2])
        child.isVararg = bool(e[3])
        child.freereg = child.numParams
        if child.numParams:
            child.use_reg(child.numParams - 1)
        for i, pl in enumerate(plocs):
            child.localmap[id(pl)] = (i, False)
        for i, pl in enumerate(plocs):
            if pl.captured:
                box = child.reserve(1)
                child.emit(OP['NEWTABLE'], box, 0, 0)
                child.emit(OP['SETTABLEK'], box, child.k(1), i)
                child.localmap[id(pl)] = (box, True)
        self.block(child, e[4])
        for g in child.pending_gotos:
            raise KmError("line ?: no visible label '%s' for goto" % g[0])
        child.emit(OP['RETURN'], 0, 0, 0)
        return child

    def compile_args(self, fs, args):
        n = 0
        for i, a in enumerate(args):
            if i == len(args) - 1 and self.is_multret(a):
                base = fs.reserve(1)
                self.exp_multret(fs, a, base)
                return -1
            r = fs.reserve(1)
            self.exp(fs, a, r)
            n += 1
        return n

    def compile_call(self, fs, e, target):
        self.exp(fs, e[1], target)
        fs.freereg = target + 1
        return target, self.compile_args(fs, e[2])

    def compile_mcall(self, fs, e, target):
        self.exp(fs, e[1], target + 1)
        fs.emit(OP['GETTABLEK'], target, target + 1, fs.k(e[2]))
        fs.freereg = target + 2
        na = self.compile_args(fs, e[3])
        return target, (-1 if na < 0 else na + 1)  # receiver counts as an arg

    def call_b(self, nargs, multret):
        return -1 if multret else nargs

    def is_multret(self, e):
        return e[0] in ('call', 'mcall', 'vararg')

    def exp_multret(self, fs, e, base):
        """Call/vararg with all results expanding from `base` (updates top)."""
        if e[0] == 'vararg':
            fs.emit(OP['VARARG'], base, -1, 0)
        elif e[0] == 'call':
            _, nb = self.compile_call(fs, e, base)
            fs.emit(OP['CALL'], base, nb, -1)
        elif e[0] == 'mcall':
            _, nb = self.compile_mcall(fs, e, base)
            fs.emit(OP['CALL'], base, nb, -1)
        else:
            raise KmError("not multret")

    def exp_multret_kept(self, fs, e, base, n):
        """Multret call truncated/padded to exactly n values at base..base+n-1."""
        if e[0] == 'vararg':
            fs.emit(OP['VARARG'], base, n, 0)
        elif e[0] in ('call', 'mcall'):
            if e[0] == 'call':
                _, nb = self.compile_call(fs, e, base)
            else:
                _, nb = self.compile_mcall(fs, e, base)
            fs.emit(OP['CALL'], base, nb, n if n >= 2 else 1)
        else:
            raise KmError("not multret")
        fs.freereg = base + n
        fs.use_reg(base + n - 1)

    def exp_table(self, fs, e, target):
        P = OP
        P = OP
        fs.emit(OP['NEWTABLE'], target, 0, 0)
        items = e[1]
        n_array = 0
        run = 0
        run_start = None
        def flush(count, start):
            # SETLIST A=target B=count (0 = take from _top) C=array start index
            fs.emit(OP['SETLIST'], target, count, start)
        for it in items:
            if it[0] == 'k':
                if run:
                    flush(run, n_array - run + 1)
                    run = 0
                    fs.freereg = target + 1
                kr = fs.reserve(1)
                self.exp(fs, it[1], kr)
                vr = fs.reserve(1)
                self.exp(fs, it[2], vr)
                fs.emit(OP['SETTABLE'], target, kr, vr)
                fs.freereg = kr
            else:
                n_array += 1
                if run == 0:
                    run_start = fs.freereg
                if self.is_multret(it[1]) and it is items[-1]:
                    r = fs.reserve(1)
                    self.exp_multret(fs, it[1], r)
                    flush(0, n_array - run)
                    run = 0
                    fs.freereg = target + 1
                    return
                r = fs.reserve(1)
                self.exp(fs, it[1], r)
                run += 1
                if run == 50:
                    flush(run, n_array - run + 1)
                    run = 0
                    fs.freereg = target + 1
        if run:
            flush(run, n_array - run + 1)
            fs.freereg = target + 1

    # -------------------------------------------------- statements
    def block(self, fs, stats):
        saved = fs.freereg
        nlocals = len(fs.locals_order)
        for st in stats:
            self.statement(fs, st)
        del fs.locals_order[nlocals:]
        fs.freereg = saved

    def declare(self, fs, loc, reg, boxed):
        fs.localmap[id(loc)] = (reg, boxed)
        fs.locals_order.append(id(loc))

    def statement(self, fs, st):
        kind = st[0]
        if kind == 'local':
            self.st_local(fs, st)
        elif kind == 'assign':
            self.st_assign(fs, st)
        elif kind == 'compound':
            self.st_compound(fs, st)
        elif kind == 'callstat':
            base = fs.reserve(1)
            if st[1][0] == 'call':
                _, nb = self.compile_call(fs, st[1], base)
            else:
                _, nb = self.compile_mcall(fs, st[1], base)
            fs.emit(P['CALL'], base, nb, 0)
            fs.freereg = base
        elif kind == 'if':
            self.st_if(fs, st)
        elif kind == 'while':
            self.st_while(fs, st)
        elif kind == 'repeat':
            self.st_repeat(fs, st)
        elif kind == 'fornum':
            self.st_fornum(fs, st)
        elif kind == 'forin':
            self.st_forin(fs, st)
        elif kind == 'do':
            self.block(fs, st[1])
        elif kind == 'label':
            fs.labels[st[1]] = fs.here()
            rest = []
            for g in fs.pending_gotos:
                if g[0] == st[1]:
                    fs.patch_j(g[1], fs.labels[st[1]])
                else:
                    rest.append(g)
            fs.pending_gotos = rest
        elif kind == 'goto':
            if st[1] in fs.labels:
                fs.patch_j(fs.emit(P['JMP'], 0, 0, 0), fs.labels[st[1]])
            else:
                pc = fs.emit(P['JMP'], 0, 0, 0)
                fs.pending_gotos.append((st[1], pc))
        elif kind == 'return':
            self.st_return(fs, st)
        elif kind == 'break':
            self.loops[-1]['breaks'].append(fs.emit(P['JMP'], 0, 0, 0))
        elif kind == 'continue':
            self.loops[-1]['continues'].append(fs.emit(P['JMP'], 0, 0, 0))
        elif kind == 'funcstat':
            self.st_funcstat(fs, st)
        elif kind == 'localfunc':
            self.st_localfunc(fs, st)
        else:
            raise KmError("bad statement %r" % (kind,))

    def st_local(self, fs, st):
        P = OP
        P = OP
        locs, exprs = st[1], st[2]
        nvars = len(locs)
        base = fs.freereg
        for i, ex in enumerate(exprs):
            r = fs.reserve(1)
            last = (i == len(exprs) - 1)
            if last and self.is_multret(ex):
                self.exp_multret_kept(fs, ex, r, nvars - i)
            else:
                self.exp(fs, ex, r)
        while fs.freereg < base + nvars:
            fs.emit(P['LOADNIL'], fs.freereg, 0, 0)
            fs.freereg += 1
        fs.freereg = base + nvars
        for i, loc in enumerate(locs):
            if loc.captured:
                breg = fs.reserve(1)
                fs.emit(P['NEWTABLE'], breg, 0, 0)
                fs.emit(P['SETTABLEK'], breg, fs.k(1), base + i)
                self.declare(fs, loc, breg, True)
            else:
                self.declare(fs, loc, base + i, False)

    def st_assign(self, fs, st):
        targets, exprs = st[1], st[2]
        refs = []
        for tg in targets:
            if tg[0] == 'name':
                refs.append(None)
            elif tg[0] == 'index':
                r1 = fs.reserve(1)
                self.exp(fs, tg[1], r1)
                r2 = fs.reserve(1)
                self.exp(fs, tg[2], r2)
                refs.append((r1, r2))
            else:
                raise KmError("bad assignment target")
        base = fs.freereg
        for i, ex in enumerate(exprs):
            r = fs.reserve(1)
            last = (i == len(exprs) - 1)
            if last and self.is_multret(ex):
                self.exp_multret_kept(fs, ex, r, len(targets) - i)
            else:
                self.exp(fs, ex, r)
        while fs.freereg < base + len(targets):
            fs.emit(P['LOADNIL'], fs.freereg, 0, 0)
            fs.freereg += 1
        fs.freereg = base + len(targets)
        for j in range(len(targets) - 1, -1, -1):
            tg = targets[j]
            val = base + j
            if tg[0] == 'name':
                self.store_name(fs, tg, val)
            else:
                r1, r2 = refs[j]
                fs.emit(P['SETTABLE'], r1, r2, val)
        fs.freereg = base

    def st_compound(self, fs, st):
        tg, op, rhs = st[1], st[2], st[3]
        name = {'+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV',
                '%': 'MOD', '^': 'POW', '..': 'CONCAT'}[op]
        if tg[0] == 'name':
            tmp = fs.reserve(1)
            self.load_name(fs, tg, tmp)
            r = fs.reserve(1)
            self.exp(fs, rhs, r)
            fs.emit(P[name], tmp, tmp, r)
            self.store_name(fs, tg, tmp)
            fs.freereg = tmp
        else:
            r1 = fs.reserve(1)
            self.exp(fs, tg[1], r1)
            r2 = fs.reserve(1)
            self.exp(fs, tg[2], r2)
            tmp = fs.reserve(1)
            fs.emit(P['GETTABLE'], tmp, r1, r2)
            r = fs.reserve(1)
            self.exp(fs, rhs, r)
            fs.emit(P[name], tmp, tmp, r)
            fs.emit(P['SETTABLE'], r1, r2, tmp)
            fs.freereg = r1

    def st_if(self, fs, st):
        clauses, elsebody = st[1], st[2]
        end_jumps = []
        for cond, body in clauses:
            r = self.exp_next(fs, cond)
            j = fs.emit(P['TEST'], r, 0, 0)
            fs.freereg = r
            self.block(fs, body)
            end_jumps.append(fs.emit(P['JMP'], 0, 0, 0))
            fs.patch_j(j, fs.here())
        if elsebody is not None:
            self.block(fs, elsebody)
        end = fs.here()
        for pc in end_jumps:
            fs.patch_j(pc, end)

    def st_while(self, fs, st):
        cond, body = st[1], st[2]
        start = fs.here()
        r = self.exp_next(fs, cond)
        j = fs.emit(P['TEST'], r, 0, 0)
        fs.freereg = r
        self.loops.append({'breaks': [], 'continues': [], 'cont': None})
        self.block(fs, body)
        loop = self.loops.pop()
        fs.emit(P['JMP'], 0, start - fs.here() - 1, 0)
        end = fs.here()
        fs.patch_j(j, end)
        for pc in loop['breaks']:
            fs.patch_j(pc, end)
        for pc in loop['continues']:
            fs.patch_j(pc, start)

    def st_repeat(self, fs, st):
        body, cond = st[1], st[2]
        start = fs.here()
        self.loops.append({'breaks': [], 'continues': [], 'cont': None})
        # body block stays open so the until-condition sees its locals
        saved = fs.freereg
        nlocals = len(fs.locals_order)
        for s in body:
            self.statement(fs, s)
        r = self.exp_next(fs, cond)
        fs.emit(P['TEST'], r, start - fs.here() - 1, 0)  # false -> loop again
        fs.freereg = r
        del fs.locals_order[nlocals:]
        fs.freereg = saved
        loop = self.loops.pop()
        end = fs.here()
        for pc in loop['breaks']:
            fs.patch_j(pc, end)
        for pc in loop['continues']:
            fs.patch_j(pc, start)

    def _loop_var_boxes(self, fs, locs, ctrl_regs):
        """Captured loop vars get fresh per-iteration boxes; returns undo info."""
        undo = []
        for loc, reg in zip(locs, ctrl_regs):
            old = fs.localmap.get(id(loc))
            if loc.captured:
                box = fs.reserve(1)
                fs.emit(OP['NEWTABLE'], box, 0, 0)
                fs.emit(OP['SETTABLEK'], box, fs.k(1), reg)
                fs.localmap[id(loc)] = (box, True)
                undo.append((id(loc), old))
            else:
                fs.localmap[id(loc)] = (reg, False)
                undo.append((id(loc), old))
        return undo

    def st_fornum(self, fs, st):
        loc = st[6]
        start, stop, step, body = st[2], st[3], st[4], st[5]
        base = fs.freereg
        fs.reserve(4)  # idx, step, limit, ctrl
        self.exp(fs, start, base)
        self.exp(fs, stop, base + 2)
        if step is not None:
            self.exp(fs, step, base + 1)
        else:
            fs.emit(P['LOADK'], base + 1, fs.k(1), 0)
        forprep = fs.emit(P['FORPREP'], base, 0, 0)
        self.loops.append({'breaks': [], 'continues': [], 'cont': None})
        saved = fs.freereg
        nlocals = len(fs.locals_order)
        undo = self._loop_var_boxes(fs, [loc], [base + 3])
        for s in body:
            self.statement(fs, s)
        for lid, old in undo:
            if old is None:
                fs.localmap.pop(lid, None)
            else:
                fs.localmap[lid] = old
        del fs.locals_order[nlocals:]
        fs.freereg = saved
        loop = self.loops.pop()
        forpc = fs.emit(P['FORLOOP'], base, 0, 0)
        fs.patch_j(forprep, forpc)
        fs.patch_j(forpc, forprep + 1)
        end = fs.here()
        for pc in loop['breaks']:
            fs.patch_j(pc, end)
        for pc in loop['continues']:
            fs.patch_j(pc, forpc)

    def st_forin(self, fs, st):
        locs, exprs, body = st[1], st[2], st[3]
        base = fs.freereg
        fs.reserve(4 + len(locs))
        if len(exprs) == 1 and self.is_multret(exprs[0]):
            self.exp_multret_kept(fs, exprs[0], base, 3)
            fs.freereg = base + 4 + len(locs)
        else:
            for i in range(min(3, len(exprs))):
                self.exp(fs, exprs[i], base + i)
            for i in range(len(exprs), 3):
                fs.emit(P['LOADNIL'], base + i, 0, 0)
        self.loops.append({'breaks': [], 'continues': [], 'cont': None})
        saved = fs.freereg
        nlocals = len(fs.locals_order)
        # Jump to the back-edge TFORLOOP first so the iterator runs before the body.
        entry_jmp = fs.emit(P['JMP'], 0, 0, 0)
        body_start = fs.here()
        undo = self._loop_var_boxes(fs, locs, [base + 3 + i for i in range(len(locs))])
        for s in body:
            self.statement(fs, s)
        for lid, old in undo:
            if old is None:
                fs.localmap.pop(lid, None)
            else:
                fs.localmap[lid] = old
        del fs.locals_order[nlocals:]
        fs.freereg = saved
        loop = self.loops.pop()
        tf = fs.emit(P['TFORLOOP'], base, 0, len(locs))
        fs.patch_j(tf, body_start)
        fs.patch_j(entry_jmp, tf)
        end = fs.here()
        for pc in loop['breaks']:
            fs.patch_j(pc, end)
        for pc in loop['continues']:
            fs.patch_j(pc, tf)

    def st_return(self, fs, st):
        P = OP
        P = OP
        exprs = st[1]
        if not exprs:
            fs.emit(P['RETURN'], 0, 0, 0)
            return
        base = fs.freereg
        for i, ex in enumerate(exprs):
            r = fs.reserve(1)
            if i == len(exprs) - 1 and self.is_multret(ex):
                self.exp_multret(fs, ex, r)
                fs.emit(P['RETURN'], r, -1, 0)
            else:
                self.exp(fs, ex, r)
                if i == len(exprs) - 1:
                    fs.emit(P['RETURN'], base, i + 2, 0)
        fs.freereg = base

    def st_funcstat(self, fs, st):
        target, fn = st[1], st[2]
        # evaluate the assignment path, keeping object/key regs alive
        path = []   # ('name', e) | ('index', objreg, keyreg)
        cur = target
        while cur[0] == 'index':
            path.append(cur)
            cur = cur[1]
        # cur is the base ('name', ...)
        # compile innermost-first: base object into a temp
        objs = []
        r = fs.reserve(1)
        self.load_name(fs, cur, r)
        objs.append(r)
        for idx_node in reversed(path[:-1]) if len(path) > 1 else []:
            kr = fs.reserve(1)
            self.exp(fs, idx_node[2], kr)
            nr = fs.reserve(1)
            fs.emit(P['GETTABLE'], nr, r, kr)
            objs.append(nr)
            r = nr
        if path:
            last = path[0]
            kr = fs.reserve(1)
            self.exp(fs, last[2], kr)
            crefs = (r, kr)
        else:
            crefs = None
        # create the closure
        tmp = fs.reserve(1)
        child = self.compile_function(fs, fn)
        idx = len(fs.protos)
        fs.protos.append(child)
        fs.emit(P['CLOSURE'], tmp, idx, 0)
        if crefs is None:
            self.store_name(fs, cur, tmp)
        else:
            fs.emit(P['SETTABLE'], crefs[0], crefs[1], tmp)
        fs.freereg = objs[0]

    def st_localfunc(self, fs, st):
        loc, fn = st[1], st[2]
        idx = len(fs.protos)
        # Pre-declare as a boxed local so the body can reference itself
        # (recursion) and later closures share the same cell.
        box = fs.reserve(1)
        fs.emit(P['NEWTABLE'], box, 0, 0)
        self.declare(fs, loc, box, True)
        child = self.compile_function(fs, fn)
        fs.protos.append(child)
        tmp = fs.reserve(1)
        fs.emit(P['CLOSURE'], tmp, idx, 0)
        fs.emit(P['SETTABLEK'], box, fs.k(1), tmp)
        fs.freereg = tmp

    # patch helpers live on Compiler but operate via fs.instrs
    def _patch(self, fs, pc, target):
        fs.instrs[pc][2] = target - pc - 1

    # attach patch to Proto for convenience
Proto.patch_j = lambda self, pc, target: self.instrs[pc].__setitem__(2, target - pc - 1)
Proto.patch = Proto.patch_j
