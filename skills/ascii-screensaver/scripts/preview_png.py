#!/usr/bin/env python3
"""Render frames of a baked scene (bake.lua --json) to a PNG, dot for dot.
(bake.lua --png calls this itself, also for truecolor `mode = "pixels"` scenes.)

    python3 -I preview_png.py baked.json out.png [--frames 0,10,20] [--scale 3]

Each braille dot becomes a square of `scale` pixels, tinted by its level
(dim / mid / bright) in an amber-on-black phosphor, with several frames stacked
vertically. This is how the scene looks in a terminal, minus the font, so read
the PNG to judge composition and tone. Pure stdlib: no Pillow needed.
"""
import json
import struct
import sys
import zlib

# braille bit -> (dx, dy) inside the 2x4 cell
BITS = [(0x01, 0, 0), (0x02, 0, 1), (0x04, 0, 2), (0x40, 0, 3),
        (0x08, 1, 0), (0x10, 1, 1), (0x20, 1, 2), (0x80, 1, 3)]
COLORS = {0: (12, 10, 6), 1: (110, 92, 40), 2: (190, 160, 70), 3: (255, 228, 140)}
TEXT = (150, 200, 150)  # non-braille glyphs (overlays) drawn as a solid cell tint
BG = (8, 7, 5)


def png(path, w, h, rows):
    raw = b"".join(b"\x00" + bytes(r) for r in rows)

    def chunk(tag, data):
        c = struct.pack(">I", len(data)) + tag + data
        return c + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    with open(path, "wb") as f:
        f.write(b"\x89PNG\r\n\x1a\n")
        f.write(chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0)))
        f.write(chunk(b"IDAT", zlib.compress(raw, 6)))
        f.write(chunk(b"IEND", b""))


def pixels(data, picks, scale, out):
    pw, ph, gap = data["pw"], data["ph"], 6
    W = pw * scale
    rows = []
    for n, fi in enumerate(picks):
        buf = data["frames"][fi % len(data["frames"])]
        if n:
            rows += [[0] * (W * 3) for _ in range(gap)]
        for y in range(ph):
            line = []
            for x in range(pw):
                c = buf[y * pw + x]
                line += [(c >> 16) & 255, (c >> 8) & 255, c & 255] * scale
            rows += [line] * scale
    png(out, W, len(rows), rows)
    print(f"{out}: {len(picks)} frame(s), {W}x{len(rows)} px (truecolor)")


def main():
    args = sys.argv[1:]
    if len(args) < 2:
        sys.exit(__doc__)
    src, out = args[0], args[1]
    opts = dict(zip(args[2::2], args[3::2]))
    scale = int(opts.get("--scale", 3))
    data = json.load(open(src))
    picks = [int(x) for x in opts.get("--frames", "0").split(",")]
    if data.get("kind") == "pixels":
        return pixels(data, picks, scale, out)
    cw, ch = data["w"], data["h"]
    W, H = cw * 2 * scale, ch * 4 * scale
    gap = 6
    rows = []
    for n, fi in enumerate(picks):
        frame = data["frames"][fi % len(data["frames"])]
        levels = (data.get("levels") or [None] * len(data["frames"]))[fi % len(data["frames"])]
        img = [[BG] * W for _ in range(H)]
        for cy, line in enumerate(frame[:ch]):
            lv = levels[cy] if levels and cy < len(levels) else ""
            for cx, c in enumerate(line[:cw]):
                o = ord(c)
                lvl = int(lv[cx]) if cx < len(lv) and lv[cx].isdigit() else (0 if c == " " else 3)
                if 0x2800 <= o <= 0x28FF:
                    bits, col = o - 0x2800, COLORS[lvl]
                    for b, dx, dy in BITS:
                        if bits & b:
                            x0, y0 = (cx * 2 + dx) * scale, (cy * 4 + dy) * scale
                            for yy in range(y0, y0 + scale):
                                row = img[yy]
                                for xx in range(x0, x0 + scale):
                                    row[xx] = col
                elif c != " ":
                    for yy in range(cy * 4 * scale + scale, (cy * 4 + 3) * scale):
                        for xx in range(cx * 2 * scale, (cx * 2 + 2) * scale - 1):
                            img[yy][xx] = TEXT
        if n:
            rows += [[0] * (W * 3) for _ in range(gap)]
        for r in img:
            rows.append([v for px in r for v in px])
    png(out, W, len(rows), rows)
    print(f"{out}: {len(picks)} frame(s), {W}x{len(rows)} px")


if __name__ == "__main__":
    main()
