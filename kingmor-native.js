'use strict';

// AOT lowering of *verified Kingmor bytecode*, not a source-text fallback.
// Eligible prototypes use native scalar registers and structured control flow;
// non-lexical CFGs use basic-block dispatch and others retain the same VM.
// Templates use generated
// identifiers and are encrypted with the bytecode image. Numeric specialization is optional; the Kingmor engine keeps user string
// literals in the encrypted constant pool rather than in compiler input.
// Keep open results as a native expression until their immediate consumer.
// CALL(...), CALLM(...), return ..., and {...} chains have no intervening
// bytecode effects. Do not fuse across an independently reachable boundary.
const OPEN = -1;
function nativeIR(original, O) {
  const jumpField = op => [O.JMP, O.JMPF, O.JMPF_KEEP, O.JMPT_KEEP].includes(op) ? 1 :
    [O.FORPREP, O.FORLOOP].includes(op) ? 2 : [O.TFORCALL, O.TFORCALLC].includes(op) ? 3 : 0;
  const targets = new Set(original.flatMap(ins => jumpField(ins[0]) ? [ins[jumpField(ins[0])]] : []));
  const code = [], positions = new Int32Array(original.length + 2);
  for (let i = 0; i < original.length; i++) {
    const first = original[i], [op, a, b] = first;
    let group = null, last = i;
    if ((op === O.VARARG && a === 0) || (op === O.CALL && b === 255)) {
      const steps = [first];
      let offset = op === O.CALL ? -a - 1 : 0;
      let need = op === O.CALL ? a + 1 : 0, scratch = need;
      for (let j = i + 1; j < original.length && !targets.has(j + 1); j++) {
        const next = original[j], [kind, fixed, want, expand] = next;
        if (kind === O.CALLM || (kind === O.TAILCALL && want === 1)) {
          need = Math.max(need, fixed + 1 - offset);
          scratch = Math.max(scratch, fixed + 2);
          offset -= fixed + 1; steps.push(next);
          if (kind === O.TAILCALL || want !== 255) {
            group = { steps, need, scratch, delta: offset + want, terminal: kind === O.TAILCALL };
            last = j; break;
          }
        } else if (kind === O.RETURNM) {
          need = Math.max(need, fixed - offset); scratch = Math.max(scratch, fixed + 1);
          steps.push(next); group = { steps, need, scratch, terminal: true }; last = j; break;
        } else if (kind === O.SETLIST && expand !== 0) {
          need = Math.max(need, fixed + 1 - offset); scratch = Math.max(scratch, fixed + 2);
          steps.push(next); group = { steps, need, scratch, delta: offset - fixed, terminal: false }; last = j; break;
        } else break;
      }
    }
    positions[i + 1] = code.length + 1;
    if (group) { code.push([OPEN, group, 0, 0]); i = last; }
    else code.push(first.slice());
  }
  positions[original.length + 1] = code.length + 1;
  for (const ins of code) {
    const field = jumpField(ins[0]);
    if (field) {
      if (!positions[ins[field]]) return null;
      ins[field] = positions[ins[field]];
    }
  }
  return code;
}

