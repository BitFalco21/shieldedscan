#!/usr/bin/env python3
"""
Cut the site's webfonts from the full JetBrains Mono faces.

    python3 brand/subset-web-fonts.py        (needs fonttools and brotli)

Reads  brand/fonts/JetBrainsMono-{Regular,Bold,ExtraBold}.woff2   (the full faces)
Writes public/fonts/JetBrainsMono-<weight>.woff2                  (what every page downloads)
       public/fonts/JetBrainsMono-<weight>-more.woff2             (every other character)

Every page downloads the first set. A browser fetches a file of the second only when a page prints one
of its characters: names written by miners, projects and token issuers can be in any alphabet, so
none is dropped. The script prints the `unicode-range` that `src/app/layout.tsx` declares for it, and
`src/app/__tests__/web-fonts.test.ts` holds the two together.

Ligatures are left out because the site turns them off (`font-variant-ligatures: none`): `->` in a
copied command must read as typed.
"""

import pathlib

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = pathlib.Path(__file__).resolve().parent.parent
SOURCE = ROOT / "brand/fonts"
OUT = ROOT / "public/fonts"
WEIGHTS = ["Regular", "Bold", "ExtraBold"]

# Whole blocks, so a new arrow or accent in the copy needs no new cut.
EVERY_PAGE = [
    (0x0020, 0x017F),  # Latin
    (0x0370, 0x03FF),  # Greek
    (0x2000, 0x206F),  # punctuation
    (0x2070, 0x209F),  # superscripts
    (0x20A0, 0x20CF),  # currency
    (0x2100, 0x218F),  # letterlike, fractions
    (0x2190, 0x21FF),  # arrows
    (0x2200, 0x22FF),  # mathematics
    (0x2300, 0x23FF),  # keys
    (0x2500, 0x25FF),  # box drawing, blocks, shapes
    (0x2700, 0x27FF),  # ticks and crosses, long arrows
]


def in_every_page(codepoint: int) -> bool:
    return any(lo <= codepoint <= hi for lo, hi in EVERY_PAGE)


def ranges(codepoints: list[int]) -> str:
    """CSS `unicode-range` syntax for a sorted list."""
    out: list[list[int]] = []
    for c in codepoints:
        if out and c == out[-1][1] + 1:
            out[-1][1] = c
        else:
            out.append([c, c])
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in out)


def cut(source: pathlib.Path, codepoints: list[int], target: pathlib.Path) -> None:
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["ccmp", "locl", "mark", "mkmk"]
    font = subset.load_font(str(source), options)
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=codepoints)
    cutter.subset(font)
    subset.save_font(font, str(target), options)
    print(f"{target.name:36} {target.stat().st_size / 1024:6.1f} KB  {len(codepoints)} characters")


rest: list[int] = []
for weight in WEIGHTS:
    source = SOURCE / f"JetBrainsMono-{weight}.woff2"
    covered = sorted(c for c in TTFont(source).getBestCmap() if c >= 0x20)
    cut(source, [c for c in covered if in_every_page(c)], OUT / source.name)
    more = [c for c in covered if not in_every_page(c)]
    cut(source, more, OUT / f"JetBrainsMono-{weight}-more.woff2")
    rest = sorted(set(rest) | set(more))

print("\nunicode-range for the second set:\n" + ranges(rest))
