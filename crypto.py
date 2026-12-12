# -*- coding: utf-8 -*-
"""Shared 32-bit primitives mirrored by the Kingmor-VM runtime."""
MASK = 0xFFFFFFFF


def u32(x):
    return x & MASK


def bxor(a, b):
    return (a ^ b) & MASK


def mix(x):
    x = u32(x)
    x = u32(x ^ u32(x << 13))
    x = u32(x ^ (x >> 17))
    x = u32(x ^ u32(x << 5))
    return x


def mba_mix(x, y):
    """XOR written as MBA (mod-2^32): x^y == (x|y) - (x&y) == x+y-2*(x&y)."""
    a, b = u32(x), u32(y)
    or_ = u32(a | b)
    and_ = a & b
    return u32(or_ - and_)


def mba_chain(x, y):
    """Second MBA identity: x + y - 2*(x & y) == x ^ y (mod 2^32)."""
    a, b = u32(x), u32(y)
    return u32(u32(a + b) - u32(2 * (a & b)))


def rotl32(x, n):
    x = u32(x)
    return u32((x << n) | (x >> (32 - n)))
