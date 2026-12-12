'use strict';

// Kingmor Lua/Luau front end. Parsing is shared by the native and register backends.
// Unsupported syntax is a compile error, never a plaintext fallback.
const KW = new Set([
  'and',
  'break',
  'do',
  'else',
  'elseif',
  'end',
  'false',
  'for',
  'function',
  'if',
  'in',
  'local',
  'nil',
  'not',
  'or',
  'repeat',
  'return',
  'then',
  'true',
  'until',
  'while',
]);

class ParseError extends Error {}

function tokenize(src, startLine = 1) {
  const toks = [];
  let i = 0,
    line = startLine;
  const n = src.length;
  const isNameStart = (c) =>
    /[A-Za-z_]/.test(c) || c === '_' || c.charCodeAt(0) > 127;
  const isName = (c) => isNameStart(c) || (c >= '0' && c <= '9');
  const isDigit = (c) => c >= '0' && c <= '9';

  function longBracket(at) {
    if (src[at] !== '[') return -1;
    let j = at + 1,
      lvl = 0;
    while (src[j] === '=') {
      lvl++;
      j++;
    }
    if (src[j] === '[') return lvl;
    return -1;
  }

  function readLong(at, lvl) {
    const j = at + lvl + 2;
    const close = ']' + '='.repeat(lvl) + ']';
    const k = src.indexOf(close, j);
    if (k < 0) throw new ParseError('unterminated long string at line ' + line);
    const raw = src.slice(j, k);
    // Luau normalises CRLF, but deliberately preserves a standalone CR or
    // LF-CR sequence (unlike stock Lua). It omits only a leading LF/CRLF.
    let text = raw.replace(/\r\n/g, '\n');
    if (text.startsWith('\n')) text = text.slice(1);
    line += (raw.match(/\n/g) || []).length;
    return { text, end: k + close.length };
  }

  // Decode quoted and interpolated segments as bytes, not JavaScript Unicode
  // strings: numeric/hex escapes may intentionally contain invalid UTF-8.
  function readShort(at, delimiter, stopAtBrace) {
    let j = at,
      text = '';
    const chunks = [],
      byteRun = [];
    const flushBytes = () => {
      if (byteRun.length) {
        chunks.push(Buffer.from(byteRun));
        byteRun.length = 0;
      }
    };
    const pushByte = (byte) => {
      byteRun.push(byte);
      if (byteRun.length >= 4096) flushBytes();
    };
    const flush = () => {
      if (text) {
        flushBytes();
        chunks.push(Buffer.from(text, 'utf8'));
        text = '';
      }
    };
    while (j < n) {
      const ch = src[j];
      if (ch === delimiter || (stopAtBrace && ch === '{')) {
        flush();
        flushBytes();
        return { bytes: Buffer.concat(chunks), end: j + 1, stop: ch };
      }
      if (ch === '\n' || ch === '\r')
        throw new ParseError('unterminated string at line ' + line);
      if (ch !== '\\') {
        // Copy ordinary runs in one slice rather than retaining one string
        // node per character of a potentially multi-megabyte literal.
        const start = j++;
        while (
          j < n &&
          src[j] !== delimiter &&
          !(stopAtBrace && src[j] === '{') &&
          src[j] !== '\n' &&
          src[j] !== '\r' &&
          src[j] !== '\\'
        )
          j++;
        text += src.slice(start, j);
        continue;
      }
      const e = src[j + 1];
      j += 2;
      if (e === 'n') text += '\n';
      else if (e === 't') text += '\t';
      else if (e === 'r') text += '\r';
      else if (e === 'a') text += '\x07';
      else if (e === 'b') text += '\b';
      else if (e === 'f') text += '\f';
      else if (e === 'v') text += '\v';
      else if (e === '\n' || e === '\r') {
        if (e === '\r' && src[j] === '\n') j++;
        text += '\n';
      } else if (e === 'x') {
        const h = src.slice(j, j + 2);
        if (!/^[0-9a-fA-F]{2}$/.test(h))
          throw new ParseError('bad \\x escape at line ' + line);
        flush();
        pushByte(parseInt(h, 16));
        j += 2;
      } else if (e === 'z') {
        while (j < n && /[ \t\v\f\r\n]/.test(src[j])) j++;
      } else if (isDigit(e)) {
        let d = e,
          k = 1;
        while (k < 3 && j < n && isDigit(src[j])) {
          d += src[j];
          j++;
          k++;
        }
        const byte = parseInt(d, 10);
        if (byte > 255)
          throw new ParseError('decimal escape exceeds 255 at line ' + line);
        flush();
        pushByte(byte);
      } else if (e === 'u') {
        const k = src[j] === '{' ? src.indexOf('}', j) : -1;
        const hex = src.slice(j + 1, k);
        if (
          k < 0 ||
          !/^[0-9a-fA-F]{1,16}$/.test(hex) ||
          parseInt(hex, 16) > 0x10ffff
        )
          throw new ParseError('bad Unicode escape at line ' + line);
        const code = parseInt(hex, 16);
        // Luau permits surrogate code points and encodes them directly, unlike
        // Buffer.from(String.fromCodePoint(...)), which replaces them with U+FFFD.
        const bytes =
          code < 0x80
            ? [code]
            : code < 0x800
              ? [0xc0 | (code >> 6), 0x80 | (code & 63)]
              : code < 0x10000
                ? [
                    0xe0 | (code >> 12),
                    0x80 | ((code >> 6) & 63),
                    0x80 | (code & 63),
                  ]
                : [
                    0xf0 | (code >> 18),
                    0x80 | ((code >> 12) & 63),
                    0x80 | ((code >> 6) & 63),
                    0x80 | (code & 63),
                  ];
        flush();
        for (const byte of bytes) pushByte(byte);
        j = k + 1;
      } else if (e !== undefined) text += e;
      else throw new ParseError('unterminated string at line ' + line);
    }
    throw new ParseError('unterminated string at line ' + line);
  }

  function skipLong(at) {
    const lvl = longBracket(at);
    if (lvl < 0) return -1;
    const close = ']' + '='.repeat(lvl) + ']';
    const k = src.indexOf(close, at + lvl + 2);
    if (k < 0) throw new ParseError('unterminated long string at line ' + line);
    return k + close.length;
  }

  function interpolationEnd(at) {
    let j = at,
      depth = 1;
    while (j < n) {
      const ch = src[j];
      if (ch === '"' || ch === "'") {
        j = readShort(j + 1, ch, false).end;
        continue;
      }
      if (ch === '`') {
        j = readInterpolation(j).end;
        continue;
      }
      if (ch === '-' && src[j + 1] === '-') {
        const end = skipLong(j + 2);
        if (end >= 0) j = end;
        else {
          j += 2;
          while (j < n && src[j] !== '\n' && src[j] !== '\r') j++;
        }
        continue;
      }
      if (ch === '[') {
        const end = skipLong(j);
        if (end >= 0) {
          j = end;
          continue;
        }
      }
      if (ch === '{') depth++;
      else if (ch === '}' && --depth === 0) return j;
      j++;
    }
    throw new ParseError('unterminated interpolation at line ' + line);
  }

  function readInterpolation(at) {
    let j = at + 1, expressionLine = line;
    const segments = [],
      expressions = [];
    for (;;) {
      const part = readShort(j, '`', true);
      segments.push(part.bytes);
      if (part.stop === '`') return { segments, expressions, end: part.end };
      if (src[part.end] === '{')
        throw new ParseError('double braces in interpolation at line ' + line);
      const end = interpolationEnd(part.end);
      expressionLine += countLines(src.slice(j, part.end));
      const source = src.slice(part.end, end);
      expressions.push({ source, line: expressionLine });
      expressionLine += countLines(source);
      j = end + 1;
    }
  }

  const countLines = (text) => (text.match(/\r\n|\n\r|\r|\n/g) || []).length;

  while (i < n) {
    const c = src[i];
    if (c === '\n') {
      line++;
      i++;
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\f' || c === '\v') {
      i++;
      continue;
    }
    // comments
    if (c === '-' && src[i + 1] === '-') {
      const lvl = longBracket(i + 2);
      if (lvl >= 0) {
        i = readLong(i + 2, lvl).end;
        continue;
      }
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (isNameStart(c)) {
      let j = i;
      while (j < n && isName(src[j])) j++;
      const w = src.slice(i, j);
      toks.push({ t: KW.has(w) ? 'kw' : 'name', v: w, line });
      i = j;
      continue;
    }
    if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
      let j = i,
        value;
      if (c === '0' && /[xXbB]/.test(src[i + 1] || '')) {
        const binary = /[bB]/.test(src[i + 1]);
        j += 2;
        while (
          j < n &&
          (src[j] === '_' || (binary ? /[01]/ : /[0-9a-fA-F]/).test(src[j]))
        )
          j++;
        const digits = src.slice(i + 2, j).replace(/_/g, '');
        if (!digits) throw new ParseError('malformed number at line ' + line);
        value = parseInt(digits, binary ? 2 : 16);
      } else {
        while (j < n && (isDigit(src[j]) || src[j] === '_')) j++;
        if (src[j] === '.' && src[j + 1] !== '.') {
          j++;
          while (j < n && (isDigit(src[j]) || src[j] === '_')) j++;
        }
        if (src[j] === 'e' || src[j] === 'E') {
          j++;
          if (src[j] === '+' || src[j] === '-') j++;
          const start = j;
          while (j < n && (isDigit(src[j]) || src[j] === '_')) j++;
          if (!/[0-9]/.test(src.slice(start, j)))
            throw new ParseError('malformed exponent at line ' + line);
        }
        value = Number(src.slice(i, j).replace(/_/g, ''));
      }
      const raw = src.slice(i, j);
      if (src[j] === 'i' && (j + 1 >= n || !isName(src[j + 1]))) {
        // Luau's integer literals are signed 64-bit values, distinct from
        // doubles. Do not round through Number for values beyond 2^53.
        const digits = raw.replace(/_/g, '');
        const prefix = /^0[xX]/.test(digits)
          ? '0x'
          : /^0[bB]/.test(digits)
            ? '0b'
            : '';
        const based = !!prefix;
        if (!based && /[.eE]/.test(digits))
          throw new ParseError('malformed integer at line ' + line);
        // Strip leading zeros before the bound check: Luau accepts arbitrarily
        // many of them, while avoiding a BigInt parse of an unbounded number.
        const significant =
          (based ? digits.slice(2) : digits).replace(/^0+/, '') || '0';
        const maxDigits = prefix === '0x' ? 16 : prefix === '0b' ? 64 : 19;
        if (significant.length > maxDigits)
          throw new ParseError('integer overflow at line ' + line);
        let integer;
        try {
          integer = BigInt(prefix + significant);
        } catch {
          throw new ParseError('malformed integer at line ' + line);
        }
        const limit = based ? (1n << 64n) - 1n : (1n << 63n) - 1n;
        if (integer > limit)
          throw new ParseError('integer overflow at line ' + line);
        toks.push({ t: 'int', v: BigInt.asIntN(64, integer).toString(), line });
        i = j + 1;
        continue;
      }
      if (j < n && isName(src[j]))
        throw new ParseError('malformed number at line ' + line);
      toks.push({ t: 'num', v: value, raw, line });
      i = j;
      continue;
    }
    if (c === '"' || c === "'") {
      const tokenLine = line;
      const part = readShort(i + 1, c, false);
      line += countLines(src.slice(i, part.end));
      toks.push({ t: 'str', v: part.bytes, line: tokenLine });
      i = part.end;
      continue;
    }
    if (c === '`') {
      const tokenLine = line;
      const part = readInterpolation(i);
      line += countLines(src.slice(i, part.end));
      toks.push({ t: 'interp', v: part, line: tokenLine });
      i = part.end;
      continue;
    }
    if (c === '[') {
      const lvl = longBracket(i);
      if (lvl >= 0) {
        const tokenLine = line;
        const r = readLong(i, lvl);
        toks.push({ t: 'str', v: r.text, line: tokenLine });
        i = r.end;
        continue;
      }
    }
    // operators
    const three = src.substr(i, 3);
    const two = src.substr(i, 2);
    // 3-char ops before 2-char, 2-char (including Luau +=, -=, ..=) before
    // single-char. Otherwise `+=` is split into `+` and `=` and V11 dies with
    // "expression is not a statement".
    if (three === '...' || three === '..=' || three === '//=') {
      toks.push({ t: 'op', v: three, line });
      i += 3;
      continue;
    }
    if (
      two === '==' ||
      two === '~=' ||
      two === '<=' ||
      two === '>=' ||
      two === '..' ||
      two === '::' ||
      two === '//' ||
      two === '->' ||
      two === '/=' ||
      two === '+=' ||
      two === '-=' ||
      two === '*=' ||
      two === '%=' ||
      two === '^='
    ) {
      toks.push({ t: 'op', v: two, line });
      i += 2;
      continue;
    }
    if ('+-*/%^#<>=(){}[];:,.?|&@'.includes(c)) {
      toks.push({ t: 'op', v: c, line });
      i++;
      continue;
    }
    throw new ParseError(
      'unexpected character ' + JSON.stringify(c) + ' at line ' + line,
    );
  }
  toks.push({ t: 'eof', v: '<eof>', line });
  return toks;
}

