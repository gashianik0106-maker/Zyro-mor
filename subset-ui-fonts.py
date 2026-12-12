#!/usr/bin/env python3
"""Create self-hosted fallback glyphs from locally supplied, OFL Noto TTFs.

Requires Python fonttools[woff]. No network or production data access.
See fonts/README.md for pinned upstream blobs and the build command.
"""
import argparse
import json
from pathlib import Path
import subprocess

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("source_dir", type=Path)
args = parser.parse_args()
dictionaries = json.loads(subprocess.check_output([
    "node", "-e", "process.stdout.write(JSON.stringify(require('./workspace-i18n').dictionaries))"
], cwd=ROOT))

for source, target, family, language in [
    ("notosansarabic", "kingmor-arabic", "Kingmor Arabic", "ar"),
    ("notosansjp", "kingmor-japanese", "Kingmor Japanese", "ja"),
    ("notosanskr", "kingmor-korean", "Kingmor Korean", "ko"),
]:
    font = TTFont(args.source_dir / (source + ".ttf"), recalcTimestamp=False)
    if "fvar" in font:
        axes = {axis.axisTag: 400 if axis.axisTag == "wght" else axis.defaultValue
                for axis in font["fvar"].axes}
        font = instantiateVariableFont(font, axes, inplace=True)
    characters = set("".join(dictionaries[language].values()))
    characters.update("العربية日本語한국어")
    if language == "ar":
        # Keep the whole Arabic repertoire, marks, digits and shaping forms,
        # not just the current translations. CJK is an interface-only subset.
        for start, end in [(0x600, 0x6FF), (0x750, 0x77F), (0x8A0, 0x8FF),
                           (0xFB50, 0xFDFF), (0xFE70, 0xFEFF)]:
            characters.update(chr(point) for point in range(start, end + 1))
    options = subset.Options()
    options.layout_features = ["*"]
    options.hinting = False
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14, 16, 17]
    subsetter = subset.Subsetter(options=options)
    subsetter.populate(text="".join(sorted(characters)))
    subsetter.subset(font)
    # Derivatives have private names; copyright and full OFL attribution stay.
    for record in font["name"].names:
        value = {1: family, 2: "Regular", 3: family + " Regular UI subset",
                 4: family + " Regular", 6: family.replace(" ", "") + "-Regular",
                 16: family, 17: "Regular"}.get(record.nameID)
        if value:
            record.string = value.encode(record.getEncoding())
    font.flavor = "woff2"
    output = ROOT / "fonts" / (target + ".woff2")
    font.save(output)
    print(output.name, output.stat().st_size, "bytes")
