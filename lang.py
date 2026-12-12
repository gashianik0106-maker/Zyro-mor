# -*- coding: utf-8 -*-
"""Kingmor Protection - Lua/Luau lexer and parser.

Parses a Lua 5.1 / Luau subset into an AST with resolved local bindings.
Supports: all Lua 5.1 syntax, Luau compound assignments, `continue`,
numeric literal suffixes (0x/0b, `_` separators), hex floats, and skips
type annotations (`local x: number`, function param/return types).
"""
import re


class KmError(Exception):
    pass


class Local(object):
    __slots__ = ("name", "reg", "captured", "idx")
    def __init__(self, name):
        self.name = name
        self.reg = -1
        self.captured = False   # referenced from a nested function


class Scope(object):
    """Lexical block; holds declared locals until block end."""
    __slots__ = ("locals",)
    def __init__(self):
        self.locals = []


# ----------------------------------------------------------------- lexer

_TOKEN_RE = re.compile(r"""
    (?P<ws>[ \t\r\n]+)
  | (?P<longcomment>--\[(?P<lceq>=*)\[[\s\S]*?(?:\](?P=lceq)\]|$))
  | (?P<comment>--[^\n]*)
  | (?P<longstr>\[(?P<lseq>=*)\[[\s\S]*?(?:\](?P=lseq)\]|$))
  | (?P<num>(?:0[xX][0-9a-fA-F_]+(?:\.[0-9a-fA-F_]*p[-+]?[0-9_]+|\.[0-9a-fA-F_]*)?
            |0[bB][01_]+
            |[0-9][0-9_]*(?:\.[0-9_]*|(?=[.eE]))?(?:[eE][-+]?[0-9]+)?))
  | (?P<name>[A-Za-z_][A-Za-z0-9_]*)
  | (?P<op>\.\.\.|\.\.=|\+=|-=|\*=|/=|%=|\^=|\.\.|==|~=|<=|>=|::|->|[-+*/%^#<>=(){}\[\];:,.?|&])
""", re.VERBOSE)


class Tok(object):
    __slots__ = ("kind", "value", "line")
    def __init__(self, kind, value, line):
        self.kind = kind      # 'name' 'num' 'str' 'op' 'eof'
        self.value = value
        self.line = line


_ESCAPES = {'a': '\a', 'b': '\b', 'f': '\f', 'n': '\n', 'r': '\r',
            't': '\t', 'v': '\v', '\\': '\\', '"': '"', "'": "'",
            '\n': '\n'}


def _read_string(src, i, line):
    quote = src[i]
    i += 1
    out = []
    while True:
        if i >= len(src):
            raise KmError("line %d: unterminated string" % line)
        c = src[i]
        if c == quote:
            i += 1
            break
        if c == '\n':
            raise KmError("line %d: unterminated string" % line)
        if c == '\\':
            i += 1
            if i >= len(src):
                raise KmError("line %d: bad escape" % line)
            e = src[i]
            if e == 'x':
                h = src[i+1:i+3]
                out.append(chr(int(h, 16)))
                i += 3
            elif e == 'z':
                i += 1
                while i < len(src) and src[i] in ' \t\r\n':
                    i += 1
            elif e == 'u':
                j = src.index('}', i)
                cp = int(src[i+2:j], 16)
                if cp > 0x10FFFF:
                    cp = 0x10FFFF
                out.append(chr(cp))
                i = j + 1
            elif e in _ESCAPES:
                out.append(_ESCAPES[e])
                i += 1
            elif e.isdigit():
                j = i
                while j < len(src) and j < i + 3 and src[j].isdigit():
                    j += 1
                out.append(chr(int(src[i:j])))
                i = j
            else:
                raise KmError("line %d: unsupported escape \\%s" % (line, e))
        else:
            out.append(c)
            i += 1
    return ''.join(out), i


def _eval_num(text):
    t = text.replace('_', '')
    try:
        if t[:2].lower() == '0x':
            if 'p' in t or 'P' in t or '.' in t:
                mant, _, exp = t.partition('p') if 'p' in t else t.partition('P')
                v = float.fromhex(mant)
                if exp:
                    v *= 2.0 ** int(exp)
                return v
            return int(t, 16)
        if t[:2].lower() == '0b':
            return int(t[2:], 2)
        if re.match(r'^-?[0-9]+$', t):
            return int(t)
        return float(t)
    except ValueError:
        raise KmError("bad number literal %r" % text)


