# -*- coding: utf-8 -*-
"""Kingmor Protection - top-level obfuscator API.

protect(source) -> protected Lua script embedding the Kingmor-VM runtime
plus the encrypted tape. Every build gets a fresh parameter set:
per-build opcode remap, encryption keys, fingerprint probes, and junk.
"""
import random
import string as _string
import struct

from . import lang, codegen, serialize, runtime
from .codegen import OP


def _rand32(rng):
    return rng.randrange(0, 1 << 32)


def _name(rng, prefix="_km"):
    suffix = ''.join(rng.choice(_string.ascii_lowercase + _string.digits)
                     for _ in range(rng.randint(3, 6)))
    return "%s_%s" % (prefix, suffix)


def s_encrypt_hex(plain, base):
    """Mirror of the runtime string helper (clean environment)."""
    k = base % 256
    out = []
    for ch in plain.encode('utf-8', 'surrogateescape'):
        out.append((ch ^ k) & 0xFF)
        k = (k * 33 + 7) & 0xFF
    return ''.join('%02x' % c for c in out)


def make_params(seed=None):
    rng = random.Random(seed) if seed is not None else random.SystemRandom()
    p = {}
    p['buildid'] = ''.join(rng.choice('0123456789abcdef') for _ in range(16))
    p['N'] = 2
    p['O'] = 2
    p['STRBASE'] = rng.randrange(128, 256)
    p['SEED'] = _rand32(rng)
    p['KT'] = [_rand32(rng) for _ in range(4)]
    p['IK'] = [_rand32(rng) for _ in range(4)]
    p['M1'] = _rand32(rng) | 1
    p['M2'] = _rand32(rng)
    p['C1'] = _rand32(rng)
    p['C2'] = _rand32(rng) | 1
    p['C3'] = _rand32(rng) | 1
    p['C4'] = _rand32(rng)
    p['SC1'] = rng.randrange(1, 300)
    p['SC2'] = rng.randrange(1, 300)
    p['SC3'] = rng.randrange(1, 300)
    p['SC4'] = rng.randrange(1, 300)
    # fingerprint probes
    p['B2'] = rng.randrange(1, 256)
    l1 = rng.randrange(2, 9)
    p2 = bytes(rng.randrange(32, 127) for _ in range(l1))
    b3 = rng.randrange(65, 123)
    p3 = bytes(rng.randrange(33, 127) for _ in range(rng.randrange(3, 6)))[:2] \
        + bytes([b3]) + bytes(rng.randrange(33, 127) for _ in range(rng.randrange(2, 5)))
    p1 = bytes([rng.randrange(33, 127)])
    p['P1HEX'] = s_encrypt_hex(p1.decode('latin-1'), p['STRBASE'])
    p['P2HEX'] = s_encrypt_hex(p2.decode('latin-1'), p['STRBASE'])
    p['P3HEX'] = s_encrypt_hex(p3.decode('latin-1'), p['STRBASE'])
    # opcode remap: canonical -> build byte
    pool = [b for b in range(1, 256)]
    rng.shuffle(pool)
    p['opmap'] = {}
    for canon in range(1, 37):
        p['opmap'][canon] = pool[canon - 1]
    # fingerprint value (Python-side mirror of the runtime fold sequence)
    from .crypto import u32, bxor, mix
    F = p['SEED']
    def fold(b):
        nonlocal_F[0] = mix(bxor(nonlocal_F[0], u32(b)))
    nonlocal_F = [F]
    # S-decrypt probes in clean env
    def s_dec(hexs, base):
        k = base % 256
        out = bytearray()
        for i in range(0, len(hexs), 2):
            out.append(int(hexs[i:i+2], 16) ^ k)
            k = (k * 33 + 7) & 0xFF
        return bytes(out)
    fold(s_dec(p['P1HEX'], p['STRBASE'])[0])
    fold(p['B2'])
    fold(len(s_dec(p['P2HEX'], p['STRBASE'])))
    fold(s_dec(p['P3HEX'], p['STRBASE'])[2])
    fold(255)
    fold(60)
    fold(256)
    fold(16)
    fold(16)
    fold(51237)
    p['F'] = mix(nonlocal_F[0])
    # random internal names
    names = {}
    for key in ['S', 'u32', 'band', 'bor', 'bxor', 'lsh', 'rsh', 'rot', 'mix',
                'F', 'KT', 'IK', 'M1', 'M2', 'C1', 'C2', 'C3', 'C4',
                'D', 'E', 'TAPEFN', 'protos', 'env', 'interp', 'pack',
                'unpack', 'OPMAP', 'STR', 'bxor_slow', 'tamper', 'SC1', 'SC2',
                'SC3', 'SC4', 'mba1', 'mba2']:
        names[key] = _name(rng, "_km")
    p['names'] = names
    return p


