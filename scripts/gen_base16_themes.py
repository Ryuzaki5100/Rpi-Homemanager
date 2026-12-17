#!/usr/bin/env python3
"""Generate firefox/base16-themes.json from base16-nvim's colorschemes.

Usage:
  scripts/gen_base16_themes.py /path/to/base16-nvim [output.json]

`base16-nvim` is the plugin Nixvim enables via `colorschemes.base16.enable`.
It ships `colors/base16-*.vim` files plus two extra built-in palettes
(`schemer-dark`, `schemer-medium`) in `lua/base16-colorscheme.lua`. Every
base16 palette has the same 16 slots (base00..base0F); NIXFOX maps those onto
its semantic theme keys so all of them can be previewed and selected alongside
the phosphor palettes.
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

BASE_RE = re.compile(r"base(0[0-9a-fA-F])\s*=\s*'(#[0-9a-fA-F]{6})'")
LUA_BUILTIN_RE = re.compile(
    r"M\.colorschemes\['([^']+)'\]\s*=\s*\{(.*?)\}", re.S
)


def hex_rgb(value: str) -> tuple[int, int, int]:
    value = value.strip().lstrip("#")
    return int(value[0:2], 16), int(value[2:4], 16), int(value[4:6], 16)


def rgba(value: str, alpha: float) -> str:
    r, g, b = hex_rgb(value)
    return f"rgba({r}, {g}, {b}, {alpha:g})"


def label_for(name: str) -> str:
    slug = name[len("base16-"):] if name.startswith("base16-") else name
    parts = []
    for piece in slug.split("-"):
        if piece.lower().startswith("0x") or any(ch.isdigit() for ch in piece):
            parts.append(piece)
        else:
            parts.append(piece.capitalize())
    return "Base16 " + " ".join(parts)


def derive_theme(name: str, base: dict[str, str]) -> dict[str, str]:
    """Map base16's base00..base0F onto NIXFOX's semantic palette keys.

    base00..base07 form the background -> foreground ramp in both dark and
    light base16 schemes, while base08..base0F are the accent colours. Using
    base06 for fg_bright and base07 for selection_fg keeps contrast correct
    for light schemes too (their ramp runs in the opposite direction).
    """
    accent = base["base0D"].lower()
    return {
        "name": name,
        "label": label_for(name),
        "bg": base["base00"].lower(),
        "bg_alt": base["base01"].lower(),
        "bg_float": base["base02"].lower(),
        "fg": base["base05"].lower(),
        "fg_bright": base["base06"].lower(),
        "fg_dim": base["base04"].lower(),
        "fg_muted": base["base03"].lower(),
        "accent": accent,
        "accent_alt": base["base0E"].lower(),
        "warn": base["base0A"].lower(),
        "error": base["base08"].lower(),
        "border": base["base03"].lower(),
        "selection_bg": base["base02"].lower(),
        "selection_fg": base["base07"].lower(),
        "glow": rgba(accent, 0.45),
        "scanline": "rgba(0, 0, 0, 0.55)",
        "tint": rgba(accent, 0.045),
    }


def parse_builtin(lua_text: str, key: str) -> dict[str, str]:
    for match in LUA_BUILTIN_RE.finditer(lua_text):
        if match.group(1) == key:
            values = {
                "base" + slot.upper(): color.lower()
                for slot, color in BASE_RE.findall(match.group(2))
            }
            if len(values) == 16:
                return values
    raise SystemExit(f"could not find built-in base16 palette: {key}")


def main(argv: list[str]) -> int:
    if len(argv) < 2:
        print(__doc__, file=sys.stderr)
        return 2
    plugin = Path(argv[1])
    out = Path(argv[2]) if len(argv) >= 3 else Path("firefox/base16-themes.json")
    colors_dir = plugin / "colors"
    lua_file = plugin / "lua" / "base16-colorscheme.lua"
    if not colors_dir.is_dir() or not lua_file.is_file():
        raise SystemExit(f"not a base16-nvim checkout: {plugin}")
    lua_text = lua_file.read_text(encoding="utf-8")

    themes: dict[str, dict[str, str]] = {}
    for file in sorted(colors_dir.glob("base16-*.vim")):
        name = file.stem
        text = file.read_text(encoding="utf-8")
        slots = {
            "base" + key.upper(): color.lower()
            for key, color in BASE_RE.findall(text)
        }
        if len(slots) != 16:
            ref = re.search(r"setup\('([^']+)'\)", text)
            if not ref:
                raise SystemExit(f"{file.name}: missing base00..base0F")
            slots = parse_builtin(lua_text, ref.group(1))
        themes[name] = derive_theme(name, slots)

    # Include built-in palettes that only live in lua/base16-colorscheme.lua
    # (schemer-dark / schemer-medium) as well.
    for match in LUA_BUILTIN_RE.finditer(lua_text):
        key = match.group(1)
        name = f"base16-{key}"
        if name not in themes:
            themes[name] = derive_theme(name, parse_builtin(lua_text, key))

    out.parent.mkdir(parents=True, exist_ok=True)
    lines = ["{"]
    names = sorted(themes)
    for idx, name in enumerate(names):
        payload = json.dumps(themes[name], separators=(",", ":"), ensure_ascii=False)
        lines.append(f'  {json.dumps(name)}: {payload}' + ("," if idx < len(names) - 1 else ""))
    lines.append("}")
    out.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {len(names)} base16 themes -> {out}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
