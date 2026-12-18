"""Generate the Nixfox icon set: pixel-art fox on a CRT with bezel, scanlines, glow.

usage: make_icon.py OUTDIR   -> OUTDIR/icon_<N>.png (1024..16) and OUTDIR/nixfox.icns.
Deterministic, no network, Pillow only.
"""
import sys
from PIL import Image, ImageChops, ImageDraw, ImageFilter

S = 1024
HALF = [  # left half of a 24x21 fox head, mirrored; O fur, W cream, E eye, K nose, I inner ear, T ear tip
    "TT..........",
    "TTT.........",
    "OIOO........",
    "OIIOO.......",
    "OIIIOO......",
    "OOIOOOO.....",
    "OOOOOOOOOOOO",
    "OOOOOOOOOOOO",
    "OOEEOOOOOOOO",
    "OOOEEOOOOOOO",
    "WOOOOOOOOOOO",
    "WWOOOOOOOOOO",
    "WWWOOOOOOOOO",
    "WWWWOOOOOOOO",
    ".WWWWWOOOOOO",
    "..WWWWWOOOOO",
    "....WWWWWOOO",
    ".....WWWWWWO",
    "......WWWWWW",
    ".......WWWWK",
]
COL = {"O": (255, 150, 30), "W": (255, 226, 160), "E": (40, 14, 0),
       "K": (40, 14, 0), "I": (150, 60, 10), "T": (110, 38, 4)}


def fox_layer(px):
    h = len(HALF)
    w = 24
    grid = {}
    for y, row in enumerate(HALF):
        for x, c in enumerate(row):
            if c != ".":
                grid[(x, y)] = c
                grid[(w - 1 - x, y)] = c
    big = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    ox = (S - w * px) // 2
    oy = (S - h * px) // 2 + 6
    # dark outline = one-cell dilation, so the fox reads on small sizes
    for (x, y) in list(grid):
        for dx, dy in ((1, 0), (-1, 0), (0, 1), (0, -1)):
            if (x + dx, y + dy) not in grid:
                d.rectangle([ox + (x + dx) * px, oy + (y + dy) * px,
                             ox + (x + dx + 1) * px - 1, oy + (y + dy + 1) * px - 1],
                            fill=(70, 24, 0, 255))
    for (x, y), c in grid.items():
        d.rectangle([ox + x * px, oy + y * px, ox + (x + 1) * px - 1, oy + (y + 1) * px - 1],
                    fill=COL[c] + (255,))
    return big


def rr_mask(box, r):
    m = Image.new("L", (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle(box, r, fill=255)
    return m


def render(scan=True):
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    # bezel: macOS-style squircle-ish body with vertical gradient
    body = rr_mask((52, 52, 972, 972), 200)
    grad = Image.new("RGBA", (S, S))
    gd = ImageDraw.Draw(grad)
    for y in range(S):
        t = y / S
        v = int(92 - 50 * t)
        gd.line([(0, y), (S, y)], fill=(v + 10, v + 6, v - 4, 255))
    img.paste(grad, (0, 0), body)
    # bezel highlight / outer edge
    ed = ImageDraw.Draw(img)
    ed.rounded_rectangle((52, 52, 972, 972), 200, outline=(150, 140, 120, 255), width=6)
    ed.rounded_rectangle((70, 70, 954, 954), 186, outline=(30, 28, 24, 255), width=10)
    # screen
    sbox = (132, 132, 892, 892)
    smask = rr_mask(sbox, 120)
    screen = Image.new("RGBA", (S, S), (14, 9, 4, 255))
    for i in range(0, 380, 6):  # phosphor glow: concentric rects fading inward
        ring = Image.new("RGBA", (S, S), (0, 0, 0, 0))
        a = int(70 * (1 - i / 380))
        ImageDraw.Draw(ring).rounded_rectangle((132 + i, 132 + i, 892 - i, 892 - i),
                             max(10, 120 - i // 2), outline=(110, 52, 8, a), width=7)
        screen.alpha_composite(ring)
    fox = fox_layer(24)
    glow = fox.filter(ImageFilter.GaussianBlur(34))
    glow2 = fox.filter(ImageFilter.GaussianBlur(10))
    for g, k in ((glow, 1.0), (glow2, 0.8)):
        a = g.getchannel("A").point(lambda v, k=k: min(255, int(v * k)))
        tint = Image.new("RGBA", (S, S), (255, 120, 10, 255))
        screen = Image.composite(tint, screen, a.point(lambda v: int(v * 0.55)))
    screen.alpha_composite(fox)
    # scanlines
    sl = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ld = ImageDraw.Draw(sl)
    for y in range(132, 892, 8 if scan else 1000):
        ld.rectangle([0, y + 4, S, y + 6], fill=(0, 0, 0, 90))
    screen.alpha_composite(sl)
    # glass sheen, top-left
    sh = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(sh).polygon([(150, 150), (470, 150), (150, 470)], fill=(255, 235, 200, 70))
    screen.alpha_composite(sh.filter(ImageFilter.GaussianBlur(30)))
    img.paste(screen, (0, 0), smask)
    ImageDraw.Draw(img).rounded_rectangle(sbox, 120, outline=(10, 8, 6, 255), width=8)
    # soft drop shadow outside bezel is skipped: macOS adds none for .icns, keep clean edges
    return img


def main(out):
    import os
    os.makedirs(out, exist_ok=True)
    big, plain = render(), render(scan=False)
    for n in (1024, 512, 256, 128, 64, 32, 16):
        (big if n >= 64 else plain).resize((n, n), Image.LANCZOS).save(f"{out}/icon_{n}.png")
    # pure-Python .icns writer (PNG payloads): type -> pixel size
    import struct
    chunks = b""
    for typ, n in (("icp4", 16), ("icp5", 32), ("icp6", 64), ("ic07", 128), ("ic08", 256),
                   ("ic09", 512), ("ic10", 1024), ("ic11", 32), ("ic12", 64),
                   ("ic13", 256), ("ic14", 512)):
        data = open(f"{out}/icon_{n}.png", "rb").read()
        chunks += typ.encode() + struct.pack(">I", len(data) + 8) + data
    open(f"{out}/nixfox.icns", "wb").write(b"icns" + struct.pack(">I", len(chunks) + 8) + chunks)


if __name__ == "__main__":
    main(sys.argv[1])