// Copy-propagate private scalar temporaries within straight-line regions.
// Only scalar/literal aliases are deferred: table/upvalue reads, calls and
// metamethod operations execute at the original point and in the original
// order. Materialize dependent aliases before a source register is overwritten,
// and flush at every control-flow boundary. No user locals/cells are elided.
function scalarCopies(source) {
  const {renameOutsideStrings} = require('./kingmor-lua');
  const aliases = Object.create(null), out = [];
  const replace = text => renameOutsideStrings(text, aliases);
  const consumeStack = text => {
    for (const m of text.matchAll(/\bs(\d+)\b/g)) delete aliases['s' + m[1]];
  };
  const flush = () => {
    for (const [name,value] of Object.entries(aliases)) out.push(name+'='+value);
    for (const name of Object.keys(aliases)) delete aliases[name];
  };
  const write = name => {
    delete aliases[name];
    for (const [other,value] of Object.entries(aliases)) if (value === name) { out.push(other+'='+name); delete aliases[other]; }
  };
  for (const line of source.split('\n')) {
    if (!line) continue;
    let match;
    if (!line.includes(';') && (match = /^([rs]\d+)=(.+)$/.exec(line))) {
      const [,name,value] = match, rhs = replace(value);
      if (!(name[0] === 's' && /^s\d+$/.test(value))) consumeStack(value);
      if (rhs === name) { delete aliases[name]; continue; }
      write(name);
      if (name[0] === 's' && /^(?:[rsquv]\d+|K\[\d+\]|"(?:[^"\\]|\\.)*"|true|false|nil|(?:-?\d+(?:\.\d*)?(?:e[+-]?\d+)?))$/i.test(rhs)) {
        aliases[name] = /^(?:[rsquv]\d+|K\[\d+\]|"(?:[^"\\]|\\.)*")$/.test(rhs) ? rhs : '('+rhs+')';
      } else if (name[0] === 'r' && out.length && out[out.length - 1] === name + '=nil' && !new RegExp('\\b' + name + '\\b').test(rhs)) {
        out[out.length - 1] = name + '=' + rhs;
      } else out.push(name+'='+rhs);
    } else if (!line.includes(';') && (match = /^(?:(s\d+(?:,s\d+)+)=)?(s\d+)\(([^\n]*)\)$/.exec(line))) {
      const [,lhs,fnSlot,args] = match;
      const fnExpr = replace(fnSlot);
      const safeFn = fnExpr.startsWith('"') ? '(' + fnExpr + ')' : fnExpr;
      const call = safeFn + '(' + replace(args) + ')';
      consumeStack(fnSlot + '(' + args + ')');
      if (lhs) {
        for (const m of lhs.matchAll(/\bs(\d+)\b/g)) write('s' + m[1]);
        out.push(lhs + '=' + call);
      } else out.push(call);
    } else if (!line.includes(';') && (match = /^do local step,limit,init=N\((s\d+)\),N\((s\d+)\),N\((s\d+)\)$/.exec(line))) {
      const bound = slot => {
        const v = replace(slot);
        return /^\(-?\d+(?:\.\d*)?(?:e[+-]?\d+)?\)$/i.test(v) ? v.slice(1, -1) : 'N(' + v + ')';
      };
      const stepExpr = bound(match[1]), limitExpr = bound(match[2]), initExpr = bound(match[3]);
      consumeStack(line);
      flush();
      out.push(`do local step,limit,init=${stepExpr},${limitExpr},${initExpr}`);
    } else if (!line.includes(';') && /^(?:[rsv]\d+|E)\[[^\n]+\]=/.test(line)) {
      out.push(replace(line));
      consumeStack(line);
    } else if (!line.includes(';') && /^(?:r\d+\.v|u\d+\.v|do [^\n]+)=s\d+(?: end)?$/.test(line)) {
      out.push(replace(line));
      consumeStack(line);
    } else if (line === 'v0=G and G(1) or E') {
      for (const [other,value] of Object.entries(aliases)) if (/\bv0\b/.test(value)) { out.push(other+'='+value); delete aliases[other]; }
      out.push(line);
    } else if (/^return(?: |$)/.test(line)) {
      out.push(replace(line));
      for (const name of Object.keys(aliases)) delete aliases[name];
    } else {
      flush(); out.push(line);
    }
  }
  flush();
  return out.join('\n');
}

