# -*- coding: utf-8 -*-
"""Kingmor Protection - tape serializer.

Produces the encrypted bytecode tape consumed by the Kingmor-VM runtime.
Everything here mirrors the runtime's decryption bit for bit:
  - string/number constants: keystream keyed by (2, proto_idx, const_idx, F)
  - instructions: 13 bytes (op byte + three int32 LE), rolling keystream
    keyed by (proto_idx, F), re-seeded per proto
"""
import math
import struct
from .crypto import u32, bxor, mix, mba_mix, mba_chain, rotl32

MAGIC = b"KMPV"
VERSION = (3, 2)


def enc_stream(data, proto_idx, const_idx, F, KT, C1, C2, C3, C4, checksum=0):
    """MBA-layered const encryption: two chained MBA-XOR key derivations plus
    an additive second layer, keyed by (proto, const, runtime fingerprint)."""
    zz = mba_chain(u32(2 * C1), u32(proto_idx * C2))
    zz = mba_mix(zz, u32(const_idx * C3))
    zz = mba_chain(zz, u32(C4))
    zz = mba_mix(zz, F)
    zz = mba_mix(zz, checksum)
    out = bytearray()
    pos = 0
    for b in data:
        zz = mix(zz)
        zz = mba_mix(zz, KT[pos % 4])
        out.append(((b ^ (zz & 0xFF)) + ((zz >> 8) & 0xFF)) & 0xFF)
        pos += 1
    return bytes(out)


def instr_checksum(instr_bytes):
    """Fails closed: runtime folds this into the const-decrypt key."""
    s = u32(len(instr_bytes))
    for i, b in enumerate(instr_bytes):
        s = mix(bxor(s, u32(b + (i << 3))))
        s = rotl32(s, (i % 31) + 1)
    return s


def enc_instrs(instr_bytes, proto_idx, F, IK, M1, M2, checksum):
    k = mba_mix(u32((proto_idx + 1) * M1), u32(M2))
    k = mba_chain(k, F)
    k = mba_mix(k, checksum)
    out = bytearray()
    i = 0
    for b in instr_bytes:
        k = mix(k)
        k = mba_chain(k, IK[i % 4])
        out.append(b ^ (k & 0xFF))
        i += 1
    return bytes(out)


def num_repr(v):
    if isinstance(v, int):
        return str(v)
    if math.isnan(v):
        return "nan"
    if math.isinf(v):
        return "1e9999" if v > 0 else "-1e9999"
    return repr(v)


def proto_bytes(proto, params, idx):
    """Serialize one proto (consts + upvals + encrypted instructions)."""
    from .codegen import OP
    opmap = params["opmap"]           # canonical -> build byte
    KT, IK = params["KT"], params["IK"]
    C1, C2, C3, C4 = params["C1"], params["C2"], params["C3"], params["C4"]
    M1, M2 = params["M1"], params["M2"]
    F = params["F"]

    out = bytearray()
    out += struct.pack("<H", proto.maxreg)
    out += struct.pack("<B", proto.numParams)
    out += struct.pack("<B", 1 if proto.isVararg else 0)

    # integrity hash of the instruction stream feeds the const key
    stream = bytearray()
    for op, a, b, c in proto.instrs:
        stream += struct.pack("<Biii", opmap[op], a, b, c)
    ck = instr_checksum(bytes(stream))

    consts = proto.consts
    out += struct.pack("<H", len(consts))
    for i, (t, v) in enumerate(consts):
        if t == 'z':
            out += b"\x00"
        elif t == 'b':
            out += b"\x01" + (b"\x01" if v else b"\x00")
        elif t == 'n':
            payload = num_repr(v).encode()
            out += b"\x02" + struct.pack("<I", len(payload))
            out += enc_stream(payload, idx, i, F, KT, C1, C2, C3, C4, ck)
        elif t == 's':
            payload = v.encode('utf-8', 'surrogateescape')
            out += b"\x03" + struct.pack("<I", len(payload))
            out += enc_stream(payload, idx, i, F, KT, C1, C2, C3, C4, ck)
        else:
            raise ValueError(t)

    out += struct.pack("<H", len(proto.upvals))
    for kind, index in proto.upvals:
        out += struct.pack("<BH", kind, index)

    # canonical instruction stream + fails-closed integrity hash
    out += struct.pack("<I", ck)
    out += struct.pack("<I", len(proto.instrs))
    out += enc_instrs(bytes(stream), idx, F, IK, M1, M2, ck)
    return bytes(out)


def build_tape(protos, params):
    """Full tape: header + protos (protos[0] must be the main chunk)."""
    out = bytearray()
    out += MAGIC
    out += bytes(VERSION)
    out += struct.pack("<H", len(protos))
    for i, p in enumerate(protos):
        out += proto_bytes(p, params, i)
    return bytes(out)


def junk_proto(params, rng, idx=999):
    """A decoy proto: never referenced, still parsed."""
    import struct as _s
    from .codegen import OP
    p_bytes = bytearray()
    nreg = rng.randint(2, 8)
    p_bytes += _s.pack("<H", nreg)
    p_bytes += _s.pack("<B", rng.randint(0, 3))
    p_bytes += _s.pack("<B", rng.choice([0, 1]))
    nconst = rng.randint(1, 5)
    p_bytes += _s.pack("<H", nconst)
    F = params["F"]
    KT, C1, C2, C3, C4 = params["KT"], params["C1"], params["C2"], params["C3"], params["C4"]
    for i in range(nconst):
        payload = bytes(rng.randrange(256) for _ in range(rng.randint(1, 12)))
        t = rng.choice([2, 3])
        p_bytes += _s.pack("<B", t) + _s.pack("<I", len(payload))
        p_bytes += enc_stream(payload, idx, i, F, KT, C1, C2, C3, C4)
    nup = rng.randint(0, 2)
    p_bytes += _s.pack("<H", nup)
    for _ in range(nup):
        p_bytes += _s.pack("<BH", rng.choice([0, 1]), rng.randint(0, 50))
    n = rng.randint(3, 10)
    raw = bytearray()
    valid_ops = list(params["opmap"].values())
    for _ in range(n):
        raw += _s.pack("<Biii", rng.choice(valid_ops),
                       rng.randint(-1 << 31, (1 << 31) - 1),
                       rng.randint(-1 << 31, (1 << 31) - 1),
                       rng.randint(-1 << 31, (1 << 31) - 1))
    ck = instr_checksum(bytes(raw))
    p_bytes += _s.pack("<I", ck)
    p_bytes += _s.pack("<I", n)
    p_bytes += enc_instrs(bytes(raw), idx, F, params["IK"], params["M1"], params["M2"], ck)
    return bytes(p_bytes)