// ---------------------------------------------------------------------------
const BINPREC = {
  or: [1, 1],
  and: [2, 2],
  '<': [3, 3],
  '>': [3, 3],
  '<=': [3, 3],
  '>=': [3, 3],
  '~=': [3, 3],
  '==': [3, 3],
  '..': [5, 4], // right assoc
  '+': [6, 6],
  '-': [6, 6],
  '*': [7, 7],
  '/': [7, 7],
  '//': [7, 7],
  '%': [7, 7],
  '^': [10, 9], // right assoc
};
const UNARY_PREC = 8;

class Parser {
  constructor(src, startLine) {
    this.toks = tokenize(src, startLine);
    this.p = 0;
  }
  peek(k = 0) {
    return this.toks[this.p + k];
  }
  next() {
    return this.toks[this.p++];
  }
  isOp(v) {
    const t = this.peek();
    return t.t === 'op' && t.v === v;
  }
  isKw(v) {
    const t = this.peek();
    return t.t === 'kw' && t.v === v;
  }
  acceptOp(v) {
    if (this.isOp(v)) {
      this.p++;
      return true;
    }
    return false;
  }
  acceptKw(v) {
    if (this.isKw(v)) {
      this.p++;
      return true;
    }
    return false;
  }
  expectOp(v) {
    if (!this.acceptOp(v)) this.fail('expected ' + v);
  }
  expectKw(v) {
    if (!this.acceptKw(v)) this.fail('expected ' + v);
  }
  fail(msg) {
    const t = this.peek() || this.toks[this.toks.length - 1];
    const error = new ParseError(
      msg + ' near ' + JSON.stringify(t.v) + ' (line ' + t.line + ')',
    );
    error.line = t.line;
    throw error;
  }
  // Luau types are erased at runtime. Parse their structure instead of
  // scanning to a guessed delimiter: the latter could swallow real statements
  // after a return annotation and silently change a script's behaviour.
  skipType() {
    if (this.isOp('|') || this.isOp('&')) this.p++; // leading union/intersection
    this.skipTypeAtom();
    while (this.acceptOp('?')) {}
    while (this.isOp('|') || this.isOp('&')) {
      this.p++;
      this.skipTypeAtom();
      while (this.acceptOp('?')) {}
    }
  }
  skipTypeAtom() {
    const t = this.peek();
    if (this.isOp('@')) {
      this.skipAttributes();
      this.skipTypeAtom();
      return;
    }
    if (this.acceptOp('...')) {
      this.skipType();
      return;
    }
    if (this.isOp('<')) {
      this.skipGenericParams();
      if (!this.isOp('(')) this.fail('expected function type');
      this.skipTypeAtom();
      return;
    }
    if (this.acceptOp('(')) {
      if (!this.isOp(')')) {
        for (;;) {
          if (this.peek().t === 'name' && this.peek(1).v === ':') {
            this.p += 2;
          }
          this.skipType();
          if (!this.acceptOp(',')) break;
          if (this.isOp(')')) break;
        }
      }
      this.expectOp(')');
      if (this.acceptOp('->')) this.skipType();
      return;
    }
    if (this.acceptOp('{')) {
      while (!this.isOp('}')) {
        if (
          this.peek().t === 'name' &&
          ['read', 'write'].includes(this.peek().v) &&
          this.peek(1).v !== ':'
        )
          this.p++;
        if (this.acceptOp('[')) {
          this.skipType();
          this.expectOp(']');
          this.expectOp(':');
          this.skipType();
        } else if (this.peek().t === 'name' && this.peek(1).v === ':') {
          this.p += 2;
          this.skipType();
        } else this.skipType();
        if (!this.acceptOp(',') && !this.acceptOp(';')) break;
      }
      this.expectOp('}');
      return;
    }
    if (
      t.t === 'str' ||
      (t.t === 'kw' && ['nil', 'true', 'false'].includes(t.v))
    ) {
      this.p++;
      return;
    }
    if (t.t !== 'name') this.fail('expected type');
    this.p++;
    if (t.v === 'typeof' && this.acceptOp('(')) {
      this.parseExpr();
      this.expectOp(')');
      return;
    }
    while (this.acceptOp('.')) {
      if (this.peek().t !== 'name') this.fail('expected type name');
      this.p++;
    }
    if (this.acceptOp('<')) {
      if (!this.isOp('>')) {
        do {
          this.skipType();
        } while (this.acceptOp(','));
      }
      this.expectOp('>');
    }
    this.acceptOp('...'); // generic type pack, e.g. T...
  }
  skipGenericParams() {
    this.expectOp('<');
    if (!this.isOp('>')) {
      do {
        if (this.peek().t !== 'name') this.fail('expected generic parameter');
        this.p++;
        this.acceptOp('...');
        if (this.acceptOp('=')) this.skipType();
      } while (this.acceptOp(','));
    }
    this.expectOp('>');
  }
  maybeReturnType() {
    if (this.acceptOp(':')) this.skipType();
  }
  maybeParamType() {
    if (this.acceptOp(':')) this.skipType();
  }
  skipAttributes() {
    const seen = new Set();
    const one = (inList) => {
      const name = this.next();
      if (
        name.t !== 'name' ||
        !['native', 'checked', 'deprecated'].includes(name.v) ||
        seen.has(name.v)
      )
        this.fail('unsupported or duplicate attribute');
      seen.add(name.v);
      // Only list-form @deprecated accepts an argument, which must be a
      // literal table. Never evaluate attribute arguments as source code.
      if (inList && (this.isOp('{') || this.isOp('('))) {
        if (name.v !== 'deprecated')
          this.fail('unexpected attribute arguments');
        const args = this.parseCallArgs();
        if (args.length !== 1 || args[0].type !== 'Table')
          this.fail('invalid attribute arguments');
        for (const field of args[0].fields) {
          const key =
            field.k && field.k.type === 'Str' ? String(field.k.v) : '';
          if (!['use', 'reason'].includes(key) || field.v.type !== 'Str')
            this.fail('invalid attribute arguments');
        }
      }
    };
    do {
      this.expectOp('@');
      if (this.acceptOp('[')) {
        one(true);
        while (this.acceptOp(',')) one(true);
        this.expectOp(']');
      } else one(false);
    } while (this.isOp('@'));
  }
  skipExplicitTypes() {
    this.expectOp('<');
    this.expectOp('<');
    if (!this.isOp('>'))
      do {
        this.skipType();
      } while (this.acceptOp(','));
    this.expectOp('>');
    this.expectOp('>');
  }