def protect(source, seed=None, junk_protos=2, header=True, junk_states=5):
    params = make_params(seed)
    build_rng = random.Random(params['F'])
    ast = lang.parse(source)
    compiler = codegen.Compiler("main")
    main = compiler.compile(ast)
    # children reference their own children via CLOSURE indices that are
    # relative to each proto's own protos list; flatten recursively
    flat = []

    def flatten2(p):
        idx = len(flat)
        flat.append(p)
        child_ids = []
        for ch in p.protos:
            child_ids.append(flatten2(ch))
        p._child_ids = child_ids
        return idx

    flatten2(main)

    def rewrite(p):
        for ins in p.instrs:
            if ins[0] == OP['CLOSURE']:
                ins[2] = p._child_ids[ins[2]]
        for ch in p.protos:
            rewrite(ch)

    rewrite(main)
    protos = flat  # main first (index 0), DFS order

    real_n = len(protos)
    tape_core = bytearray()
    tape_core += serialize.MAGIC
    tape_core += bytes((params['N'], params['O']))
    tape_core += struct.pack("<H", real_n + junk_protos)
    for i, p in enumerate(protos[:real_n]):
        tape_core += serialize.proto_bytes(p, params, i)
    for i in range(junk_protos):
        tape_core += serialize.junk_proto(params,
                                          random.Random(params['F'] ^ (i + 1)),
                                          idx=real_n + i)
    tape_hex = tape_core.hex()

    names = params['names']
    render = dict(names)
    render['buildid'] = params['buildid']
    render['N'] = params['N']
    render['O'] = params['O']
    render['STRBASE'] = params['STRBASE']
    render['SEED'] = params['SEED']
    render['P1HEX'] = params['P1HEX']
    render['P2HEX'] = params['P2HEX']
    render['P3HEX'] = params['P3HEX']
    render['B2'] = params['B2']
    render['KTLIT'] = '{%d, %d, %d, %d}' % tuple(params['KT'])
    render['IKLIT'] = '{%d, %d, %d, %d}' % tuple(params['IK'])
    render['M1V'] = params['M1']
    render['M2V'] = params['M2']
    render['C1V'] = params['C1']
    render['C2V'] = params['C2']
    render['C3V'] = params['C3']
    render['C4V'] = params['C4']
    render['SC1V'] = params['SC1']
    render['SC2V'] = params['SC2']
    render['SC3V'] = params['SC3']
    render['SC4V'] = params['SC4']
    render['TAPEHEX'] = tape_hex
    render['MAGICHEX'] = s_encrypt_hex('KMPV', params['STRBASE'])
    err = {}
    for k, msg in [('E_SHORT', 'km: truncated tape'),
                   ('E_MAGIC', 'km: bad magic'),
                   ('E_VER', 'km: bad version'),
                   ('E_CONST', 'km: bad const'),
                   ('E_SIZE', 'km: bad size'),
                   ('E_OP', 'km: bad opcode'),
                   ('E_CALL', 'km: call error')]:
        err[k] = s_encrypt_hex(msg, params['STRBASE'])
    render.update(err)
    opmap_lit = '{' + ','.join('[%d]=%d' % (byte, canon)
                               for canon, byte in params['opmap'].items()) + '}'
    render['OPMAPLIT'] = opmap_lit

    dispatch = runtime.generate_dispatch(build_rng, junk_states)
    body = runtime.RUNTIME_TEMPLATE % render
    body = body.replace('@@DISPATCH@@', dispatch % render)
    if header:
        body = ('-- Protected by Kingmor Protection (Kingmor-VM)\n'
                '-- do not edit\n') + body
    return body


if __name__ == '__main__':
    import sys
    src = open(sys.argv[1]).read() if len(sys.argv) > 1 else 'print("hi")'
    out = protect(src)
    if len(sys.argv) > 2:
        open(sys.argv[2], 'w').write(out)
    else:
        print(out[:500])