def tokenize(src):
    toks = []
    i, line, n = 0, 1, len(src)
    while i < n:
        m = _TOKEN_RE.match(src, i)
        if not m:
            if src[i] == '"' or src[i] == "'":
                s, ni = _read_string(src, i, line)
                line += src.count('\n', i, ni)
                toks.append(Tok('str', s, line))
                i = ni
                continue
            raise KmError("line %d: unexpected character %r" % (line, src[i]))
        kind = m.lastgroup
        text = m.group(0)
        if kind == 'ws':
            line += text.count('\n')
        elif kind == 'comment' or kind == 'longcomment':
            line += text.count('\n')
        elif kind == 'longstr':
            start = text.index('[') + 1
            while start < len(text) and text[start] == '=':
                start += 1
            start += 1
            end = text.rindex(']')
            body = text[start:end - 1 - len(m.group('lseq'))]
            if body.startswith('\r\n'):
                body = body[2:]
            elif body.startswith('\n'):
                body = body[1:]
            toks.append(Tok('str', body, line))
            line += text.count('\n')
        elif kind == 'num':
            toks.append(Tok('num', _eval_num(text), line))
        elif kind == 'name':
            toks.append(Tok('name', text, line))
        else:
            toks.append(Tok('op', text, line))
        i = m.end()
    toks.append(Tok('eof', None, line))
    return toks


BINPRI = {
    'or': 1, 'and': 2,
    '<': 3, '>': 3, '<=': 3, '>=': 3, '~=': 3, '==': 3,
    '..': 5,
    '+': 6, '-': 6,
    '*': 7, '/': 7, '%': 7,
    '^': 9,
}
UNARY_PRI = 8
RIGHT_ASSOC = {'^', '..'}