  // ---------------- statements ----------------
  parseChunk() {
    const body = this.parseBlock(new Set(['<eof>']));
    if (this.peek().t !== 'eof') this.fail('unexpected token');
    return { type: 'Chunk', body };
  }
  blockEnds(set) {
    const t = this.peek();
    if (t.t === 'eof') return true;
    if (t.t === 'kw' && set.has(t.v)) return true;
    return false;
  }
  parseBlock(enders) {
    const body = [];
    while (!this.blockEnds(enders)) {
      if (this.isKw('return')) {
        body.push(this.parseReturn());
        break;
      }
      const s = this.parseStat();
      if (s) body.push(s);
    }
    return body;
  }
  parseReturn() {
    this.expectKw('return');
    const exprs = [];
    const t = this.peek();
    const stop =
      t.t === 'eof' ||
      (t.t === 'kw' && ['end', 'else', 'elseif', 'until'].includes(t.v)) ||
      (t.t === 'op' && t.v === ';');
    if (!stop) exprs.push(...this.parseExprList());
    this.acceptOp(';');
    return { type: 'Return', exprs };
  }
  parseStat() {
    const t = this.peek();
    if (t.t === 'op' && t.v === ';') {
      this.p++;
      return null;
    }
    // Attributes affect analysis/code generation, not ordinary execution.
    // Keep the actual function in the VM; do not fall back to decoded source.
    if (this.isOp('@')) {
      this.skipAttributes();
      if (this.isKw('function')) return this.parseFuncStat();
      if (this.isKw('local') && this.peek(1).v === 'function')
        return this.parseLocal();
      if (this.peek().v === 'const' && this.peek(1).v === 'function')
        return this.parseLocal(true);
      if (this.peek().v === 'export' && this.peek(1).v === 'function')
        return this.parseExportValue();
      this.fail('expected function after attribute');
    }
    // `type`, `export` and `const` are contextual identifiers.
    const startsType = (i) =>
      this.peek(i).t === 'name' || this.peek(i).v === 'function';
    if (
      t.t === 'name' &&
      ((t.v === 'type' && startsType(1)) ||
        (t.v === 'export' && this.peek(1).v === 'type' && startsType(2)))
    ) {
      const exported = t.v === 'export';
      if (exported) this.p++;
      this.p++; // type
      if (this.acceptKw('function')) {
        if (this.next().t !== 'name') this.fail('expected type function name');
        this.parseFuncBody(false); // type functions do not run in the program
        return { type: 'TypeFunction', exported };
      }
      this.p++; // alias name
      if (this.isOp('<')) this.skipGenericParams();
      this.expectOp('=');
      this.skipType();
      return { type: 'TypeAlias', exported };
    }
    if (
      t.t === 'name' &&
      t.v === 'export' &&
      ['local', 'const', 'function'].includes(this.peek(1).v)
    )
      return this.parseExportValue();
    if (
      t.t === 'name' &&
      t.v === 'const' &&
      (this.peek(1).t === 'name' || this.peek(1).v === 'function')
    )
      return this.parseLocal(true);
    // `continue` is contextual: it can also be a local, field or function.
    if (t.t === 'name' && t.v === 'continue') {
      const next = this.peek(1);
      if (
        !(
          next.t === 'str' ||
          (next.t === 'op' &&
            ([
              '(',
              '{',
              '.',
              ':',
              '[',
              '=',
              ',',
              '+=',
              '-=',
              '*=',
              '/=',
              '//=',
              '%=',
              '^=',
              '..=',
            ].includes(next.v) ||
              (next.v === '<' && this.peek(2).v === '<')))
        )
      ) {
        this.p++;
        return { type: 'Continue' };
      }
    }
    if (t.t === 'kw') {
      switch (t.v) {
        case 'if':
          return this.parseIf();
        case 'while':
          return this.parseWhile();
        case 'do': {
          this.p++;
          const body = this.parseBlock(new Set(['end']));
          this.expectKw('end');
          return { type: 'Do', body };
        }
        case 'for':
          return this.parseFor();
        case 'repeat':
          return this.parseRepeat();
        case 'function':
          return this.parseFuncStat();
        case 'local':
          return this.parseLocal();
        case 'break':
          this.p++;
          return { type: 'Break' };
      }
    }
    // expression statement / assignment
    const first = this.parseSuffixed();
    if (this.isOp('=') || this.isOp(',')) {
      const targets = [first];
      while (this.acceptOp(',')) targets.push(this.parseSuffixed());
      this.expectOp('=');
      const exprs = this.parseExprList();
      return { type: 'Assign', targets, exprs };
    }
    // compound assignment (Luau): a += 1  / a ..= b
    const ct = this.peek();
    if (
      ct.t === 'op' &&
      ['+=', '-=', '*=', '/=', '%=', '^=', '..=', '//='].includes(ct.v)
    ) {
      this.p++;
      const rhs = this.parseExpr();
      const op = ct.v.slice(0, ct.v.length - 1);
      return { type: 'CompoundAssign', target: first, op, rhs };
    }
    if (first.type !== 'Call' && first.type !== 'Method')
      this.fail('syntax error: expression is not a statement');
    return { type: 'CallStat', call: first };
  }
  parseIfCondition() {
    const isConst =
      this.peek().t === 'name' &&
      this.peek().v === 'const' &&
      this.peek(1).t === 'name';
    if (this.isKw('local') || isConst) {
      this.p++;
      const name = this.next();
      if (name.t !== 'name') this.fail('expected conditional local name');
      this.maybeParamType();
      this.expectOp('=');
      const init = this.parseExpr();
      return {
        cond: { type: 'Name', name: name.v },
        binding: { name: name.v, init, isConst },
      };
    }
    return { cond: this.parseExpr() };
  }
  parseIf() {
    this.expectKw('if');
    const clauses = [];
    const first = this.parseIfCondition();
    this.expectKw('then');
    clauses.push({
      ...first,
      body: this.parseBlock(new Set(['elseif', 'else', 'end'])),
    });
    let orelse = null;
    for (;;) {
      if (this.acceptKw('elseif')) {
        const next = this.parseIfCondition();
        this.expectKw('then');
        clauses.push({
          ...next,
          body: this.parseBlock(new Set(['elseif', 'else', 'end'])),
        });
        continue;
      }
      if (this.acceptKw('else')) {
        orelse = this.parseBlock(new Set(['end']));
        continue;
      }
      break;
    }
    this.expectKw('end');
    return { type: 'If', clauses, orelse };
  }
  parseWhile() {
    this.expectKw('while');
    const cond = this.parseExpr();
    this.expectKw('do');
    const body = this.parseBlock(new Set(['end']));
    this.expectKw('end');
    return { type: 'While', cond, body };
  }
  parseRepeat() {
    this.expectKw('repeat');
    const body = this.parseBlock(new Set(['until']));
    this.expectKw('until');
    const cond = this.parseExpr();
    return { type: 'Repeat', body, cond };
  }
  parseFor() {
    this.expectKw('for');
    const n1 = this.next();
    if (n1.t !== 'name') this.fail('expected identifier');
    if (this.isOp(':')) this.maybeParamType();
    if (this.acceptOp('=')) {
      const start = this.parseExpr();
      this.expectOp(',');
      const stop = this.parseExpr();
      let step = null;
      if (this.acceptOp(',')) step = this.parseExpr();
      this.expectKw('do');
      const body = this.parseBlock(new Set(['end']));
      this.expectKw('end');
      return { type: 'NumFor', name: n1.v, start, stop, step, body };
    }
    const names = [n1.v];
    while (this.acceptOp(',')) {
      const nx = this.next();
      if (nx.t !== 'name') this.fail('expected identifier');
      if (this.isOp(':')) this.maybeParamType();
      names.push(nx.v);
    }
    this.expectKw('in');
    const exprs = this.parseExprList();
    this.expectKw('do');
    const body = this.parseBlock(new Set(['end']));
    this.expectKw('end');
    return { type: 'GenFor', names, exprs, body };
  }
  parseFuncStat() {
    this.expectKw('function');
    // funcname: Name {'.' Name} [':' Name]
    let node = { type: 'Name', name: null };
    const first = this.next();
    if (first.t !== 'name') this.fail('expected function name');
    node = { type: 'Name', name: first.v };
    let isMethod = false;
    for (;;) {
      if (this.acceptOp('.')) {
        const k = this.next();
        if (k.t !== 'name') this.fail('expected field name');
        node = { type: 'Index', obj: node, key: { type: 'Str', v: k.v } };
        continue;
      }
      if (this.acceptOp(':')) {
        const k = this.next();
        if (k.t !== 'name') this.fail('expected method name');
        node = { type: 'Index', obj: node, key: { type: 'Str', v: k.v } };
        isMethod = true;
      }
      break;
    }
    const fn = this.parseFuncBody(isMethod);
    return { type: 'Assign', targets: [node], exprs: [fn] };
  }
  parseExportValue() {
    this.p++; // contextual `export`
    if (this.acceptKw('function')) {
      const nm = this.next();
      if (nm.t !== 'name') this.fail('expected exported function name');
      return {
        type: 'LocalFunc',
        name: nm.v,
        func: this.parseFuncBody(false),
        isConst: true,
        exported: true,
      };
    }
    const isConst = this.peek().v === 'const';
    const declaration = this.parseLocal(isConst);
    if (declaration.type !== 'Local') this.fail('expected exported variables');
    declaration.exported = true;
    return declaration;
  }
  parseLocal(isConst = false) {
    if (isConst)
      this.p++; // contextual `const`
    else this.expectKw('local');
    if (this.acceptKw('function')) {
      const nm = this.next();
      if (nm.t !== 'name') this.fail('expected name');
      const fn = this.parseFuncBody(false);
      return { type: 'LocalFunc', name: nm.v, func: fn, isConst };
    }
    const names = [];
    for (;;) {
      const nm = this.next();
      if (nm.t !== 'name') this.fail('expected name');
      if (this.isOp(':')) this.maybeParamType();
      names.push(nm.v);
      if (!this.acceptOp(',')) break;
    }
    let exprs = [];
    if (this.acceptOp('=')) exprs = this.parseExprList();
    if (
      isConst &&
      (!exprs.length ||
        exprs.length > names.length ||
        (exprs.length < names.length && !isMultiExpr(exprs[exprs.length - 1])))
    )
      this.fail('constant needs an initializer');
    return { type: 'Local', names, exprs, isConst };
  }
  parseFuncBody(isMethod) {
    if (this.isOp('<')) this.skipGenericParams();
    this.expectOp('(');
    const params = [];
    let isVararg = false;
    if (!this.isOp(')')) {
      for (;;) {
        if (this.acceptOp('...')) {
          isVararg = true;
          if (this.isOp(':')) {
            this.p++;
            this.skipType();
          }
          break;
        }
        const nm = this.next();
        if (nm.t !== 'name') this.fail('expected parameter name');
        if (this.isOp(':')) this.maybeParamType();
        params.push(nm.v);
        if (!this.acceptOp(',')) break;
      }
    }
    this.expectOp(')');
    this.maybeReturnType();
    const body = this.parseBlock(new Set(['end']));
    this.expectKw('end');
    if (isMethod) params.unshift('self');
    return { type: 'Func', params, isVararg, body };
  }