module.exports = function lowerNative(p, O, options = {}) {
  // Keep compiler/register limits, but do not send an ordinary large frame
  // callback into a per-instruction VM at the old 3,000-instruction cliff.
  if (p.code.length > (options.coldRoot ? 3000 : 20000) || p.maxRegs > 200 || p.upvals.length > 140) return null;
  const code = nativeIR(p.code, O);
  if (!code) return null;
  const n = code.length;
  const binary = new Map([
    [O.ADD, '+'], [O.SUB, '-'], [O.MUL, '*'], [O.DIV, '/'], [O.MOD, '%'],
    [O.POW, '^'], [O.CONCAT, '..'], [O.EQ, '=='], [O.LT, '<'],
    [O.LE, '<='], [O.GT, '>'], [O.GE, '>='],
  ]);
  const loads = new Set([O.LOADK, O.LOADNIL, O.LOADBOOL, O.GETGLOBAL,
    O.GETLOCAL, O.GETUPVAL, O.GETCELL, O.NEWTABLE, O.CLOSURE, O.DUP]);
  const stores = new Set([O.SETGLOBAL, O.SETLOCAL, O.SETUPVAL, O.SETCELL]);
  const heights = new Int32Array(n + 1).fill(-1), work = [[1, 0]];
  const leaders = new Set([1]);
  let maxStack = 0, scratch = 0;
  const outgoing = (pc, h) => {
    const [op, a, b, c] = code[pc - 1];
    let delta = 0, need = 0;
    if (op === OPEN) return h < a.need ? null : a.terminal ? [] : [[pc + 1, h + a.delta]];
    if (loads.has(op)) { delta = 1; if (op === O.DUP) need = 1; }
    else if (stores.has(op)) { delta = -1; need = 1; }
    else if (binary.has(op) || op === O.IDIV || op === O.GETTABLE) { delta = -1; need = 2; }
    else if ([O.UNM, O.NOT, O.LEN, O.SELF].includes(op)) { need = 1; if (op === O.SELF) delta = 1; }
    else if (op === O.SETTABLE) { delta = -3; need = 3; }
    else if (op === O.SETLIST) { if (c !== 0) return null; delta = -a; need = a + 1; }
    else if (op === O.POP) { delta = -a; need = a; }
    else if (op === O.CALL) { if (b === 255) return null; delta = b - a - 1; need = a + 1; }
    else if (op === O.RETURN) { if (h < a) return null; return []; }
    else if (op === O.TAILCALL) { if (b !== 0 || h < a + 1) return null; return []; }
    else if (op === O.JMP) return [[a, h]];
    else if (op === O.JMPF) { if (h < 1) return null; return [[a, h - 1], [pc + 1, h - 1]]; }
    else if (op === O.JMPF_KEEP || op === O.JMPT_KEEP) {
      if (h < 1) return null;
      return [[a, h], [pc + 1, h - 1]];
    } else if (op === O.FORPREP) {
      if (h < 3) return null;
      return [[b, h - 3], [pc + 1, h - 3]];
    } else if (op === O.FORLOOP) return [[b, h], [pc + 1, h]];
    else if (op === O.TFORCALL || op === O.TFORCALLC) return [[c, h], [pc + 1, h]];
    else if (op === O.VARARG && a > 0) delta = a;
    else if (![O.NEWLOCAL, O.NEWCELL, O.BOXARG, O.TFORPREP].includes(op)) return null;
    if (h < need) return null;
    return [[pc + 1, h + delta]];
  };
  while (work.length) {
    const [pc, h] = work.pop();
    if (pc < 1 || pc > n || h < 0) return null;
    if (heights[pc] !== -1) { if (heights[pc] !== h) return null; continue; }
    heights[pc] = h; maxStack = Math.max(maxStack, h);
    const [op, a, b] = code[pc - 1];
    if (op === OPEN) scratch = Math.max(scratch, a.scratch);
    if (op === O.CALL || op === O.TAILCALL) scratch = Math.max(scratch, a + 1);
    if (op === O.RETURN) scratch = Math.max(scratch, a);
    if (op === O.CLOSURE) scratch = Math.max(scratch, p.protos[a].upvals.length + 7);
    if (op === O.TFORCALLC) scratch = Math.max(scratch, p.consts[b].length + 8);
    // Luau needs a contiguous temporary window for native CALL/RETURN in
    // addition to live scalar locals. A 140-argument call must stay in the VM,
    // even though its operand stack alone fits the 200-local limit.
    if (p.maxRegs + maxStack > 199 || p.maxRegs + maxStack + scratch + 16 > 250) return null;
    const edges = outgoing(pc, h);
    if (!edges) return null;
    if (edges.length !== 1 || code[pc - 1][0] === O.JMP) {
      for (const [target] of edges) leaders.add(target);
      if (pc < n) leaders.add(pc + 1);
    }
    work.push(...edges);
  }
  const starts = [...leaders].filter(pc => heights[pc] >= 0).sort((a, b) => a - b);
  if (starts.length > (options.coldRoot ? 96 : 512)) return null;
  const blockAt = new Map(starts.map((pc, i) => [pc, i + 1]));
  // Sparse build-specific states remove the fixed pc=1,2,3 signature. Keep
  // their relative ordering: shuffling branch direction also changes Luau's
  // scalar/type propagation in folded hot loops and can needlessly cost CPU.
  // The generated CFG still has no per-instruction or inner-loop dispatch.
  const blockIds = starts.map((_, i) => i + 1);
  if (options.random) {
    const used = new Set();
    for (let i = 0; i < blockIds.length; i++) {
      let id; do { id = 128 + options.random(32640); } while (used.has(id));
      used.add(id); blockIds[i] = id;
    }
    blockIds.sort((a, b) => a - b);
  }
  const constantOps = new Set([O.LOADK, O.GETGLOBAL, O.SETGLOBAL, O.SELF]);
  const allConstants = [...new Set(code.filter(ins => constantOps.has(ins[0])).map(ins => ins[1]))];
  const literals = new Map();
  for (const index of options.specialize === false ? [] : allConstants) {
    const value = p.consts[index];
    if (typeof value === 'number') literals.set(index, value === Infinity ? '1e999' : value === -Infinity ? '-1e999' : String(value));
    else if (typeof value === 'boolean') literals.set(index, String(value));
    else if (value == null) literals.set(index, 'nil');
    else if (options.strings !== false && (typeof value === 'string' || Buffer.isBuffer(value)) && Buffer.byteLength(value) <= 48) {
      const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value, 'utf8');
      literals.set(index, '"' + [...bytes].map(byte => byte >= 32 && byte <= 126 && byte !== 34 && byte !== 92 ?
        String.fromCharCode(byte) : '\\' + String(byte).padStart(3, '0')).join('') + '"');
    }
  }
  const constants = allConstants.filter(index => !literals.has(index));
  if (options.coldRoot && constants.length + p.upvals.length > 140) return null;
  // Cache frequent constants in scalar upvalues. Excess constants can safely
  // stay in the encrypted pool; 141 labels/numbers must not deoptimize an
  // otherwise eligible entire callback into register dispatch.
  const frequency = new Map();
  for (const [op, index] of code) if (constantOps.has(op)) frequency.set(index, (frequency.get(index) || 0) + 1);
  const cached = new Set(constants.slice().sort((a,b) => frequency.get(b) - frequency.get(a)).slice(0, 140 - p.upvals.length));
  const r = i => 'r' + i, s = i => 's' + i, k = i => literals.get(i) ?? (cached.has(i) ? 'q' + (i + 1) : 'K[' + (i + 1) + ']');
  const slots = (fn, start, count) => Array.from({ length: count }, (_, i) => fn(start + i)).join(',');
  const dynamicEnv = options.dynamicEnv !== false;
  const needsEnv = dynamicEnv && code.some(([op]) => op === O.GETGLOBAL || op === O.SETGLOBAL || op === O.CLOSURE);
  const hasSetfenvConst = dynamicEnv && p.consts.some(c => (Buffer.isBuffer(c) ? c.toString('utf8') : String(c)) === 'setfenv');
  const env = !dynamicEnv ? 'E' : needsEnv ? 'v0' : '(G and G(1) or E)';
  const go = pc => {
    const block = blockAt.get(pc);
    if (!block) throw new Error('Unverified Kingmor native edge');
    return 'pc=' + blockIds[block - 1];
  };
  const bodies = [], fragments = new Map();
  const PRODUCERS = new Set([O.LOADK, O.LOADBOOL, O.LOADNIL, O.GETGLOBAL,
    O.GETLOCAL, O.GETUPVAL, O.GETCELL, O.NEWTABLE, O.GETTABLE, O.IDIV, O.UNM,
    O.NOT, O.LEN, O.DUP, O.CALL, ...binary.keys()]);
  for (let bi = 0; bi < starts.length; bi++) {
    const lines = [], end = (starts[bi + 1] || n + 1) - 1;
    let terminated = false, prevExpr = null;
    for (let pc = starts[bi]; pc <= end && heights[pc] >= 0; pc++) {
      const [op, a, b, c] = code[pc - 1], h = heights[pc];
      const offset = lines.length;
      const put = text => lines.push(text);
      if (op === OPEN) {
        let height = h, expression;
        for (const [kind, fixed, want, expand] of a.steps) {
          if (kind === O.VARARG) expression = '...';
          else if (kind === O.CALL || kind === O.CALLM || kind === O.TAILCALL) {
            const args = slots(s, height - fixed + 1, fixed);
            expression = s(height - fixed) + '(' + args + (kind !== O.CALL ? (args ? ',' : '') + expression : '') + ')';
            height -= fixed + 1;
            if (kind === O.TAILCALL) { put('return ' + expression); terminated = true; }
            else if (want !== 255) put((want ? slots(s, height + 1, want) + '=' : '') + expression);
          } else if (kind === O.RETURNM) {
            const prefix = slots(s, height - fixed + 1, fixed);
            put('return ' + prefix + (prefix ? ',' : '') + expression); terminated = true;
          } else if (kind === O.SETLIST) {
            const prefix = slots(s, height - fixed + 1, fixed);
            put('do local values=PK(' + prefix + (prefix ? ',' : '') + expression + ')');
            put('for i=1,values.n do ' + s(height - fixed) + '[' + want + '+i-1]=values[i] end end');
          }
        }
        if (!terminated && needsEnv && hasSetfenvConst) put('v0=G and G(1) or E');
      } else if (op === O.LOADK) put(s(h + 1) + '=' + k(a));
      else if (op === O.LOADNIL) put(s(h + 1) + '=nil');
      else if (op === O.LOADBOOL) put(s(h + 1) + '=' + (a ? 'true' : 'false'));
      else if (op === O.GETGLOBAL) put(s(h + 1) + '=' + env + '[' + k(a) + ']');
      else if (op === O.SETGLOBAL) put(env + '[' + k(a) + ']=' + s(h));
      else if (op === O.GETLOCAL) put(s(h + 1) + '=' + r(a));
      else if (op === O.SETLOCAL) {
        const safe = !prevExpr || !prevExpr.gap || !prevExpr.gap.some(reg =>
          new RegExp('\\b' + reg + '\\b').test(prevExpr.expr));
        if (prevExpr && PRODUCERS.has(prevExpr.op) && prevExpr.slot === h && safe) {
          lines[prevExpr.line] = '';
          fragments.set(prevExpr.pc, '');
          put(r(a) + '=' + prevExpr.expr);
        } else put(r(a) + '=' + s(h));
      }
      else if (op === O.GETCELL) put(s(h + 1) + '=' + r(a) + '.v');
      else if (op === O.SETCELL) put(r(a) + '.v=' + s(h));
      else if (op === O.GETUPVAL) put(s(h + 1) + '=u' + (a + 1) + (p.upvals[a].byValue ? '' : '.v'));
      else if (op === O.SETUPVAL) put('u' + (a + 1) + '.v=' + s(h));
      else if (op === O.NEWTABLE) put(s(h + 1) + '={}');
      else if (op === O.GETTABLE) {
        if (prevExpr && prevExpr.op === O.LOADK && prevExpr.slot === h) {
          lines[lines.length - 1] = '';
          fragments.set(pc - 1, '');
          put(s(h - 1) + '=' + s(h - 1) + '[' + prevExpr.expr + ']');
        } else put(s(h - 1) + '=' + s(h - 1) + '[' + s(h) + ']');
      }
      else if (op === O.SETTABLE) {
        if (prevExpr && prevExpr.op === O.LOADK && prevExpr.slot === h - 1) {
          lines[lines.length - 1] = '';
          fragments.set(pc - 1, '');
          put(s(h - 2) + '[' + prevExpr.expr + ']=' + s(h));
        } else put(s(h - 2) + '[' + s(h - 1) + ']=' + s(h));
      }
      else if (op === O.SETLIST) {
        for (let i = 0; i < a; i++) put(s(h - a) + '[' + (b + i) + ']=' + s(h - a + i + 1));
      } else if (op === O.SELF) {
        put(s(h + 1) + '=' + s(h) + ';' + s(h) + '=' + s(h) + '[' + k(a) + ']');
      } else if (binary.has(op)) put(s(h - 1) + '=' + s(h - 1) + ' ' + binary.get(op) + ' ' + s(h));
      else if (op === O.IDIV) put(s(h - 1) + '=F(' + s(h - 1) + '/' + s(h) + ')');
      else if ([O.UNM, O.NOT, O.LEN].includes(op)) put(s(h) + '=' + (op === O.UNM ? '-' : op === O.NOT ? 'not ' : '#') + s(h));
      else if (op === O.DUP) put(s(h + 1) + '=' + s(h));
      else if (op === O.POP) { /* scalar stack height is verified, no runtime work */ }
      else if (op === O.NEWLOCAL) put(r(a) + '=nil');
      else if (op === O.NEWCELL) put(r(a) + '={}');
      else if (op === O.BOXARG) put(r(a) + '={v=' + r(a) + '}');
      else if (op === O.CALL || op === O.TAILCALL) {
        const call = s(h - a) + '(' + slots(s, h - a + 1, a) + ')';
        if (op === O.TAILCALL) { put('return ' + call); terminated = true; }
        else {
          put((b ? slots(s, h - a, b) + '=' : '') + call);
          if (needsEnv && (b === 0 || hasSetfenvConst)) put('v0=G and G(1) or E');
        }
      } else if (op === O.RETURN) { put('return ' + slots(s, h - a + 1, a)); terminated = true; }
      else if (op === O.VARARG) put(slots(s, h + 1, a) + '=...');
      else if (op === O.CLOSURE) {
        const child = p.protos[a];
        const up = child.upvals.map(u => u.isLocal ? r(u.index + 1) : 'u' + (u.index + 1));
        // Pass captured values/cells directly. A transient capture-vector table
        // for every pcall/task closure otherwise becomes recurring GC pressure.
        put(s(h + 1) + '=M(P.protos[' + (a + 1) + '],' + (up[0] || 'nil') + ',' + env +
          ',false' + (up.length > 1 ? ',' + up.slice(1).join(',') : '') + ')');
      } else if (op === O.JMP) { put(go(a)); terminated = true; }
      else if (op === O.JMPF || op === O.JMPF_KEEP || op === O.JMPT_KEEP) {
        put('if ' + (op === O.JMPT_KEEP ? '' : 'not ') + s(h) + ' then ' + go(a) + ' else ' + go(pc + 1) + ' end'); terminated = true;
      } else if (op === O.FORPREP) {
        put('do local step,limit,init=N(' + s(h) + '),N(' + s(h - 1) + '),N(' + s(h - 2) + ')');
        put('if not init or not limit or not step then X("invalid numeric for bounds",0) end');
        put(r(a + 1) + ',' + r(a + 2) + ',' + r(a + 3) + '=init,limit,step');
        put('if (step>0 and init<=limit) or (step<=0 and init>=limit) then ' + r(a) + '=' + (c ? '{v=init}' : 'init') + ';' + go(pc + 1) + ' else ' + go(b) + ' end end'); terminated = true;
      } else if (op === O.FORLOOP) {
        put('do local step=' + r(a + 3) + ';local value=' + r(a + 1) + '+step;local limit=' + r(a + 2));
        put('if (step>0 and value<=limit) or (step<=0 and value>=limit) then ' + r(a + 1) + '=value;' + r(a) + '=' + (c ? '{v=value}' : 'value') + ';' + go(b) + ' else ' + go(pc + 1) + ' end end'); terminated = true;
      } else if (op === O.TFORCALL || op === O.TFORCALLC) {
        const mask = op === O.TFORCALLC ? p.consts[b] : null, width = mask ? mask.length : b;
        if (width > 120) return null;
        if (mask) {
          put('do local ' + slots(i => 'v' + i, 1, width) + '=' + r(a) + '(' + r(a + 1) + ',' + r(a + 2) + ')');
          for (let i = 0; i < width; i++) put(r(a + 3 + i) + '=' + (mask[i] ? '{v=v' + (i + 1) + '}' : 'v' + (i + 1)));
          put('if v1~=nil then ' + r(a + 2) + '=v1;' + go(c) + ' else ' + go(pc + 1) + ' end end');
        } else {
          put(slots(r, a + 3, width) + '=' + r(a) + '(' + r(a + 1) + ',' + r(a + 2) + ')');
          put('if ' + r(a + 3) + '~=nil then ' + r(a + 2) + '=' + r(a + 3) + ';' + go(c) + ' else ' + go(pc + 1) + ' end');
        }
        terminated = true;
      } else if (op === O.TFORPREP) {
        put('do local fn=' + r(a) + ';local kind=T(fn)');
        put('if kind=="table" or kind=="userdata" then local mt=GM(fn)');
        put('if mt~=nil and GR and (T(mt)~="table" or (RG(mt,"__iter")==nil and RG(mt,"__call")==nil)) then local ok,actual=PC(GR,fn);if ok and T(actual)=="table" then mt=actual end end');
        put('local iter;if T(mt)=="table" then iter=RG(mt,"__iter") end');
        put('if iter~=nil then ' + slots(r, a, 3) + '=iter(fn)');
        put('elseif kind=="table" and not (T(mt)=="table" and RG(mt,"__call")~=nil) then ' + slots(r, a, 3) + '=NX,fn,nil end end end');
      } else return null;
      fragments.set(pc, lines.slice(offset).join('\n'));
      if (terminated) break;
      const emitted = lines.length - offset;
      if (emitted === 1) {
        const m = /^s(\d+)=(.+)$/.exec(lines[lines.length - 1]);
        if (op === O.NEWLOCAL) {
          if (prevExpr) prevExpr.gap = (prevExpr.gap || []).concat('r' + a);
        }
        else prevExpr = m && PRODUCERS.has(op)
          ? { op, slot: +m[1], expr: m[2], pc, line: lines.length - 1, gap: [] }
          : null;
      } else prevExpr = null;
    }
    if (!terminated) lines.push(go(end + 1));
    bodies.push(lines.join('\n'));
  }
  // Straight-line loop bodies are natural loops with one entry and one
  // back-edge. Lower the verified region to a native loop, removing even
  // basic-block dispatch from the inner iterations. Complex break/continue
  // and nested control flow keep the general block path below.
  const control = new Set([O.JMP, O.JMPF, O.JMPF_KEEP, O.JMPT_KEEP, O.FORPREP,
    O.FORLOOP, O.TFORCALL, O.TFORCALLC, O.RETURN, O.TAILCALL]);
  const straight = (lo, hi) => {
    for (let pc = lo; pc <= hi; pc++) {
      const [op, meta] = code[pc - 1];
      if (heights[pc] < 0 || control.has(op) || (op === OPEN && meta.terminal) || (pc > lo && leaders.has(pc))) return false;
    }
    // Do not assume the compiler's current layout is the only possible
    // producer: reject any additional entry edge into the folded body.
    for (let pc = 1; pc <= n; pc++) {
      if (heights[pc] < 0 || (pc >= lo - 1 && pc <= hi + 1)) continue;
      for (const [target] of outgoing(pc, heights[pc])) if (target >= lo && target <= hi) return false;
    }
    return true;
  };
  const sequence = (lo, hi) => Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => fragments.get(lo + i) || '').join('\n');
  // Acyclic callbacks need ordinary native conditionals, not a pc loop. Use
  // immediate postdominators to emit each join once; bound duplication for
  // unusual cross-branch CFGs and retain the verified block fallback below.
  // No environment, call, yield, return, or metamethod operation is reordered.
  function structuredCallback() {
    if (starts.length===1) return null; // Already straight native code; no CFG to restructure.
    const exit=starts.length, edges=[], ends=[];
    for (let i=0;i<starts.length;i++) {
      let end=(starts[i+1]||n+1)-1;
      while (end>starts[i] && heights[end]<0) end--;
      ends[i]=end;
      const op=code[end-1][0];
      if ([O.FORPREP,O.FORLOOP,O.TFORCALL,O.TFORCALLC].includes(op)) return null;
      const targets=outgoing(end,heights[end]);
      edges[i]=targets.map(([target])=>(blockAt.get(target)||0)-1);
      if (edges[i].some(target=>target<=i)) return null;
      if (!edges[i].length) edges[i]=[exit];
    }
    const post=Array.from({length:exit+1},()=>new Set());post[exit].add(exit);
    for (let i=exit-1;i>=0;i--) {
      post[i]=new Set([...post[edges[i][0]]].filter(node=>edges[i].every(target=>post[target].has(node))));
      post[i].add(i);
    }
    let budget=starts.length*4;
    const emit=(index,stop)=>{
      const out=[];
      while (index!==stop && index!==exit) {
        if (--budget<0) throw Error('CFG expansion limit');
        const end=ends[index], [op]=code[end-1], h=heights[end];
        const branch=[O.JMPF,O.JMPF_KEEP,O.JMPT_KEEP].includes(op);
        const fusedNot=op===O.JMPF && end>starts[index] && code[end-2][0]===O.NOT;
        const terminal=[O.RETURN,O.TAILCALL].includes(op)||(op===OPEN && code[end-1][1].terminal);
        if (fusedNot) out.push(sequence(starts[index],end-2));
        else if (branch||op===O.JMP) out.push(sequence(starts[index],end-1));
        else out.push(sequence(starts[index],end));
        if (terminal) break;
        if (!branch) {index=edges[index][0];continue;}
        const join=Math.min(...[...post[index]].filter(node=>node!==index));
        const yes=emit(edges[index][0],join),no=emit(edges[index][1],join);
        const cond=(op===O.JMPT_KEEP||fusedNot?'':'not ')+s(h);
        if (yes) out.push('if '+cond+' then\n'+yes+(no?'\nelse\n'+no:'')+'\nend');
        else if (no) out.push('if '+(cond.startsWith('not ')?cond.slice(4):'not '+cond)+' then\n'+no+'\nend');
        index=join;
      }
      return out.filter(Boolean).join('\n');
    };
    try {return emit(0,exit);} catch {return null;}
  }
  const structured=require('./kingmor-flow')({code,consts:p.consts,O,heights,leaders,fragments,outgoing}) ?? structuredCallback();
  for (let bi = 0; structured === null && bi < starts.length; bi++) {
    if (bodies[bi] == null) continue;
    const end = (starts[bi + 1] || n + 1) - 1;
    const ins = code[end - 1];
    if (!ins || heights[end] < 0) continue;
    const [op, a, b, c] = ins;
    if (op === O.FORPREP && b >= end + 3) {
      const tail = b - 1, loop = code[tail - 1], bodyId = blockAt.get(end + 1);
      if (!loop || loop[0] !== O.FORLOOP || loop[1] !== a || loop[2] !== end + 1 || loop[3] !== c ||
          !bodyId || !straight(end + 1, tail - 1)) continue;
      const h = heights[end];
      // Keep lexical register initialization and upvalue reads in order. A
      // reused slot's nil init is observable, and metamethods can write cells
      // even when the loop contains no explicit call instruction.
      bodies[bi] = sequence(starts[bi], end - 1) + '\n' +
        'do local step,limit,init=N(' + s(h) + '),N(' + s(h - 1) + '),N(' + s(h - 2) + ')\n' +
        'if not init or not limit or not step then X("invalid numeric for bounds",0) end\n' +
        'for value=init,limit,step do\n' + r(a) + '=' + (c ? '{v=value}' : 'value') + '\n' +
        sequence(end + 1, tail - 1) + '\nend\n' + go(b) + '\nend';
      bodies[bodyId - 1] = null;
    } else if (op === O.JMP && b === 0 && a > end + 1) {
      const check = code[a - 1];
      if (!check || ![O.TFORCALL, O.TFORCALLC].includes(check[0]) || check[3] !== end + 1 ||
          !straight(end + 1, a - 1)) continue;
      const [kind, base, count] = check, mask = kind === O.TFORCALLC ? p.consts[count] : null;
      const width = mask ? mask.length : count;
      const next = [];
      if (mask) {
        next.push('local ' + slots(i => 'v' + i, 1, width) + '=' + r(base) + '(' + r(base + 1) + ',' + r(base + 2) + ')');
        for (let i = 0; i < width; i++) next.push(r(base + 3 + i) + '=' + (mask[i] ? '{v=v' + (i + 1) + '}' : 'v' + (i + 1)));
        next.push('if v1==nil then break end', r(base + 2) + '=v1');
      } else next.push(slots(r, base + 3, width) + '=' + r(base) + '(' + r(base + 1) + ',' + r(base + 2) + ')',
        'if ' + r(base + 3) + '==nil then break end', r(base + 2) + '=' + r(base + 3));
      bodies[bi] = sequence(starts[bi], end - 1) + '\nwhile true do\n' + next.join('\n') + '\n' +
        sequence(end + 1, a - 1) + '\nend\n' + go(a + 1);
      bodies[blockAt.get(end + 1) - 1] = null;
      bodies[blockAt.get(a) - 1] = null;
    }
  }
  // Each callback's scalar locals are private to its invocation. Captured
  // lexical variables alone remain cells, just as in the interpreter.
  if (structured === null) for (let i=0;i<bodies.length;i++) if (bodies[i] != null) bodies[i] = scalarCopies(bodies[i]);
  const params = slots(r, 1, p.params) + (p.isVararg ? (p.params ? ',...' : '...') : '');
  const decl = [];
  if (needsEnv) decl.push('local v0=G and G(1) or E');
  if (p.maxRegs > p.params) decl.push('local ' + slots(r, p.params + 1, p.maxRegs - p.params));
  if (maxStack) decl.push('local ' + slots(s, 1, maxStack));
  let body;
  if (structured!==null) body=scalarCopies(structured);
  else if (bodies.length === 1) body = bodies[0];
  else {
    // Balanced dispatch over basic blocks, never a per-bytecode search.
    const active = bodies.map((source, i) => ({ id: blockIds[i], source })).filter(block => block.source != null).sort((a,b) => a.id - b.id);
    const tree = blocks => {
      if (blocks.length === 1) return blocks[0].source + '\n';
      const mid = blocks.length >> 1;
      return 'if pc<' + blocks[mid].id + ' then\n' + tree(blocks.slice(0, mid)) +
        'else\n' + tree(blocks.slice(mid)) + 'end\n';
    };
    body = 'local pc=' + blockIds[0] + '\nwhile true do\n' + tree(active) + 'end';
  }
  // A heterogeneous UI library can have over a thousand different factories.
  // Bind only the primitives used by this body instead of repeating twelve
  // bindings and an unused pack closure in every encrypted template. Keep S
  // even for a literal return: external getfenv/setfenv still observes fn's
  // environment. These bindings stay outside the warm callback body.
  const needsPack = /\bPK\(/.test(body);
  const core = ['G','S','F','N','X','T','RG','NX','GM','GR','PC','SEL']
    .map((name, i) => ({name, index: i + 1}))
    .filter(({name}) => name === 'S' || (needsEnv && name === 'G') || (needsPack && name === 'SEL') ||
      new RegExp('\\b' + name + '\\b').test(body));
  return 'return function(P,U,E,M,H' + (p.upvals.length > 1 ? ',...' : '') + ')\n' +
    (constants.length ? 'local K=P.consts;' : '') +
    'local ' + core.map(x => x.name).join(',') + '=' + core.map(x => 'H[' + x.index + ']').join(',') + '\n' +
    (needsPack ? 'local function PK(...) return {n=SEL("#",...),...} end\n' : '') +
    [...cached].map(i => 'local ' + k(i) + '=K[' + (i + 1) + ']').join('\n') + '\n' +
    (p.upvals.length ? 'local u1=U\n' : '') +
    (p.upvals.length > 1 ? 'local ' + slots(i => 'u' + i, 2, p.upvals.length - 1) + '=...\n' : '') +
    'local fn=function(' + params + ')\n' + decl.join('\n') + '\n' + body + '\nend\n' +
    'if S then S(fn,E) end\nreturn fn\nend';
};
