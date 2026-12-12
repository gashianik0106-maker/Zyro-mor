#!/usr/bin/env python3
"""Kingmor Protection command line.

    python3 cli.py input.lua [-o output.lua]

Reads input.lua, protects it with the Kingmor-VM obfuscator, and writes the
protected script (stdout by default).
"""
import argparse
import sys

from kmp.protect import protect


def main(argv=None):
    ap = argparse.ArgumentParser(prog="kingmor-protection")
    ap.add_argument("input", help="Lua source file to protect")
    ap.add_argument("-o", "--output", help="write protected script here (default: stdout)")
    args = ap.parse_args(argv)
    with open(args.input, "r", encoding="utf-8", errors="surrogateescape") as f:
        src = f.read()
    out = protect(src)
    if args.output:
        with open(args.output, "w", encoding="utf-8", errors="surrogateescape") as f:
            f.write(out)
    else:
        sys.stdout.buffer.write(out.encode("utf-8", "surrogateescape"))


if __name__ == "__main__":
    main()