class Parser(object):
    def __init__(self, src):
        self.toks = tokenize(src)
        self.pos = 0
        # scope chain: list of Scope; function boundaries tracked separately
        self.scopes = []
        self.func_depth = []   # parallel: True where a new function scope starts
        self.global_scope = Scope()

    # ---- token helpers
    def peek(self):
        return self.toks[self.pos]

    def next(self):
        t = self.toks[self.pos]
        self.pos += 1
        return t

    def check(self, *vals):
        t = self.toks[self.pos]
        if t.kind == 'eof':
            return 'eof' in vals
        return t.kind in ('op', 'name') and t.value in vals

    def accept(self, *vals):
        if self.check(*vals):
            self.pos += 1
            return True
        return False

    def expect(self, val):
        t = self.next()
        if t.value != val:
            raise KmError("line %d: expected %r, got %r" % (t.line, val, t.value))
        return t

    def expect_name(self):
        t = self.next()
        if t.kind != 'name':
            raise KmError("line %d: expected name, got %r" % (t.line, t.value))
        return t.value

    # ---- scope helpers
    def push_block(self, is_func=False):
        self.scopes.append(Scope())
        self.func_depth.append(is_func)

    def pop_block(self):
        self.scopes.pop()
        self.func_depth.pop()

    def current_function_scopes(self):
        """Scopes belonging to the current function (innermost first)."""
        out = []
        for i in range(len(self.scopes) - 1, -1, -1):
            out.append(self.scopes[i])
            if self.func_depth[i]:
                break
        return out

    def declare_local(self, name):
        loc = Local(name)
        self.scopes[-1].locals.append(loc)
        return loc

    def resolve_name(self, name):
        """Return (local|None). Marks captured locals."""
        funcs = self.current_function_scopes()
        # search own function first
        for sc in funcs:
            for loc in reversed(sc.locals):
                if loc.name == name:
                    return loc
        # search enclosing functions
        for i in range(len(self.scopes) - 1, -1, -1):
            sc = self.scopes[i]
            for loc in reversed(sc.locals):
                if loc.name == name:
                    loc.captured = True
                    return loc
        return None

    # ---- type annotations
    TYPE_STOP = set(('end','then','do','else','elseif','until','return','local',
                     'function','if','while','for','repeat','break','continue',
                     'in','and','or','not','nil','true','false','='))

    def skip_type(self):
        # best-effort skip of a Luau type expression
        depth = 0
        while True:
            t = self.peek()
            if t.kind == 'eof':
                return
            if t.kind == 'name':
                if depth == 0 and t.value in self.TYPE_STOP:
                    return
                self.pos += 1
            elif t.kind == 'str':
                self.pos += 1
            elif t.kind == 'op' and t.value in ('.', ':', '?', '|', '&', '->', ',', '<', '>'):
                if depth == 0 and t.value in (',', '>'):
                    return
                if t.value == '<':
                    depth += 1
                elif t.value == '>':
                    depth -= 1
                self.pos += 1
            elif t.kind == 'op' and t.value in ('(', '{'):
                open_ch = t.value
                close_ch = ')' if open_ch == '(' else '}'
                d2 = 0
                while True:
                    t2 = self.next()
                    if t2.kind == 'eof':
                        raise KmError("line %d: unterminated type" % t2.line)
                    if t2.kind == 'op' and t2.value == open_ch:
                        d2 += 1
                    elif t2.kind == 'op' and t2.value == close_ch:
                        d2 -= 1
                        if d2 == 0:
                            break
                self.pos -= 0
            else:
                return

    # ---- expressions
    def parse_primary(self):
        t = self.next()
        if t.kind == 'num':
            return ('num', t.value)
        if t.kind == 'str':
            return ('str', t.value)
        if t.kind == 'name':
            if t.value == 'nil':
                return ('nil',)
            if t.value == 'true':
                return ('true',)
            if t.value == 'false':
                return ('false',)
            return ('name', t.value, self.resolve_name(t.value))
        if t.kind == 'op':
            if t.value == '(':
                e = self.parse_expr()
                self.expect(')')
                return ('paren', e)
            if t.value == '{':
                return self.parse_table()
            if t.value == '...':
                return ('vararg',)
        if t.kind == 'name' or True:
            pass
        raise KmError("line %d: unexpected token %r" % (t.line, t.value))

    def parse_suffixed(self):
        e = self.parse_primary()
        while True:
            t = self.peek()
            if t.kind == 'op' and t.value == '.':
                self.pos += 1
                name = self.expect_name()
                e = ('index', e, ('str', name))
            elif t.kind == 'op' and t.value == '[':
                self.pos += 1
                k = self.parse_expr()
                self.expect(']')
                e = ('index', e, k)
            elif t.kind == 'op' and t.value == ':':
                self.pos += 1
                name = self.expect_name()
                args = self.parse_callargs()
                e = ('mcall', e, name, args)
            elif t.kind == 'op' and t.value in ('(', 'str') or (t.kind == 'op' and t.value == '{'):
                args = self.parse_callargs()
                e = ('call', e, args)
            else:
                break
        return e

    def parse_callargs(self):
        t = self.peek()
        if t.kind == 'str':
            self.pos += 1
            return [('str', t.value)]
        if t.kind == 'op' and t.value == '{':
            self.pos += 1
            return [self.parse_table()]
        self.expect('(')
        args = []
        if not self.check(')'):
            args.append(self.parse_expr())
            while self.accept(','):
                args.append(self.parse_expr())
        self.expect(')')
        return args

    def parse_simple_expr(self):
        t = self.peek()
        if (t.kind == 'op' and t.value in ('-', '#')) or (t.kind == 'name' and t.value == 'not'):
            self.pos += 1
            e = self.parse_simple_expr()
            return ('un', t.value, e)
        if t.kind == 'name' and t.value == 'function':
            self.pos += 1
            return self.parse_funcbody(None)
        return self.parse_suffixed()

    def parse_expr(self, limit=0):
        e = self.parse_simple_expr()
        while True:
            t = self.peek()
            op = t.value if t.kind in ('op', 'name') else None
            if op in ('and', 'or') and t.kind == 'name':
                pass
            if op is None or op not in BINPRI or BINPRI[op] <= limit:
                break
            self.pos += 1
            e2 = self.parse_expr(BINPRI[op] - 1 if op in RIGHT_ASSOC else BINPRI[op])
            if op == 'and':
                e = ('and', e, e2)
            elif op == 'or':
                e = ('or', e, e2)
            else:
                e = ('bin', op, e, e2)
        return e

    def parse_table(self):
        items = []
        while not self.check('}'):
            t = self.peek()
            if t.kind == 'op' and t.value == '[':
                self.pos += 1
                k = self.parse_expr()
                self.expect(']')
                self.expect('=')
                v = self.parse_expr()
                items.append(('k', k, v))
            elif t.kind == 'name' and self.toks[self.pos + 1].kind == 'op' \
                    and self.toks[self.pos + 1].value == '=':
                self.pos += 2
                v = self.parse_expr()
                items.append(('k', ('str', t.value), v))
            else:
                items.append(('v', self.parse_expr()))
            if not self.accept(','):
                self.accept(';')
                break
        self.expect('}')
        return ('table', items)

    # ---- statements
    def parse_block(self, until):
        stats = []
        while not self.check(*until) and not self.check('eof'):
            s = self.parse_statement()
            if s is not None:
                stats.append(s)
        return stats

    ENDERS = ('end', 'else', 'elseif', 'until')

    def parse_statement(self):
        t = self.peek()
        if t.kind == 'name':
            v = t.value
            if v == 'if':
                return self.parse_if()
            if v == 'while':
                return self.parse_while()
            if v == 'do':
                self.pos += 1
                self.push_block()
                body = self.parse_block(self.ENDERS)
                self.pop_block()
                self.expect('end')
                return ('do', body)
            if v == 'for':
                return self.parse_for()
            if v == 'repeat':
                return self.parse_repeat()
            if v == 'function':
                return self.parse_funcstat()
            if v == 'local':
                return self.parse_local()
            if v == 'return':
                self.pos += 1
                exprs = []
                if not (self.check(*self.ENDERS) or self.check('eof', ';')):
                    exprs.append(self.parse_expr())
                    while self.accept(','):
                        exprs.append(self.parse_expr())
                self.accept(';')
                return ('return', exprs)
            if v == 'break':
                self.pos += 1
                self.accept(';')
                return ('break',)
            if v == 'continue':
                self.pos += 1
                self.accept(';')
                return ('continue',)
            if v == 'goto':
                self.pos += 1
                gname = self.expect_name()
                self.accept(';')
                return ('goto', gname)
            if v == 'end':
                raise KmError("line %d: unexpected 'end'" % t.line)
        if t.kind == 'op' and t.value == ';':
            self.pos += 1
            return None
        if t.kind == 'op' and t.value == '::':
            # label: :: name ::
            self.pos += 1
            lname = self.expect_name()
            self.expect('::')
            self.accept(';')
            return ('label', lname)
        # expression statement: assignment or call
        e = self.parse_suffixed()
        t2 = self.peek()
        if t2.kind == 'op' and t2.value in ('=', ',',) or \
           (t2.kind == 'op' and t2.value in ('+=', '-=', '*=', '/=', '%=', '^=', '..=')):
            return self.parse_assign_rest(e)
        if e[0] not in ('call', 'mcall'):
            raise KmError("line %d: syntax error near %r" % (t2.line, t2.value))
        return ('callstat', e)

    def parse_assign_rest(self, first):
        t2 = self.peek()
        if t2.kind == 'op' and t2.value in ('+=', '-=', '*=', '/=', '%=', '^=', '..=',):
            opmap = {'+=': '+', '-=': '-', '*=': '*', '/=': '/', '%=': '%', '^=': '^', '..=': '..'}
            self.pos += 1
            rhs = self.parse_expr()
            if first[0] == 'mcall':
                raise KmError("line %d: invalid assignment target" % t2.line)
            return ('compound', first, opmap[t2.value], rhs)
        targets = [first]
        while self.accept(','):
            targets.append(self.parse_suffixed())
        self.expect('=')
        exprs = [self.parse_expr()]
        while self.accept(','):
            exprs.append(self.parse_expr())
        for tg in targets:
            if tg[0] == 'mcall':
                raise KmError("invalid assignment target")
        return ('assign', targets, exprs)

    def parse_if(self):
        self.expect('if')
        clauses = []
        cond = self.parse_expr()
        self.expect('then')
        self.push_block()
        body = self.parse_block(self.ENDERS)
        self.pop_block()
        clauses.append((cond, body))
        elsebody = None
        while True:
            if self.accept('elseif'):
                cond = self.parse_expr()
                self.expect('then')
                self.push_block()
                body = self.parse_block(self.ENDERS)
                self.pop_block()
                clauses.append((cond, body))
            elif self.accept('else'):
                self.push_block()
                elsebody = self.parse_block(self.ENDERS)
                self.pop_block()
                self.expect('end')
                break
            else:
                self.expect('end')
                break
        return ('if', clauses, elsebody)

    def parse_while(self):
        self.expect('while')
        cond = self.parse_expr()
        self.expect('do')
        self.push_block()
        body = self.parse_block(self.ENDERS)
        self.pop_block()
        self.expect('end')
        return ('while', cond, body)

    def parse_repeat(self):
        self.expect('repeat')
        self.push_block()
        body = self.parse_block(self.ENDERS)
        # condition sees the block's locals in Lua
        self.expect('until')
        cond = self.parse_expr()
        self.pop_block()
        return ('repeat', body, cond)

    def parse_for(self):
        self.expect('for')
        first = self.expect_name()
        if self.accept('='):
            start = self.parse_expr()
            self.expect(',')
            stop = self.parse_expr()
            step = None
            if self.accept(','):
                step = self.parse_expr()
            self.expect('do')
            self.push_block()
            loc = self.declare_local(first)
            body = self.parse_block(self.ENDERS)
            self.pop_block()
            self.expect('end')
            return ('fornum', first, start, stop, step, body, loc)
        names = [first]
        while self.accept(','):
            names.append(self.expect_name())
        self.expect('in')
        exprs = [self.parse_expr()]
        while self.accept(','):
            exprs.append(self.parse_expr())
        self.expect('do')
        self.push_block()
        locals_ = [self.declare_local(nm) for nm in names]
        body = self.parse_block(self.ENDERS)
        self.pop_block()
        self.expect('end')
        return ('forin', locals_, exprs, body)

    def parse_funcbody(self, name_hint, self_first=False):
        self.expect('(')
        params = []
        plocs = []
        if self_first:
            params.append('self')
        isvararg = False
        if not self.check(')'):
            while True:
                t = self.peek()
                if t.kind == 'op' and t.value == '...':
                    self.pos += 1
                    isvararg = True
                    break
                pname = self.expect_name()
                if self.check(':'):
                    self.pos += 1
                    self.skip_type()
                params.append(pname)
                if not self.accept(','):
                    break
        self.expect(')')
        if self.check(':') or (self.peek().kind == 'op' and self.peek().value == ':'):
            self.pos += 1
            self.skip_type()
        self.push_block(is_func=True)
        for p in params:
            plocs.append(self.declare_local(p))
        body = self.parse_block(self.ENDERS)
        self.pop_block()
        self.expect('end')
        return ('func', name_hint, params, isvararg, body, plocs)

    def parse_funcstat(self):
        self.expect('function')
        e = ('name', self.expect_name(), self.resolve_name(self.toks[self.pos - 1].value))
        ismethod = False
        while True:
            t = self.peek()
            if t.kind == 'op' and t.value == '.':
                self.pos += 1
                e = ('index', e, ('str', self.expect_name()))
            elif t.kind == 'op' and t.value == ':':
                self.pos += 1
                e = ('index', e, ('str', self.expect_name()))
                ismethod = True
                break
            else:
                break
        name_hint = None
        fn = self.parse_funcbody(name_hint, self_first=ismethod)
        return ('funcstat', e, fn)

    def parse_local(self):
        self.expect('local')
        if self.accept('function'):
            name = self.expect_name()
            loc = self.declare_local(name)
            fn = self.parse_funcbody(name)
            return ('localfunc', loc, fn)
        names = []
        locs = []
        while True:
            nm = self.expect_name()
            if self.check(':'):
                self.pos += 1
                self.skip_type()
            names.append(nm)
            if not self.accept(','):
                break
        for nm in names:
            locs.append(self.declare_local(nm))
        exprs = []
        if self.accept('='):
            exprs.append(self.parse_expr())
            while self.accept(','):
                exprs.append(self.parse_expr())
        self.accept(';')
        return ('local', locs, exprs)

    def parse_chunk(self):
        self.push_block(is_func=True)
        body = self.parse_block(self.ENDERS)
        self.pop_block()
        t = self.peek()
        if t.kind != 'eof':
            raise KmError("line %d: unexpected %r at end of chunk" % (t.line, t.value))
        return body


def parse(src):
    return Parser(src).parse_chunk()