  // ---------------- expressions ----------------
  parseExprList() {
    const list = [this.parseExpr()];
    while (this.acceptOp(',')) list.push(this.parseExpr());
    return list;
  }
  parseExpr(limit = 0) {
    let left;
    const t = this.peek();
    if (
      (t.t === 'kw' && t.v === 'not') ||
      (t.t === 'op' && (t.v === '-' || t.v === '#'))
    ) {
      this.p++;
      const operand = this.parseExpr(UNARY_PREC);
      // Luau folds a minus immediately applied to an integer literal, but
      // not to a parenthesized value or another unary expression.
      left =
        t.v === '-' && operand.type === 'Int'
          ? {
              type: 'IntNeg',
              v: BigInt.asIntN(64, -BigInt(operand.v)).toString(),
            }
          : { type: 'Un', op: t.v, e: operand };
    } else {
      left = this.parseSimple();
      if (this.acceptOp('::')) {
        this.skipType();
        // An asserted call/vararg is a single value in Luau.
        left = { type: 'Paren', e: left };
      }
    }
    for (;;) {
      const cur = this.peek();
      const op = cur.t === 'op' || cur.t === 'kw' ? cur.v : null;
      const prec = op && BINPREC[op];
      if (!prec || prec[0] <= limit) break;
      this.p++;
      const right = this.parseExpr(prec[1]);
      left = { type: 'Bin', op, l: left, r: right };
    }
    return left;
  }
  parseSimple() {
    const t = this.peek();
    if (this.isOp('@')) {
      this.skipAttributes();
      this.expectKw('function');
      return this.parseFuncBody(false);
    }
    if (t.t === 'num') {
      this.p++;
      return { type: 'Num', v: t.v, raw: t.raw };
    }
    if (t.t === 'int') {
      this.p++;
      return { type: 'Int', v: t.v };
    }
    if (t.t === 'str') {
      this.p++;
      return { type: 'Str', v: t.v };
    }
    if (t.t === 'interp') {
      this.p++;
      return this.parseInterpolation(t.v);
    }
    if (t.t === 'kw') {
      if (t.v === 'nil') {
        this.p++;
        return { type: 'Nil' };
      }
      if (t.v === 'true') {
        this.p++;
        return { type: 'True' };
      }
      if (t.v === 'false') {
        this.p++;
        return { type: 'False' };
      }
      if (t.v === 'function') {
        this.p++;
        return this.parseFuncBody(false);
      }
      if (t.v === 'if') return this.parseIfExpr();
    }
    if (t.t === 'op' && t.v === '...') {
      this.p++;
      return { type: 'Vararg' };
    }
    if (t.t === 'op' && t.v === '{') {
      this.p++;
      return this.parseTableBody();
    }
    return this.parseSuffixed();
  }
  parseInterpolation(value) {
    if (!value.expressions.length) return { type: 'Str', v: value.segments[0] };
    const format = [];
    const args = [];
    for (let i = 0; i < value.segments.length; i++) {
      const segment = [];
      for (const byte of value.segments[i]) {
        segment.push(byte);
        if (byte === 37) segment.push(byte); // '%' in a format string
      }
      format.push(Buffer.from(segment));
      if (i < value.expressions.length) {
        format.push(Buffer.from('%*'));
        const { source, line } = value.expressions[i];
        const parser = new Parser(source, line);
        const expr = parser.parseExpr();
        if (parser.peek().t !== 'eof')
          parser.fail('unexpected token in interpolation');
        args.push({ type: 'Paren', e: expr });
      }
    }
    // Luau itself lowers interpolation to the string :format method with %*.
    // Parentheses force each interpolation and the whole expression to one
    // value; calling global tostring would be observably different.
    return {
      type: 'Paren',
      e: {
        type: 'Method',
        obj: { type: 'Str', v: Buffer.concat(format) },
        name: 'format',
        args,
      },
    };
  }
  parseIfExpr() {
    // Luau: if c then a elseif c2 then a2 else b
    this.expectKw('if');
    const clauses = [];
    const first = this.parseIfCondition();
    this.expectKw('then');
    clauses.push({ ...first, val: this.parseExpr() });
    while (this.acceptKw('elseif')) {
      const next = this.parseIfCondition();
      this.expectKw('then');
      clauses.push({ ...next, val: this.parseExpr() });
    }
    // Luau requires a final else. After parsing its value, stop: a following
    // elseif or else belongs to an enclosing conditional, not this expression.
    this.expectKw('else');
    const orelse = this.parseExpr();
    return { type: 'IfExpr', clauses, orelse };
  }
  parsePrimaryExpr() {
    const t = this.peek();
    if (t.t === 'name') {
      this.p++;
      return { type: 'Name', name: t.v };
    }
    if (t.t === 'op' && t.v === '(') {
      this.p++;
      const e = this.parseExpr();
      this.expectOp(')');
      return { type: 'Paren', e };
    }
    return this.fail('unexpected symbol');
  }
  parseSuffixed() {
    let e = this.parsePrimaryExpr();
    for (;;) {
      if (this.isOp('<') && this.peek(1).v === '<') {
        this.skipExplicitTypes();
        // An instantiation is a single-valued expression, even when its base
        // happens to be a call returning multiple values.
        e = { type: 'Paren', e };
        continue;
      }
      if (this.acceptOp('.')) {
        const k = this.next();
        if (k.t !== 'name') this.fail('expected field name');
        e = { type: 'Index', obj: e, key: { type: 'Str', v: k.v } };
        continue;
      }
      if (this.acceptOp('[')) {
        const k = this.parseExpr();
        this.expectOp(']');
        e = { type: 'Index', obj: e, key: k };
        continue;
      }
      if (this.acceptOp(':')) {
        const nm = this.next();
        if (nm.t !== 'name') this.fail('expected method name');
        if (this.isOp('<') && this.peek(1).v === '<') this.skipExplicitTypes();
        const args = this.parseCallArgs();
        e = { type: 'Method', obj: e, name: nm.v, args };
        continue;
      }
      if (this.isOp('(') || this.isOp('{') || this.peek().t === 'str') {
        const args = this.parseCallArgs();
        e = { type: 'Call', fn: e, args };
        continue;
      }
      break;
    }
    return e;
  }
  parseCallArgs() {
    const t = this.peek();
    if (t.t === 'str') {
      this.p++;
      return [{ type: 'Str', v: t.v }];
    }
    if (this.acceptOp('{')) return [this.parseTableBody()];
    this.expectOp('(');
    if (this.acceptOp(')')) return [];
    const args = this.parseExprList();
    this.expectOp(')');
    return args;
  }
  parseTableBody() {
    // after '{' consumed
    const fields = [];
    while (!this.isOp('}')) {
      if (this.acceptOp('[')) {
        const k = this.parseExpr();
        this.expectOp(']');
        this.expectOp('=');
        fields.push({ k, v: this.parseExpr() });
      } else if (
        this.peek().t === 'name' &&
        this.peek(1).t === 'op' &&
        this.peek(1).v === '='
      ) {
        const nm = this.next().v;
        this.p++; // '='
        fields.push({ k: { type: 'Str', v: nm }, v: this.parseExpr() });
      } else {
        fields.push({ k: null, v: this.parseExpr() });
      }
      if (!this.acceptOp(',') && !this.acceptOp(';')) break;
    }
    this.expectOp('}');
    return { type: 'Table', fields };
  }
}

function parse(src) {
  const p = new Parser(src);
  return p.parseChunk();
}

module.exports = { parse, tokenize, ParseError };
