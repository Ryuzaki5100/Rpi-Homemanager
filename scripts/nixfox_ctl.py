#!/usr/bin/env python3
"""nixfox-ctl: runtime state, CSS override and system info for NIXFOX.

One small stdlib-only helper shared by three front-ends:

  * the CLI used by the `firefox-set-theme` / `firefox-crt` fish functions
  * the Firefox native-messaging host used by the NIXFOX WebExtension
  * the system-info provider for the fastfetch-style start-page readout

State lives outside the Nix store, under ~/.local/state/firefox/:

  settings.json   chosen palette name + CRT knob values
  override.css    generated CSS variables (theme + knobs), imported after the
                  Nix-managed defaults by userChrome.css and userContent.css

Deleting those files (or `nixfox-ctl reset`) returns to the build-time
defaults from ~/.config/nixfox/defaults.json.
"""
from __future__ import annotations

import base64
import copy
import errno
import fcntl
import json
import os
import platform
import pty
import re
import select
import shutil
import signal
import socket
import secrets
import struct
import subprocess
import sys
import tempfile
import termios
import time
from urllib.parse import urlsplit
from pathlib import Path

APP = "nixfox"
DEFAULT_THEME = "retro-orange"

THEME_KEYS = [
    "bg",
    "bg_alt",
    "bg_float",
    "fg",
    "fg_bright",
    "fg_dim",
    "fg_muted",
    "accent",
    "accent_alt",
    "warn",
    "error",
    "border",
    "selection_bg",
    "selection_fg",
    "glow",
    "scanline",
    "tint",
]

PRESETS = {
    "dim": {"scanlines": 20, "bloom": 20, "vignette": 30},
    "standard": {"scanlines": 45, "bloom": 45, "vignette": 58},
    "overdrive": {"scanlines": 78, "bloom": 88, "vignette": 88},
}

# knob name -> ("int"|"float"|"bool", min, max)
KNOBS = {
    "scanlines": ("int", 0, 100),
    "bloom": ("int", 0, 100),
    "vignette": ("int", 0, 100),
    "bezel": ("bool", 0, 1),
    "power_on": ("bool", 0, 1),
    "curvature": ("bool", 0, 1),
    "transparency": ("bool", 0, 1),
    "transparency_level": ("int", 0, 100),
    "text_tint": ("float", 0.0, 1.0),
    "ui_font_size": ("int", 11, 20),
}

TRUE = {"1", "true", "on", "yes", "enable", "enabled"}
FALSE = {"0", "false", "off", "no", "disable", "disabled"}


# ---------------------------------------------------------------------------
# paths
# ---------------------------------------------------------------------------

def _home() -> Path:
    return Path(os.environ.get("HOME") or str(Path.home()))


def config_dir() -> Path:
    override = os.environ.get("NIXFOX_CONFIG_DIR")
    if override:
        return Path(override)
    xdg = os.environ.get("XDG_CONFIG_HOME")
    return (Path(xdg) if xdg else _home() / ".config") / APP


def state_dir() -> Path:
    override = os.environ.get("NIXFOX_STATE_DIR")
    if override:
        return Path(override)
    xdg = os.environ.get("XDG_STATE_HOME")
    return (Path(xdg) if xdg else _home() / ".local" / "state") / "firefox"


def state_file() -> Path:
    return state_dir() / "settings.json"


def override_file() -> Path:
    return state_dir() / "override.css"


def themes_dir() -> Path:
    return config_dir() / "themes"


def base16_themes_file() -> Path:
    return config_dir() / "base16-themes.json"


def preview_file() -> Path:
    return state_dir() / "theme-preview.css"


# ---------------------------------------------------------------------------
# defaults / themes / state
# ---------------------------------------------------------------------------

def builtin_defaults() -> dict:
    return {
        "theme": DEFAULT_THEME,
        "knobs": {
            "scanlines": 45,
            "bloom": 45,
            "vignette": 58,
            "bezel": True,
            "power_on": True,
            "curvature": False,
            "transparency": True,
            "transparency_level": 30,
            "text_tint": 0.6,
            "ui_font_size": 14,
            "preset": "standard",
        },
    }


def load_defaults() -> dict:
    defaults = builtin_defaults()
    path = config_dir() / "defaults.json"
    try:
        data = json.loads(path.read_text())
        if isinstance(data, dict):
            theme = data.get("theme")
            if isinstance(theme, str):
                defaults["theme"] = theme
            knobs = data.get("knobs")
            if isinstance(knobs, dict):
                for key, value in knobs.items():
                    if key in defaults["knobs"]:
                        defaults["knobs"][key] = value
    except (OSError, ValueError):
        pass
    return defaults


_THEME_CACHE: dict = {"key": None, "themes": []}


def _file_sig(path: Path) -> tuple:
    try:
        st = path.stat()
        return (str(path), st.st_mtime_ns, st.st_size, st.st_ino)
    except OSError:
        return (str(path), None, None, None)


def _theme_cache_key() -> tuple:
    directory = themes_dir()
    entries = []
    try:
        entries = [_file_sig(p) for p in sorted(directory.glob("*.json"))]
    except OSError:
        entries = []
    return (
        str(config_dir()),
        tuple(entries),
        _file_sig(base16_themes_file()),
        _file_sig(config_dir() / "defaults.json"),
    )


def list_themes() -> list[dict]:
    global _THEME_CACHE
    cache_key = _theme_cache_key()
    if _THEME_CACHE.get("key") == cache_key:
        return _THEME_CACHE["themes"]

    merged: dict[str, dict] = {}
    directory = themes_dir()
    try:
        paths = sorted(directory.glob("*.json"))
    except OSError:
        paths = []
    for path in paths:
        name = path.stem
        try:
            data = json.loads(path.read_text())
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        data.setdefault("name", name)
        data.setdefault("label", name.replace("-", " ").title())
        merged[name] = data

    try:
        extra = json.loads(base16_themes_file().read_text())
    except (OSError, ValueError):
        extra = {}
    if isinstance(extra, dict):
        for name, data in extra.items():
            if not isinstance(name, str) or not isinstance(data, dict):
                continue
            data.setdefault("name", name)
            data.setdefault("label", name.replace("-", " ").title())
            merged[name] = data

    defaults = load_defaults()
    default = defaults.get("theme", DEFAULT_THEME)
    # Stable ordering: active/default first, phosphor palettes next, then the
    # full base16 set alphabetically.
    names = sorted(
        merged.keys(),
        key=lambda name: (name != default, name.startswith("base16-"), name),
    )
    themes = [merged[name] for name in names]
    _THEME_CACHE = {"key": cache_key, "themes": themes}
    return themes


def theme_names() -> list[str]:
    return [t["name"] for t in list_themes()]


def load_theme(name: str) -> dict | None:
    for theme in list_themes():
        if theme.get("name") == name:
            return theme
    return None


def clamp(value: int, low: int, high: int) -> int:
    return max(low, min(high, value))


def normalise_state(raw: dict | None) -> dict:
    state = copy.deepcopy(load_defaults())
    if not isinstance(raw, dict):
        return state
    theme = raw.get("theme")
    if isinstance(theme, str):
        state["theme"] = theme
    knobs = raw.get("knobs")
    if isinstance(knobs, dict):
        for key, value in knobs.items():
            if key not in KNOBS:
                continue
            kind, low, high = KNOBS[key]
            if kind == "int":
                try:
                    state["knobs"][key] = clamp(int(value), low, high)
                except (TypeError, ValueError):
                    pass
            elif kind == "float":
                try:
                    number = float(value)
                    if number == number:
                        state["knobs"][key] = round(min(max(number, low), high), 2)
                except (TypeError, ValueError):
                    pass
            else:
                if isinstance(value, bool):
                    state["knobs"][key] = value
                elif isinstance(value, (int, str)):
                    text = str(value).strip().lower()
                    if text in TRUE or value == 1 or value is True:
                        state["knobs"][key] = True
                    elif text in FALSE or value == 0 or value is False:
                        state["knobs"][key] = False
        if isinstance(knobs.get("preset"), str):
            state["knobs"]["preset"] = knobs["preset"]
    return state


def load_state() -> dict:
    state = copy.deepcopy(load_defaults())
    try:
        raw = json.loads(state_file().read_text())
        state = normalise_state(raw)
    except (OSError, ValueError):
        pass
    if load_theme(state.get("theme", "")) is None:
        state["theme"] = load_defaults().get("theme", DEFAULT_THEME)
    return state


def atomic_write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=path.name + ".", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w") as handle:
            handle.write(text)
        os.replace(tmp, path)
    finally:
        try:
            os.unlink(tmp)
        except OSError:
            pass


def palette_css(theme: dict) -> str:
    lines = []
    for key in THEME_KEYS:
        value = theme.get(key)
        if not isinstance(value, str):
            continue
        var = "--nf-" + key.replace("_", "-")
        lines.append(f"  {var}: {value};")
    return "\n".join(lines)


def glass_percentages(knobs: dict) -> tuple[str, str, str]:
    """Return (surface, strong, weak) color-mix percentages for glass mode.

    `transparency_level` is the desired transparency percentage:
    0 = opaque (100% surface colour), 100 = fully see-through (0%).
    """
    if not knobs.get("transparency", True):
        return ("100%", "100%", "100%")
    level = clamp(int(knobs.get("transparency_level", 30)), 0, 100)
    base = clamp(100 - level, 0, 100)
    strong = clamp(base + 15, 0, 100)
    weak = clamp(base - 25, 0, 100)
    return (f"{base}%", f"{strong}%", f"{weak}%")


def page_alpha_percentages(knobs: dict) -> tuple[str, str]:
    """Return (alpha, alpha-strong) percentages for non-media page content.

    `--nf-page-alpha` drives surfaces/backgrounds; `--nf-page-alpha-strong`
    keeps text and borders slightly more opaque. Transparency off or level 0
    yields 100%/100% (opaque), level 100 yields 0%/20%.
    """
    if not knobs.get("transparency", True):
        return ("100%", "100%")
    level = clamp(int(knobs.get("transparency_level", 30)), 0, 100)
    base = clamp(int(round(100 - level * 0.5)), 0, 100)
    strong = clamp(base + 20, 0, 100)
    return (f"{base}%", f"{strong}%")


def knobs_css(knobs: dict) -> str:
    scan = int(knobs.get("scanlines", 45)) / 100
    bloom = int(knobs.get("bloom", 45)) / 100
    vig = int(knobs.get("vignette", 58)) / 100
    curvature = 1 if knobs.get("curvature", False) else 0
    bezel = 1 if knobs.get("bezel", True) else 0
    glass, glass_strong, glass_weak = glass_percentages(knobs)
    page_alpha, page_alpha_strong = page_alpha_percentages(knobs)
    transparency = 1 if knobs.get("transparency", True) else 0
    try:
        text_tint = min(max(float(knobs.get("text_tint", 0.6)), 0.0), 1.0)
    except (TypeError, ValueError):
        text_tint = 0.6
    try:
        ui_font = min(max(int(float(knobs.get("ui_font_size", 14))), 11), 20)
    except (TypeError, ValueError):
        ui_font = 14
    return "\n".join(
        [
            f"  --nf-ui-font-size: {ui_font}px;",
            f"  --nf-scanlines: {scan:.2f};",
            f"  --nf-bloom: {bloom:.2f};",
            f"  --nf-vignette: {vig:.2f};",
            f"  --nf-curvature-on: {curvature};",
            f"  --nf-bezel-w: {10 if bezel else 0}px;",
            f"  --nf-bezel-r: {16 if bezel else 0}px;",
            f"  --nf-transparency-on: {transparency};",
            f"  --nf-glass-pct: {glass};",
            f"  --nf-glass-pct-strong: {glass_strong};",
            f"  --nf-glass-pct-weak: {glass_weak};",
            f"  --nf-page-alpha: {page_alpha};",
            f"  --nf-page-alpha-strong: {page_alpha_strong};",
            f"  --nf-text-tint: {text_tint:.2f};",
        ]
    )


def write_override(state: dict) -> None:
    theme = load_theme(state.get("theme", ""))
    if theme is None:
        theme = load_theme(load_defaults().get("theme", DEFAULT_THEME))
    if theme is None:
        return
    css = (
        "/* NIXFOX runtime override — generated by nixfox-ctl. Do not edit. */\n"
        ":root {\n"
        + palette_css(theme)
        + "\n"
        + knobs_css(state["knobs"])
        + "\n}\n"
    )
    atomic_write(override_file(), css)


def clear_preview() -> None:
    try:
        preview_file().unlink()
    except FileNotFoundError:
        pass


def write_preview(theme: dict) -> None:
    """Write the live colorscheme preview CSS read by live-chrome-autoconfig.

    This only overrides palette colour variables; it never touches
    settings.json or override.css. The AutoConfig bridge ignores preview files
    whose mtime is stale (the picker heartbeats it while open).
    """
    css = (
        "/* NIXFOX colorscheme preview — temporary, never persisted. */\n"
        ":root {\n"
        + palette_css(theme)
        + "\n}\n"
    )
    atomic_write(preview_file(), css)


def save_state(state: dict, write_css: bool = True) -> dict:
    state = normalise_state(state)
    if load_theme(state.get("theme", "")) is None:
        raise ValueError(f"unknown theme: {state.get('theme')}")
    atomic_write(state_file(), json.dumps(state, indent=2) + "\n")
    if write_css:
        write_override(state)
    clear_preview()
    return state


def reset_state() -> dict:
    for path in (state_file(), override_file()):
        try:
            path.unlink()
        except FileNotFoundError:
            pass
    clear_preview()
    return load_state()


def apply_preset(state: dict, preset: str) -> dict:
    if preset not in PRESETS:
        raise ValueError(f"unknown preset: {preset} (choose from {', '.join(PRESETS)})")
    state = copy.deepcopy(state)
    state["knobs"].update(PRESETS[preset])
    state["knobs"]["preset"] = preset
    return save_state(state)


def coerce_knob(state: dict, knob: str, value) -> dict:
    knob = knob.replace("-", "_")
    if knob == "preset":
        return apply_preset(state, str(value))
    if knob not in KNOBS:
        raise ValueError(f"unknown knob: {knob} (choose from {', '.join(KNOBS)})")
    kind, low, high = KNOBS[knob]
    state = copy.deepcopy(state)
    if kind == "int":
        try:
            number = clamp(int(float(str(value))), low, high)
        except (TypeError, ValueError):
            raise ValueError(f"{knob} expects an integer between {low} and {high}")
        state["knobs"][knob] = number
    elif kind == "float":
        try:
            number = float(str(value))
            if number != number:
                raise ValueError
        except (TypeError, ValueError):
            raise ValueError(f"{knob} expects a number between {low} and {high}")
        state["knobs"][knob] = round(min(max(number, low), high), 2)
    else:
        text = str(value).strip().lower()
        if knob == "toggle":
            raise ValueError("use toggle <knob>")
        if text in TRUE:
            state["knobs"][knob] = True
        elif text in FALSE:
            state["knobs"][knob] = False
        else:
            raise ValueError(f"{knob} expects on/off (or true/false)")
    state["knobs"]["preset"] = "custom"
    return save_state(state)


def toggle_knob(state: dict, knob: str) -> dict:
    knob = knob.replace("-", "_")
    if knob not in KNOBS or KNOBS[knob][0] != "bool":
        raise ValueError(f"not a boolean knob: {knob}")
    state = copy.deepcopy(state)
    state["knobs"][knob] = not bool(state["knobs"].get(knob, False))
    state["knobs"]["preset"] = "custom"
    return save_state(state)


def set_theme(state: dict, name: str) -> dict:
    if name in ("--reset", "reset"):
        return reset_state()
    if name not in theme_names():
        raise ValueError(
            f"unknown theme '{name}' (available: {', '.join(theme_names())})"
        )
    state = copy.deepcopy(state)
    state["theme"] = name
    return save_state(state)


def post_chrome_action(action: str, payload: dict | None = None) -> dict:
    """Chrome actions (sidebar, focus, split view) no longer go through a file.

    They are performed by the browser.nixfox WebExtension Experiment API, which
    the extension background calls directly. This stub keeps the CLI and the
    legacy `chromeAction` native command from breaking.
    """
    return {
        "ok": False,
        "action": str(action or ""),
        "error": "chrome actions now go through the NIXFOX extension (browser.nixfox); "
        "the file bridge was removed",
    }


def chrome_css_payload() -> dict:
    """Combined default+override theme CSS and the (fresh) preview CSS."""

    def read(path: Path) -> str:
        try:
            return path.read_text()
        except OSError:
            return ""

    theme = read(config_dir() / "default-theme.css") + "\n" + read(override_file())
    preview = None
    pf = preview_file()
    try:
        if time.time() - pf.stat().st_mtime <= 6.0:
            preview = read(pf) or None
    except OSError:
        pass
    return {"ok": True, "theme": theme, "preview": preview}


def state_payload(state: dict | None = None, include_themes: bool = True) -> dict:
    state = state or load_state()
    theme = load_theme(state["theme"]) or load_theme(DEFAULT_THEME) or {}
    payload = {
        "ok": True,
        "state": state,
        "theme": theme,
        "defaults": load_defaults(),
        "paths": {
            "state": str(state_file()),
            "override": str(override_file()),
            "themes": str(themes_dir()),
            "preview": str(preview_file()),
        },
    }
    if include_themes:
        payload["themes"] = list_themes()
    return payload


# ---------------------------------------------------------------------------
# system info (fastfetch-style readout for the start page)
# ---------------------------------------------------------------------------

def _run(args: list[str]) -> str | None:
    try:
        out = subprocess.run(
            args,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=2,
            check=False,
        )
        if out.returncode != 0:
            return None
        text = out.stdout.decode("utf-8", "replace").strip()
        return text or None
    except (OSError, subprocess.SubprocessError):
        return None


def _human_bytes(value: float) -> str:
    units = ["B", "KiB", "MiB", "GiB", "TiB"]
    idx = 0
    while value >= 1024 and idx < len(units) - 1:
        value /= 1024.0
        idx += 1
    if idx == 0:
        return f"{int(value)} {units[idx]}"
    return f"{value:.1f} {units[idx]}"


def _human_uptime(seconds: float) -> str:
    total = int(max(0, seconds))
    days, rem = divmod(total, 86400)
    hours, rem = divmod(rem, 3600)
    minutes = rem // 60
    if days:
        return f"{days}d {hours}h {minutes}m"
    if hours:
        return f"{hours}h {minutes}m"
    return f"{minutes}m"


def _memory_macos() -> tuple[float, float] | None:
    total = _run(["sysctl", "-n", "hw.memsize"])
    vm = _run(["vm_stat"])
    if not total or not vm:
        return None
    try:
        total_bytes = float(total)
    except ValueError:
        return None
    match = re.search(r"page size of (\d+) bytes", vm)
    page = float(match.group(1)) if match else 16384.0

    def pages(label: str) -> float:
        m = re.search(rf"{re.escape(label)}:\s+(\d+)\.", vm)
        return float(m.group(1)) if m else 0.0

    used_pages = (
        pages("Pages active")
        + pages("Pages wired down")
        + pages("Pages occupied by compressor")
    )
    used = min(total_bytes, used_pages * page)
    return used, total_bytes


def _memory_linux() -> tuple[float, float] | None:
    try:
        text = Path("/proc/meminfo").read_text()
    except OSError:
        return None
    values = {}
    for line in text.splitlines():
        parts = line.split()
        if len(parts) >= 2 and parts[0].endswith(":"):
            try:
                values[parts[0][:-1]] = float(parts[1]) * 1024.0
            except ValueError:
                pass
    total = values.get("MemTotal")
    avail = values.get("MemAvailable", values.get("MemFree"))
    if not total or avail is None:
        return None
    return max(0.0, total - avail), total


def _uptime_seconds() -> float | None:
    system = platform.system()
    if system == "Darwin":
        raw = _run(["sysctl", "-n", "kern.boottime"])
        if raw:
            m = re.search(r"sec\s*=\s*(\d+)", raw)
            if m:
                return max(0.0, time.time() - int(m.group(1)))
    else:
        try:
            text = Path("/proc/uptime").read_text().split()
            return float(text[0])
        except (OSError, ValueError, IndexError):
            pass
    return None


def _battery() -> str | None:
    system = platform.system()
    if system == "Darwin":
        raw = _run(["pmset", "-g", "batt"])
        if not raw:
            return None
        m = re.search(r"(\d+)%", raw)
        if not m:
            return None
        percent = m.group(1)
        state = "unknown"
        low = raw.lower()
        if "charging" in low and "discharging" not in low:
            state = "charging"
        elif "discharging" in low:
            state = "discharging"
        elif "charged" in low or "ac connected" in low:
            state = "ac"
        return f"{percent}% ({state})"
    try:
        base = Path("/sys/class/power_supply")
        for entry in sorted(base.glob("BAT*")):
            capacity = (entry / "capacity").read_text().strip()
            status = (entry / "status").read_text().strip().lower()
            return f"{capacity}% ({status})"
    except OSError:
        pass
    return None


_SYSINFO_STATIC: dict = {}


def _count_dir(path: str) -> int | None:
    try:
        return sum(1 for _ in os.scandir(path))
    except OSError:
        return None


def _packages() -> str | None:
    """Cheap package counts (directory listings only, no package manager runs)."""
    parts = []
    n = _count_dir("/opt/homebrew/Cellar") or _count_dir("/usr/local/Cellar")
    if n:
        parts.append(f"{n} (brew)")
    n = _count_dir("/var/lib/pacman/local")
    if n:
        parts.append(f"{n} (pacman)")
    try:
        text = Path("/var/lib/dpkg/status").read_text(errors="replace")
        n = text.count("\nStatus: install ok installed")
        if n:
            parts.append(f"{n} (dpkg)")
    except OSError:
        pass
    for prof in (Path.home() / ".nix-profile", Path("/run/current-system/sw")):
        n = _count_dir(str(prof / "bin"))
        if n:
            parts.append(f"{n} (nix {prof.name if prof.name != 'sw' else 'system'} bins)")
    return ", ".join(parts) or None


def _sysinfo_static(system: str) -> dict:
    """Fields that never change while the host runs; computed once per process."""
    if _SYSINFO_STATIC:
        return _SYSINFO_STATIC
    st: dict = {}
    if system == "Darwin":
        st["model"] = _run(["sysctl", "-n", "hw.model"])
        st["gpu"] = None  # system_profiler costs ~1 s; skipped on purpose
    else:
        for name in ("product_name", "board_name"):
            try:
                v = Path(f"/sys/devices/virtual/dmi/id/{name}").read_text().strip()
                if v:
                    st["model"] = v
                    break
            except OSError:
                pass
        gpu = None
        try:
            for card in sorted(Path("/sys/class/drm").glob("card[0-9]")):
                vendor = (card / "device" / "vendor").read_text().strip()
                gpu = {"0x10de": "NVIDIA", "0x1002": "AMD", "0x8086": "Intel", "0x1af4": "virtio"}.get(vendor, vendor)
                break
        except OSError:
            pass
        st["gpu"] = gpu
    st["shell"] = Path(os.environ.get("SHELL", "")).name or None
    st["terminal"] = os.environ.get("TERM_PROGRAM") or os.environ.get("TERMINAL") or None
    st["packages"] = _packages()
    _SYSINFO_STATIC.update(st)
    return _SYSINFO_STATIC


# ---------------------------------------------------------------------------
# fastfetch: real output rendered to HTML for the start page
# ---------------------------------------------------------------------------

_ANSI16 = [
    "#000000", "#cc0000", "#4e9a06", "#c4a000", "#3465a4", "#75507b", "#06989a", "#d3d7cf",
    "#555753", "#ef2929", "#8ae234", "#fce94f", "#729fcf", "#ad7fa8", "#34e2e2", "#eeeeec",
]
_ANSI_RE = re.compile(r"\x1b\[([0-9;:?<=>]*)([ -/]*)([@-~])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[78=>]|\x1b[()][A-Za-z0-9]")


def _nearest16(r: int, g: int, b: int) -> int:
    """Index (0-15) of the closest basic ANSI colour; the page maps it to the live theme."""
    best, best_d = 0, None
    for i, hx in enumerate(_ANSI16):
        cr, cg, cb = int(hx[1:3], 16), int(hx[3:5], 16), int(hx[5:7], 16)
        d = (r - cr) ** 2 + (g - cg) ** 2 + (b - cb) ** 2
        if best_d is None or d < best_d:
            best, best_d = i, d
    return best


def _xterm256(n: int) -> int:
    if n < 16:
        return n
    if n >= 232:
        v = 8 + (n - 232) * 10
        return _nearest16(v, v, v)
    n -= 16
    lv = [0, 95, 135, 175, 215, 255]
    return _nearest16(lv[n // 36], lv[(n // 6) % 6], lv[n % 6])


def _sgr_apply(style: dict, params: str) -> None:
    nums = [int(p) if p.isdigit() else 0 for p in re.split(r"[;:]", params)] if params else [0]
    i = 0
    while i < len(nums):
        n = nums[i]
        if n == 0:
            style.clear()
        elif n == 1:
            style["bold"] = True
        elif n == 22:
            style.pop("bold", None)
        elif n == 7:
            style["inv"] = True
        elif n == 27:
            style.pop("inv", None)
        elif 30 <= n <= 37:
            style["fg"] = n - 30
        elif 90 <= n <= 97:
            style["fg"] = n - 90 + 8
        elif 40 <= n <= 47:
            style["bg"] = n - 40
        elif 100 <= n <= 107:
            style["bg"] = n - 100 + 8
        elif n == 39:
            style.pop("fg", None)
        elif n == 49:
            style.pop("bg", None)
        elif n in (38, 48):
            key = "fg" if n == 38 else "bg"
            if i + 2 < len(nums) and nums[i + 1] == 5:
                style[key] = _xterm256(max(0, min(255, nums[i + 2])))
                i += 2
            elif i + 4 < len(nums) and nums[i + 1] == 2:
                r, g, b = (max(0, min(255, v)) for v in nums[i + 2:i + 5])
                style[key] = _nearest16(r, g, b)
                i += 4
        i += 1


def ansi_to_html(text: str, max_cols: int = 300, max_rows: int = 200) -> tuple[str, int, int]:
    """Emulate cursor movement into a char grid, then emit spans with ansi-N classes
    (no colours: the start page maps the 16 classes onto the live theme)."""
    grid: dict[int, dict[int, tuple[str, tuple]]] = {}
    style: dict = {}
    row = col = 0
    saved = (0, 0)
    pos = 0
    width = height = 0

    def put(ch: str) -> None:
        nonlocal col, width, height
        if row < max_rows and col < max_cols:
            grid.setdefault(row, {})[col] = (ch, tuple(sorted(style.items())))
            width = max(width, col + 1)
            height = max(height, row + 1)
        col += 1

    while pos < len(text):
        m = _ANSI_RE.match(text, pos)
        if m:
            pos = m.end()
            final = m.group(3)
            if final is None:
                s = m.group(0)
                if s == "\x1b7":
                    saved = (row, col)
                elif s == "\x1b8":
                    row, col = saved
                continue
            params = m.group(1)
            if params.startswith(("?", "<", "=", ">")):
                continue
            first = params.split(";")[0] if params else ""
            n = int(first) if first.isdigit() else 0
            if final == "m":
                _sgr_apply(style, params)
            elif final == "C":
                col += n or 1
            elif final == "D":
                col = max(0, col - (n or 1))
            elif final == "A":
                row = max(0, row - (n or 1))
            elif final == "B":
                row += n or 1
            elif final == "E":
                row += n or 1
                col = 0
            elif final == "F":
                row = max(0, row - (n or 1))
                col = 0
            elif final == "G":
                col = max(0, (n or 1) - 1)
            elif final in "Hf":
                parts = params.split(";")
                r = int(parts[0]) if parts and parts[0].isdigit() else 1
                c = int(parts[1]) if len(parts) > 1 and parts[1].isdigit() else 1
                row, col = max(0, r - 1), max(0, c - 1)
            elif final == "s":
                saved = (row, col)
            elif final == "u":
                row, col = saved
            elif final == "K" and n in (0, 2):
                for c in [c for c in grid.get(row, {}) if n == 2 or c >= col]:
                    del grid[row][c]
            continue
        ch = text[pos]
        pos += 1
        if ch == "\n":
            row += 1
            col = 0
        elif ch == "\r":
            col = 0
        elif ch == "\x1b" or (ord(ch) < 32 and ch != "\t"):
            continue
        elif ch == "\t":
            col = (col // 8 + 1) * 8
        else:
            put(ch)
    out: list[str] = []
    for r in range(height):
        cells = grid.get(r, {})
        last = max(cells) if cells else -1
        cur: tuple | None = None
        buf = ""
        line = ""

        def flush() -> str:
            if not buf:
                return ""
            esc = buf.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            if not cur:
                return esc
            d = dict(cur)
            fg, bg = d.get("fg"), d.get("bg")
            if d.get("inv"):
                fg, bg = bg, fg
            cls = []
            if fg is not None:
                cls.append("ansi-%d" % fg)
            if bg is not None:
                cls.append("ansi-bg-%d" % bg)
            if d.get("bold"):
                cls.append("bold")
            return '<span class="%s">%s</span>' % (" ".join(cls), esc) if cls else esc

        for c in range(last + 1):
            ch, st = cells.get(c, (" ", ()))
            if st != cur:
                line += flush()
                buf = ""
                cur = st
            buf += ch
        line += flush()
        out.append(line)
    return "\n".join(out), width, height


def _tool_bin(name: str, env: str) -> str | None:
    override = os.environ.get(env)
    if override:
        return override if os.access(override, os.X_OK) else None
    home = str(_home())
    user = os.environ.get("USER") or Path(home).name
    path = os.pathsep.join([
        os.environ.get("PATH", ""),
        home + "/.nix-profile/bin",
        "/etc/profiles/per-user/" + user + "/bin",
        "/run/current-system/sw/bin",
        "/opt/homebrew/bin",
        "/usr/local/bin",
    ])
    return shutil.which(name, path=path)


def _fetch_tool_html(name: str, env: str, args: list[str]) -> dict:
    cache = state_dir() / (name + ".json")
    now = time.time()
    try:
        cached = json.loads(cache.read_text(encoding="utf-8"))
        if cached.get("html") and now - float(cached.get("at", 0)) < 600 and cached.get("bin") == os.environ.get(env, ""):
            return {"ok": True, "html": cached["html"], "cols": cached["cols"], "rows": cached["rows"], "cached": True}
    except (OSError, ValueError, TypeError):
        pass
    exe = _tool_bin(name, env)
    if not exe:
        return {"ok": False, "error": "%s not found" % name}
    try:
        res = subprocess.run([exe] + args, capture_output=True, timeout=5, check=False, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError) as exc:
        return {"ok": False, "error": "%s failed: %s" % (name, exc)}
    text = res.stdout.decode("utf-8", "replace")
    if res.returncode != 0 or not text.strip():
        return {"ok": False, "error": "%s produced no output" % name}
    html, cols, rows = ansi_to_html(text)
    try:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps({"at": now, "html": html, "cols": cols, "rows": rows,
                                     "bin": os.environ.get(env, "")}), encoding="utf-8")
    except OSError:
        pass
    return {"ok": True, "html": html, "cols": cols, "rows": rows}


def fastfetch_html() -> dict:
    return _fetch_tool_html("fastfetch", "NIXFOX_FASTFETCH_BIN", ["--pipe", "false", "--logo-type", "auto"])


_NITCH_LOGOS = {
    # figlet -f smslant, the font nitch uses for its distro header.
    "Darwin": ("1", ['   ___             __', '  / _ | ___  ___  / /__', ' / __ |/ _ \\/ _ \\/ / -_)', '/_/ |_/ .__/ .__/_/\\__/', '     /_/  /_/']),
    "Linux": ("3", ['   ___', '  / (_)__  __ ____ __', ' / / / _ \\/ // /\\ \\ /', '/_/_/_//_/\\_,_//_\\_\\']),
}


def _pkg_count() -> int:
    n = 0
    for path in ("/opt/homebrew/Cellar", "/usr/local/Cellar", "/opt/homebrew/Caskroom",
                 "/var/lib/pacman/local", str(Path.home() / ".nix-profile" / "bin")):
        n += _count_dir(path) or 0
    try:
        n += Path("/var/lib/dpkg/status").read_text(errors="replace").count("\nStatus: install ok installed")
    except OSError:
        pass
    return n


def nitch_render(info: dict) -> str:
    """nitch-style readout as ANSI text: small logo above a box-drawn frame (16-colour palette)."""
    def esc(code: str, text: str) -> str:
        sgr = "90" if code == "8" else "3" + code
        return "\x1b[%sm%s\x1b[0m" % (sgr, text)

    rows = [
        ("\uf007", "user", "1", info.get("user") or "?"),
        ("\uf233", "hname", "2", info.get("host") or "?"),
        ("\U000f0ec0", "distr", "3", info.get("os") or "?"),
        ("\uf17c", "kernel", "4", info.get("kernel") or "?"),
        ("\uf017", "uptime", "5", info.get("uptime") or "?"),
        ("\uf489", "shell", "6", info.get("shell") or "?"),
        ("\U000f03d6", "pkgs", "1", str(info.get("pkgs", 0))),
        ("\U000f035b", "memory", "2", info.get("memory") or "?"),
        ("\U000f03d8", "colors", "3", None),
    ]
    values = ["\u25cf " * 7 + "\u25cf" if v is None else v for _i, _l, _c, v in rows]
    lw = max(len(l) for _i, l, _c, _v in rows)
    vw = max(len(v) for v in values)
    inner = 1 + 1 + 2 + lw + 1 + 1 + 1 + vw + 1  # " icon  label │ value "
    border = "8"
    lines = []
    code, logo = _NITCH_LOGOS.get(info.get("system"), _NITCH_LOGOS["Linux"])
    for ln in logo:
        lines.append(esc(code, ln))
    lines.append(esc(border, "\u256d" + "\u2500" * inner + "\u256e"))
    for (icon, label, col, v), val in zip(rows, values):
        if v is None:
            val_s = " ".join(esc(str(i), "\u25cf") for i in range(8)) + " " * (vw - len(val))
        else:
            val_s = val + " " * (vw - len(val))
        lines.append(esc(border, "\u2502") + " " + esc(col, icon) + "  " + esc(col, label.ljust(lw))
                     + " " + esc(border, "\u2502") + " " + val_s + " " + esc(border, "\u2502"))
    lines.append(esc(border, "\u2570" + "\u2500" * inner + "\u256f"))
    return "\n".join(lines) + "\n"


def nitch_native_html() -> dict:
    cache = state_dir() / "nitch-native.json"
    now = time.time()
    try:
        cached = json.loads(cache.read_text(encoding="utf-8"))
        if cached.get("html") and now - float(cached.get("at", 0)) < 600:
            return {"ok": True, "html": cached["html"], "cols": cached["cols"], "rows": cached["rows"],
                    "tool": "nitch-native", "cached": True}
    except (OSError, ValueError, TypeError):
        pass
    system = platform.system()
    info: dict = {"system": system, "host": socket.gethostname().split(".")[0],
                  "shell": Path(os.environ.get("SHELL", "")).name or None, "pkgs": _pkg_count()}
    try:
        import getpass
        info["user"] = getpass.getuser()
    except Exception:
        info["user"] = os.environ.get("USER", "")
    if system == "Darwin":
        name, ver = _run(["sw_vers", "-productName"]), _run(["sw_vers", "-productVersion"])
        info["os"] = ("macOS %s" % ver) if ver else (name or "macOS")
        info["kernel"] = "Darwin " + platform.release()
        mem = _memory_macos()
    else:
        info["os"] = platform.system()
        try:
            for line in Path("/etc/os-release").read_text().splitlines():
                if line.startswith("PRETTY_NAME="):
                    info["os"] = line.split("=", 1)[1].strip().strip('"')
                    break
        except OSError:
            pass
        info["kernel"] = "Linux " + platform.release()
        mem = _memory_linux()
    up = _uptime_seconds()
    info["uptime"] = _human_uptime(up) if up is not None else None
    if mem:
        mib = lambda b: "%dMiB" % round(b / 1048576)
        info["memory"] = "%s | %s" % (mib(mem[0]), mib(mem[1]))
    html, cols, nrows = ansi_to_html(nitch_render(info))
    try:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps({"at": now, "html": html, "cols": cols, "rows": nrows}), encoding="utf-8")
    except OSError:
        pass
    return {"ok": True, "html": html, "cols": cols, "rows": nrows, "tool": "nitch-native"}


def nitch_html() -> dict:
    res = _fetch_tool_html("nitch", "NIXFOX_NITCH_BIN", [])
    # nitch is Linux-only in nixpkgs: on hosts without it, render the nitch layout natively.
    if not res.get("ok") and not os.environ.get("NIXFOX_NITCH_BIN") and not _tool_bin("nitch", "NIXFOX_NITCH_BIN"):
        return nitch_native_html()
    return res


def open_ax_settings() -> dict:
    if platform.system() != "Darwin":
        return {"ok": False, "error": "macOS only"}
    try:
        subprocess.run(["open", "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"],
                       timeout=5, check=False, stdin=subprocess.DEVNULL)
    except (OSError, subprocess.SubprocessError) as exc:
        return {"ok": False, "error": str(exc)}
    return {"ok": True}


def sysinfo() -> dict:
    system = platform.system()
    user = ""
    try:
        import getpass

        user = getpass.getuser()
    except Exception:
        user = os.environ.get("USER", "")
    info: dict = {
        "user": user,
        "host": socket.gethostname().split(".")[0],
        "os": platform.platform(),
        "kernel": platform.release(),
        "arch": platform.machine(),
        "cpu": None,
        "cores": os.cpu_count(),
        "memory_used": None,
        "memory_total": None,
        "memory_pct": None,
        "uptime": None,
        "uptime_seconds": None,
        "battery": None,
    }

    if system == "Darwin":
        name = _run(["sw_vers", "-productName"])
        version = _run(["sw_vers", "-productVersion"])
        if name and version:
            info["os"] = f"{name} {version}"
        info["kernel"] = f"Darwin {platform.release()}"
        info["cpu"] = _run(["sysctl", "-n", "machdep.cpu.brand_string"])
        mem = _memory_macos()
    else:
        try:
            for line in Path("/etc/os-release").read_text().splitlines():
                if line.startswith("PRETTY_NAME="):
                    info["os"] = line.split("=", 1)[1].strip().strip('"')
                    break
        except OSError:
            pass
        info["kernel"] = f"Linux {platform.release()}"
        cpu = None
        try:
            for line in Path("/proc/cpuinfo").read_text().splitlines():
                if line.startswith("model name"):
                    cpu = line.split(":", 1)[1].strip()
                    break
        except OSError:
            pass
        info["cpu"] = cpu
        mem = _memory_linux()

    if mem is not None:
        used, total = mem
        info["memory_used"] = _human_bytes(used)
        info["memory_total"] = _human_bytes(total)
        info["memory_pct"] = round(100.0 * used / total) if total else None

    uptime = _uptime_seconds()
    if uptime is not None:
        info["uptime_seconds"] = int(uptime)
        info["uptime"] = _human_uptime(uptime)

    info["battery"] = _battery()
    info.update(_sysinfo_static(system))
    try:
        du = shutil.disk_usage("/")
        info["disk"] = f"{_human_bytes(du.used)} / {_human_bytes(du.total)} ({round(100.0 * du.used / du.total)}%)"
    except OSError:
        info["disk"] = None
    return info


# ---------------------------------------------------------------------------
# GitHub (start page pane): contribution calendar + top repos through `gh`
# ---------------------------------------------------------------------------

GITHUB_TTL = 30 * 60
_GH_QUERY = """
query($login: String!) {
  user(login: $login) {
    login
    followers { totalCount }
    contributionsCollection {
      contributionCalendar {
        totalContributions
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
    repositories(first: 6, orderBy: {field: STARGAZERS, direction: DESC}, ownerAffiliations: OWNER, privacy: PUBLIC, isFork: false) {
      nodes { name stargazerCount pushedAt primaryLanguage { name } }
    }
  }
}
"""
_GH_LEVELS = {"NONE": 0, "FIRST_QUARTILE": 1, "SECOND_QUARTILE": 2, "THIRD_QUARTILE": 3, "FOURTH_QUARTILE": 4}


def _find_gh() -> str | None:
    user = os.environ.get("USER", "")
    path = os.pathsep.join(
        [
            os.environ.get("PATH", ""),
            str(Path.home() / ".nix-profile" / "bin"),
            f"/etc/profiles/per-user/{user}/bin",
            "/run/current-system/sw/bin",
            "/opt/homebrew/bin",
            "/usr/local/bin",
        ]
    )
    return shutil.which("gh", path=path)


def _github_cache_file() -> Path:
    return state_dir() / "github-cache.json"


_GH_LOGIN_RE = re.compile(r"^[A-Za-z0-9-]{1,39}$")
GITHUB_FAIL_TTL = 5 * 60


def _github_fetch(user: str | None) -> dict:
    gh = _find_gh()
    if not gh:
        return {"ok": False, "error": "gh not found"}
    if user is not None and not _GH_LOGIN_RE.fullmatch(user):
        return {"ok": False, "error": "invalid github user name"}
    if not user:
        try:
            who = subprocess.run(
                [gh, "api", "user", "--jq", ".login"],
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                timeout=6,
                check=False,
            )
        except subprocess.TimeoutExpired:
            return {"ok": False, "error": "gh timed out (network?)"}
        except (OSError, subprocess.SubprocessError) as exc:
            return {"ok": False, "error": f"gh: {exc}"}
        user = who.stdout.decode("utf-8", "replace").strip()
        if who.returncode != 0 or not _GH_LOGIN_RE.fullmatch(user):
            return {"ok": False, "error": "gh not logged in (run: gh auth login)"}
    try:
        out = subprocess.run(
            [gh, "api", "graphql", "-f", f"query={_GH_QUERY}", "-f", f"login={user}"],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=15,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "gh timed out (network?)"}
    except (OSError, subprocess.SubprocessError) as exc:
        return {"ok": False, "error": f"gh: {exc}"}
    if out.returncode != 0:
        return {"ok": False, "error": out.stderr.decode("utf-8", "replace").strip()[:200] or "gh failed"}
    try:
        node = json.loads(out.stdout.decode("utf-8", "replace"))["data"]["user"]
        cal = node["contributionsCollection"]["contributionCalendar"]
        days = [
            {"date": d["date"], "count": d["contributionCount"], "level": _GH_LEVELS.get(d["contributionLevel"], 0)}
            for w in cal["weeks"]
            for d in w["contributionDays"]
        ]
        repos = [
            {
                "name": r["name"],
                "stars": r["stargazerCount"],
                "lang": (r.get("primaryLanguage") or {}).get("name"),
                "pushed": r.get("pushedAt"),
            }
            for r in node["repositories"]["nodes"]
        ]
        return {
            "ok": True,
            "user": node["login"],
            "calendar": days,
            "totals": {"contributions": cal["totalContributions"]},
            "repos": repos,
            "followers": node["followers"]["totalCount"],
            "fetched": int(time.time()),
        }
    except (ValueError, KeyError, TypeError) as exc:
        return {"ok": False, "error": f"bad gh response: {exc}"}


def github_info(message: dict | None = None) -> dict:
    want = str((message or {}).get("user") or "").strip() or None
    cache = _github_cache_file()
    fail = cache.with_name("github-fail.json")
    cached = None
    try:
        cached = json.loads(cache.read_text())
        fresh = time.time() - cached.get("fetched", 0) < GITHUB_TTL
        if cached.get("ok") and fresh and (not want or want.lower() == cached.get("user", "").lower()):
            return cached
    except (OSError, ValueError, AttributeError):
        cached = None
    stale = None
    if isinstance(cached, dict) and cached.get("ok") and (not want or want.lower() == cached.get("user", "").lower()):
        stale = {**cached, "stale": True}  # offline: show the last good data
    try:  # recent failure: don't spawn gh again on every new tab
        f = json.loads(fail.read_text())
        if time.time() - f.get("at", 0) < GITHUB_FAIL_TTL and f.get("user") == (want or ""):
            return stale or {"ok": False, "error": f.get("error", "github unavailable")}
    except (OSError, ValueError, AttributeError):
        pass
    res = _github_fetch(want)
    try:
        cache.parent.mkdir(parents=True, exist_ok=True)
        if res.get("ok"):
            atomic_write(cache, json.dumps(res))
            fail.unlink(missing_ok=True)
        else:
            atomic_write(fail, json.dumps({"at": time.time(), "user": want or "", "error": res.get("error")}))
    except OSError:
        pass
    if res.get("ok"):
        return res
    return stale or res


# ---------------------------------------------------------------------------
# embedded terminal PTY sessions + external terminal launcher
# ---------------------------------------------------------------------------

TERM_SESSIONS: dict[int, dict] = {}
TERM_FD_TO_ID: dict[int, int] = {}
TERM_NEXT_ID = 0


def _as_int(value, default: int, low: int, high: int) -> int:
    try:
        n = int(value)
    except (TypeError, ValueError):
        n = default
    return max(low, min(high, n))


def _user_shell() -> str:
    shell = os.environ.get("SHELL")
    if shell and os.path.exists(shell):
        return shell
    try:
        import pwd

        shell = pwd.getpwuid(os.getuid()).pw_shell
        if shell and os.path.exists(shell):
            return shell
    except Exception:
        pass
    return "/bin/zsh" if sys.platform == "darwin" else "/bin/bash"


def _split_panes_process_group(pid: int) -> None:
    if pid <= 0:
        return
    try:
        os.killpg(pid, signal.SIGHUP)
        return
    except ProcessLookupError:
        return
    except Exception:
        pass
    try:
        os.kill(pid, signal.SIGHUP)
    except Exception:
        pass


def _allowed_shell_realpaths() -> set:
    cands = ["/bin/zsh", "/bin/bash", "/bin/sh"]
    env_shell = os.environ.get("SHELL")
    if env_shell:
        cands.append(env_shell)
    try:
        with open("/etc/shells") as fh:
            for line in fh:
                line = line.strip()
                if line and not line.startswith("#"):
                    cands.append(line)
    except OSError:
        pass
    names = ("fish", "zsh", "bash")
    for name in names:
        cands.append(os.path.expanduser(f"~/.nix-profile/bin/{name}"))
        user = os.environ.get("USER")
        if user:
            cands.append(f"/etc/profiles/per-user/{user}/bin/{name}")
    out = set()
    for c in cands:
        if os.path.isabs(c) and os.path.exists(c):
            out.add(os.path.realpath(c))
    return out


def term_open(message: dict) -> dict:
    global TERM_NEXT_ID
    shell = str(message.get("shell") or _user_shell())
    if not os.path.isabs(shell):
        shell = shutil.which(shell) or shell
    if not os.path.exists(shell):
        return {"ok": False, "error": f"shell not found: {shell}"}
    shell = os.path.realpath(shell)
    if shell not in _allowed_shell_realpaths():
        return {"ok": False, "error": f"shell not allowed: {shell}"}
    cols = _as_int(message.get("cols"), 80, 2, 500)
    rows = _as_int(message.get("rows"), 24, 2, 300)
    cwd = str(message.get("cwd") or os.path.expanduser("~"))
    if not os.path.isdir(cwd):
        cwd = os.path.expanduser("~")
    term_token = secrets.token_hex(16)  # per-PTY secret: nvim echoes it in its OSC 5150 reports
    try:
        pid, fd = pty.fork()
    except Exception as exc:
        return {"ok": False, "error": f"pty fork: {exc}"}
    if pid == 0:
        try:
            try:
                os.chdir(cwd)
            except OSError:
                pass
            env = os.environ.copy()
            env["TERM"] = "xterm-256color"
            env["COLORTERM"] = "truecolor"
            env["TERM_PROGRAM"] = "nixfox"
            env["TERM_PROGRAM_VERSION"] = "0.1.0"
            env["NIXFOX_TERM"] = term_token
            name = os.path.basename(shell)
            os.execve(shell, ["-" + name], env)
        except Exception:
            os._exit(127)
    try:
        fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
    except Exception:
        pass
    TERM_NEXT_ID += 1
    tid = TERM_NEXT_ID
    TERM_SESSIONS[tid] = {"fd": fd, "pid": pid, "shell": shell, "cwd": cwd}
    TERM_FD_TO_ID[fd] = tid
    return {
        "ok": True,
        "id": tid,
        "pid": pid,
        "shell": shell,
        "cwd": cwd,
        "cols": cols,
        "rows": rows,
        "token": term_token,
    }


def term_write(message: dict) -> dict:
    tid = _as_int(message.get("id"), 0, 0, 1 << 30)
    sess = TERM_SESSIONS.get(tid)
    if not sess:
        return {"ok": False, "error": "no such terminal"}
    try:
        if isinstance(message.get("text"), str):
            raw = message["text"].encode("utf-8")  # plain JSON string, no base64
        else:
            raw = base64.b64decode(str(message.get("data") or ""))
    except Exception:
        return {"ok": False, "error": "bad terminal input"}
    if not raw:
        return {"ok": True}
    try:
        view = memoryview(raw)
        while view:
            written = os.write(sess["fd"], view)
            if written <= 0:
                break
            view = view[written:]
    except OSError as exc:
        if exc.errno not in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EIO):
            return {"ok": False, "error": str(exc)}
    return {"ok": True}


def term_resize(message: dict) -> dict:
    tid = _as_int(message.get("id"), 0, 0, 1 << 30)
    sess = TERM_SESSIONS.get(tid)
    if not sess:
        return {"ok": False, "error": "no such terminal"}
    cols = _as_int(message.get("cols"), 80, 2, 500)
    rows = _as_int(message.get("rows"), 24, 2, 300)
    try:
        fcntl.ioctl(
            sess["fd"], termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0)
        )
    except Exception as exc:
        return {"ok": False, "error": str(exc)}
    try:
        os.kill(sess["pid"], signal.SIGWINCH)
    except Exception:
        pass
    return {"ok": True}


def _reap(pid: int, wait: bool = False) -> int | None:
    if pid <= 0:
        return None
    try:
        wpid, status = os.waitpid(pid, 0 if wait else os.WNOHANG)
    except (ChildProcessError, OSError):
        return None
    if wpid == 0:
        return None
    if os.WIFEXITED(status):
        return os.WEXITSTATUS(status)
    if os.WIFSIGNALED(status):
        return 128 + os.WTERMSIG(status)
    return None


def term_close(message: dict) -> dict:
    tid = _as_int(message.get("id"), 0, 0, 1 << 30)
    sess = TERM_SESSIONS.pop(tid, None)
    if not sess:
        return {"ok": True}
    fd = sess["fd"]
    pid = sess["pid"]
    TERM_FD_TO_ID.pop(fd, None)
    _split_panes_process_group(pid)
    try:
        os.close(fd)
    except OSError:
        pass
    code = _reap(pid, wait=False)
    if code is None:
        try:
            os.kill(pid, signal.SIGTERM)
        except Exception:
            pass
    return {"ok": True}


def _finish_term(tid: int) -> None:
    sess = TERM_SESSIONS.pop(tid, None)
    if not sess:
        return
    fd = sess["fd"]
    pid = sess["pid"]
    TERM_FD_TO_ID.pop(fd, None)
    try:
        os.close(fd)
    except OSError:
        pass
    code = _reap(pid, wait=False)
    if code is None:
        _split_panes_process_group(pid)
        code = _reap(pid, wait=False)
    if code is None:
        code = 0
    try:
        native_write({"event": "termExit", "id": tid, "code": code})
    except Exception:
        pass


def _close_all_terms() -> None:
    for tid in list(TERM_SESSIONS):
        sess = TERM_SESSIONS.pop(tid, None)
        if not sess:
            continue
        TERM_FD_TO_ID.pop(sess["fd"], None)
        _split_panes_process_group(sess["pid"])
        try:
            os.close(sess["fd"])
        except OSError:
            pass
        _reap(sess["pid"], wait=False)


def _mac_app_path(candidates: list[str]) -> str | None:
    for path in candidates:
        if path and os.path.exists(path):
            return path
    return None


# ---------------------------------------------------------------------------
# Window tiling (nixfox-tile Swift helper, macOS Accessibility)
# ---------------------------------------------------------------------------

TILE_TIMEOUT = 8.0


def _tile_bin() -> str | None:
    """Path of the nixfox-tile helper: $NIXFOX_TILE_BIN (baked by Nix, or a
    test double), else PATH."""
    explicit = os.environ.get("NIXFOX_TILE_BIN")
    if explicit:
        return explicit
    return shutil.which("nixfox-tile")


def _browser_pid() -> int | None:
    """Firefox spawns the native host itself, so our parent is the browser."""
    ppid = os.getppid()
    return ppid if ppid > 1 else None


def tile_run(args: list[str], *, with_pid: bool = True, timeout: float = TILE_TIMEOUT) -> dict:
    binary = _tile_bin()
    if not binary:
        return {"ok": False, "error": "nixfox-tile helper not available (macOS only)"}
    argv = [binary] + args
    pid = _browser_pid() if with_pid else None
    if pid and "--browser-pid" not in args:
        argv += ["--browser-pid", str(pid)]
    try:
        proc = subprocess.run(
            argv, capture_output=True, text=True, timeout=timeout, check=False
        )
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "nixfox-tile timed out"}
    except OSError as exc:
        return {"ok": False, "error": f"nixfox-tile: {exc}"}
    try:
        out = json.loads(proc.stdout.strip().splitlines()[-1]) if proc.stdout.strip() else {}
    except (ValueError, IndexError):
        out = {"ok": False, "error": (proc.stdout or proc.stderr or "bad helper output").strip()[:300]}
    if not isinstance(out, dict):
        out = {"ok": False, "error": "bad helper output"}
    if proc.returncode != 0 and out.get("ok") is not False:
        out = {"ok": False, "error": (proc.stderr or "helper failed").strip()[:300]}
    return out


_SAFE_COMMAND = re.compile(r"^[A-Za-z0-9_./ =:+-]{1,200}$")


def tile_native(message: dict, with_pid: bool = True) -> dict:
    cmd = message.get("cmd")
    if cmd == "tile":
        side = str(message.get("side") or "right")
        if side not in ("right", "bottom"):
            raise ValueError("side must be right or bottom")
        try:
            ratio = float(message.get("ratio") or 0.4)
        except (TypeError, ValueError):
            ratio = 0.4
        ratio = min(0.8, max(0.15, ratio))
        app = str(message.get("app") or "Ghostty")
        if not re.fullmatch(r"[A-Za-z0-9 ._-]{1,40}", app):
            raise ValueError("bad app name")
        args = ["tile", "--app", app, "--side", side, "--ratio", f"{ratio:g}"]
        command = str(message.get("command") or "")
        if command:
            if not _SAFE_COMMAND.fullmatch(command):
                raise ValueError("bad terminal command")
            args += ["--command", command]
        return tile_run(args, with_pid=with_pid)
    if cmd == "untile":
        return tile_run(["untile"], with_pid=with_pid)
    if cmd == "focusApp":
        app = str(message.get("app") or "Ghostty")
        if not re.fullmatch(r"[A-Za-z0-9 ._-]{1,40}", app):
            raise ValueError("bad app name")
        return tile_run(["focus", "--app", app], with_pid=with_pid)
    return tile_run(["status"], with_pid=with_pid)



def open_external_terminal(message: dict) -> dict:
    """Spawn the OS terminal: Terminal.app or Ghostty on macOS, the user's
    default terminal on Linux. `app` can be "ghostty" or "terminal"."""
    app = str(message.get("app") or "").strip().lower()
    cwd = str(message.get("cwd") or os.path.expanduser("~"))
    if not os.path.isdir(cwd):
        cwd = os.path.expanduser("~")
    if sys.platform == "darwin":
        if app == "ghostty":
            ghostty_app = _mac_app_path(
                [
                    "/Applications/Ghostty.app",
                    os.path.expanduser("~/Applications/Ghostty.app"),
                    os.path.expanduser("~/Applications/Home Manager Apps/Ghostty.app"),
                ]
            )
            if ghostty_app:
                try:
                    subprocess.Popen(
                        [
                            "open",
                            "-na",
                            ghostty_app,
                            "--args",
                            f"--working-directory={cwd}",
                        ],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        start_new_session=True,
                    )
                    return {"ok": True, "app": "ghostty", "path": ghostty_app}
                except Exception as exc:
                    return {"ok": False, "error": f"ghostty launch: {exc}"}
            binary = shutil.which("ghostty")
            if binary:
                try:
                    subprocess.Popen(
                        [binary, f"--working-directory={cwd}"],
                        cwd=cwd,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                        start_new_session=True,
                    )
                    return {"ok": True, "app": "ghostty", "path": binary}
                except Exception as exc:
                    return {"ok": False, "error": f"ghostty launch: {exc}"}
            return {"ok": False, "error": "Ghostty not found"}
        terminal_app = _mac_app_path(
            [
                "/System/Applications/Utilities/Terminal.app",
                "/Applications/Utilities/Terminal.app",
                "/Applications/Terminal.app",
            ]
        )
        if not terminal_app:
            return {"ok": False, "error": "Terminal.app not found"}
        try:
            subprocess.Popen(
                ["open", "-na", terminal_app, cwd],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            return {"ok": True, "app": "terminal", "path": terminal_app}
        except Exception as exc:
            return {"ok": False, "error": f"Terminal launch: {exc}"}
    # Linux / other Unix: Ghostty when asked and available, otherwise default.
    if app == "ghostty":
        binary = shutil.which("ghostty")
        if binary:
            try:
                subprocess.Popen(
                    [binary, f"--working-directory={cwd}"],
                    cwd=cwd,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                    start_new_session=True,
                )
                return {"ok": True, "app": "ghostty", "path": binary}
            except Exception as exc:
                return {"ok": False, "error": f"ghostty launch: {exc}"}
        return {"ok": False, "error": "Ghostty not found"}
    preferred = os.environ.get("TERMINAL", "").strip()
    binary = shutil.which(preferred) if preferred else None
    if not binary:
        for name in (
            "x-terminal-emulator",
            "xdg-terminal-exec",
            "gnome-terminal",
            "konsole",
            "alacritty",
            "kitty",
            "wezterm",
            "foot",
            "xterm",
        ):
            candidate = shutil.which(name)
            if candidate:
                binary = candidate
                break
    if not binary:
        return {"ok": False, "error": "no default terminal found (set $TERMINAL)"}
    try:
        subprocess.Popen(
            [binary],
            cwd=cwd,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            start_new_session=True,
        )
        return {"ok": True, "app": "default", "path": binary}
    except Exception as exc:
        return {"ok": False, "error": f"terminal launch: {exc}"}


# ---------------------------------------------------------------------------
# extension manager: dotfiles-persisted add-on list (firefox/extensions.json)
# ---------------------------------------------------------------------------

EXT_ID_RE = re.compile(r"^[A-Za-z0-9@._{}-]{1,200}$")
EXT_URL_PREFIX = "https://addons.mozilla.org/"


def ext_url_ok(url: str) -> bool:
    """Same rule as amoUrlAllowed in background.js: https, host exactly
    addons.mozilla.org, no credentials/port, path ends .xpi (query allowed)."""
    try:
        parts = urlsplit(url)
        return (parts.scheme == "https" and parts.netloc == "addons.mozilla.org"
                and parts.path.endswith(".xpi"))
    except ValueError:
        return False


def dotfiles_dir() -> Path:
    root = Path(os.environ.get("NIXFOX_DOTFILES") or (Path.home() / "dotfiles")).expanduser()
    root = root.resolve()
    if not (root / "flake.nix").is_file():
        raise ValueError(f"not a dotfiles checkout (no flake.nix): {root}")
    return root


def extensions_path() -> Path:
    return dotfiles_dir() / "firefox" / "extensions.json"


def ext_load(path: Path) -> list:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return []
    if not isinstance(data, list):
        raise ValueError(f"{path}: expected a JSON list")
    return [e for e in data if isinstance(e, dict)]


def ext_save(path: Path, entries: list) -> bool:
    entries = sorted(entries, key=lambda e: (str(e.get("name", "")).lower(), str(e.get("id", ""))))
    text = json.dumps(entries, indent=2, ensure_ascii=False) + "\n"
    try:
        if path.read_text(encoding="utf-8") == text:
            return False
    except FileNotFoundError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".extensions.", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return True


def ext_sri(value: str) -> str:
    value = str(value or "").strip()
    if value.startswith("sha256:"):
        value = value[7:]
    if re.fullmatch(r"[0-9a-fA-F]{64}", value):
        return "sha256-" + base64.b64encode(bytes.fromhex(value)).decode("ascii")
    if value.startswith("sha256-"):
        try:
            if len(base64.b64decode(value[7:], validate=True)) == 32:
                return value
        except Exception:  # noqa: BLE001
            pass
    raise ValueError("sha256 must be 64 hex chars")


def ext_valid_id(value) -> str:
    value = str(value or "")
    if not EXT_ID_RE.fullmatch(value):
        raise ValueError("invalid add-on id")
    return value


def ext_add(message: dict) -> dict:
    ext_id = ext_valid_id(message.get("id"))
    url = str(message.get("url") or "")
    # NIXFOX_EXT_TEST=1 (test harness only) also admits the loopback fixture server.
    test_ok = os.environ.get("NIXFOX_EXT_TEST") == "1" and re.match(r"^http://127\.0\.0\.1:\d+/", url)
    if not (ext_url_ok(url) or (test_ok and urlsplit(url).path.endswith(".xpi"))) or any(c in url for c in " \t\r\n\"'\\"):
        raise ValueError("url must be an https://addons.mozilla.org/ .xpi")
    slug = str(message.get("slug") or "")
    if not re.fullmatch(r"[A-Za-z0-9._+-]{1,200}", slug):
        raise ValueError("invalid slug")
    name = str(message.get("name") or slug)[:200]
    entry = {"id": ext_id, "slug": slug, "name": name, "url": url, "sha256": ext_sri(message.get("sha256"))}
    version = str(message.get("version") or "")
    if re.fullmatch(r"[A-Za-z0-9._+-]{1,64}", version):
        entry["version"] = version
    path = extensions_path()
    entries = [e for e in ext_load(path) if e.get("id") != ext_id]
    entries.append(entry)
    return {"ok": True, "path": str(path), "changed": ext_save(path, entries)}


def ext_remove(message: dict) -> dict:
    ext_id = ext_valid_id(message.get("id"))
    path = extensions_path()
    entries = ext_load(path)
    kept = [e for e in entries if e.get("id") != ext_id]
    changed = ext_save(path, kept) if len(kept) != len(entries) else False
    return {"ok": True, "path": str(path), "changed": changed}


def ext_list(_message: dict | None = None) -> dict:
    path = extensions_path()
    return {"ok": True, "path": str(path), "extensions": ext_load(path)}


# ---------------------------------------------------------------------------
# persistent settings (~/dotfiles/firefox/settings.json, read by firefox.nix)
# ---------------------------------------------------------------------------
# The host validates EVERY write against this table (mirror of
# firefox/extension/shared/settings-schema.js; the page is not trusted for types
# or ranges), so the JSON can never break Nix evaluation.
#
#   {"nixfox": {<option paths>}, "knobs": {...}, "theme": "...",
#    "firefoxPrefs": {...}, "keys": {"leader": {...}, "ctrlw": {...}},
#    "settings": {"openAs": "..."}}

SETTINGS_FILE = "settings.json"
_SAFE_COMMAND_RE = re.compile(r"^[A-Za-z0-9_./ =:+-]{1,200}$")
_FONT_FAMILY_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9 _.-]{0,59}$")
_GH_USER_RE = re.compile(r"^[A-Za-z0-9-]{0,39}$")
_HOST_GLOB_RE = re.compile(r"^[A-Za-z0-9*.-]{1,253}$")
_LAYOUTS = ["split", "three-columns", "left-stack", "top-wide"]
_PANES = ["fetch", "github", "matrix"]
_FETCH_TOOLS = ["nitch", "fastfetch"]

# id -> (kind, a, b); kinds: bool, int(min,max), float(min,max), enum(list),
# str(regex), list-enum(list), list-str(regex)
SETTINGS_SPEC: dict = {
    "nixfox.terminal.backend": ("enum", ["ghostty", "xterm"], None),
    "nixfox.terminal.position": ("enum", ["side", "bottom"], None),
    "nixfox.terminal.ratio": ("float", 0.15, 0.8),
    "nixfox.terminal.command": ("str", _SAFE_COMMAND_RE, None),
    "nixfox.font.family": ("str", _FONT_FAMILY_RE, None),
    "nixfox.font.weight": ("int", 100, 900),
    "nixfox.start.boot.enabled": ("bool", None, None),
    "nixfox.start.boot.minMs": ("int", 1, 60000),
    "nixfox.start.layout": ("enum", _LAYOUTS, None),
    "nixfox.start.panes": ("list-enum", _PANES, None),
    "nixfox.start.fetch.tool": ("enum", _FETCH_TOOLS, None),
    "nixfox.start.github.enabled": ("bool", None, None),
    "nixfox.start.github.user": ("str", _GH_USER_RE, None),
    "nixfox.start.matrix.speed": ("float", 0.1, 5.0),
    "nixfox.start.matrix.density": ("float", 0.1, 5.0),
    "nixfox.start.matrix.charset": ("enum", ["katakana", "binary", "ascii"], None),
    "nixfox.start.saver.enabled": ("bool", None, None),
    "nixfox.start.saver.idleMinutes": ("float", 0.5, 240.0),
    "nixfox.start.saver.scene": ("enum", ["random", "gothic-l", "drift", "level-0"], None),
    "nixfox.passthroughSites": ("list-str", _HOST_GLOB_RE, None),
    "theme": ("theme", None, None),
    "firefox.defaultEngine": ("str", re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._+()-]{0,59}"), None),
    "settings.openAs": ("enum", ["float", "side", "bottom", "tab"], None),
}
for _name, (_kind, _lo, _hi) in KNOBS.items():
    SETTINGS_SPEC["knobs." + _name] = (_kind, _lo, _hi)
SETTINGS_SPEC["knobs.preset"] = ("enum", ["dim", "standard", "overdrive"], None)

FIREFOX_PREFS = {
    "browser.search.suggest.enabled": ("bool", None, None),
    "browser.urlbar.suggest.history": ("bool", None, None),
    "browser.urlbar.suggest.bookmark": ("bool", None, None),
    "browser.urlbar.suggest.openpage": ("bool", None, None),
    "browser.urlbar.suggest.searches": ("bool", None, None),
    "privacy.trackingprotection.enabled": ("bool", None, None),
    "privacy.trackingprotection.socialtracking.enabled": ("bool", None, None),
    "privacy.globalprivacycontrol.enabled": ("bool", None, None),
    "privacy.donottrackheader.enabled": ("bool", None, None),
    "network.cookie.cookieBehavior": ("enum-int", [0, 1, 2, 3, 4, 5], None),
    "privacy.sanitize.sanitizeOnShutdown": ("bool", None, None),
    "signon.rememberSignons": ("bool", None, None),
    "browser.download.useDownloadDir": ("bool", None, None),
    "browser.download.dir": ("dir", None, None),
    "browser.download.always_ask_before_handling_new_types": ("bool", None, None),
    "browser.startup.page": ("enum-int", [0, 1, 3], None),
    "browser.startup.homepage": ("home", None, None),
    "general.smoothScroll": ("bool", None, None),
    "general.autoScroll": ("bool", None, None),
    "mousewheel.default.delta_multiplier_y": ("int", 50, 400),
    "media.autoplay.default": ("enum-int", [0, 1, 5], None),
    "media.autoplay.blocking_policy": ("enum-int", [0, 1, 2], None),
    "browser.tabs.loadInBackground": ("bool", None, None),
}
for _name, _spec in FIREFOX_PREFS.items():
    SETTINGS_SPEC["firefoxPrefs." + _name] = _spec

LEADER_KEYS = {
    "sidebar": "e", "focusSidebar": "h", "paletteSpace": " ", "terminalTab": "T",
    "terminal": "t", "palette": "p", "open": "o", "splitDown": "s",
    "splitRight": "v", "window": "w", "settings": ",", "help": "?",
}
CTRLW_KEYS = {
    "splitRight": "v", "splitDown": "s", "close": "q", "zoom": "o", "equalize": "=",
    "moveLeft": "H", "moveDown": "J", "moveUp": "K", "moveRight": "L",
    "focusLeft": "h", "focusDown": "j", "focusUp": "k", "focusRight": "l",
    "next": "w", "prev": "W",
}
for _name in LEADER_KEYS:
    SETTINGS_SPEC["keys.leader." + _name] = ("key", None, None)
for _name in CTRLW_KEYS:
    SETTINGS_SPEC["keys.ctrlw." + _name] = ("key", None, None)


def settings_path() -> Path:
    return dotfiles_dir() / "firefox" / SETTINGS_FILE


def settings_load(path: Path) -> dict:
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except FileNotFoundError:
        return {}
    except ValueError as exc:
        raise ValueError(f"{path}: invalid JSON ({exc})")
    if not isinstance(data, dict):
        raise ValueError(f"{path}: expected a JSON object")
    return data


def settings_save(path: Path, data: dict) -> bool:
    text = json.dumps(data, indent=2, sort_keys=True) + "\n"
    try:
        if path.read_text(encoding="utf-8") == text:
            return False
    except FileNotFoundError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(prefix=".settings.", suffix=".json", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(text)
        os.replace(tmp, path)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise
    return True


def _is_num(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and value == value \
        and value not in (float("inf"), float("-inf"))


def _no_ctl(text: str) -> bool:
    return not any(ord(c) < 32 or ord(c) == 127 for c in text)


def settings_check(setting: str, value):
    """Validate `value` for the settings id; return the normalised value."""
    spec = SETTINGS_SPEC.get(setting) if isinstance(setting, str) else None
    if spec is None:
        raise ValueError(f"unknown setting: {str(setting)[:80]}")
    kind, a, b = spec
    if kind == "bool":
        if not isinstance(value, bool):
            raise ValueError(f"{setting} expects true/false")
        return value
    if kind == "int":
        if not _is_num(value) or int(value) != value or not (a <= value <= b):
            raise ValueError(f"{setting} expects an integer between {a} and {b}")
        return int(value)
    if kind == "float":
        if not _is_num(value) or not (a <= value <= b):
            raise ValueError(f"{setting} expects a number between {a} and {b}")
        return round(float(value), 2) if setting.startswith("knobs.") else float(value)
    if kind == "enum":
        if not isinstance(value, str) or value not in a:
            raise ValueError(f"{setting} expects one of {', '.join(a)}")
        return value
    if kind == "enum-int":
        if not _is_num(value) or int(value) != value or int(value) not in a:
            raise ValueError(f"{setting} expects one of {a}")
        return int(value)
    if kind == "str":
        if not isinstance(value, str) or not a.fullmatch(value):
            raise ValueError(f"{setting}: invalid text")
        return value
    if kind == "list-enum":
        if not isinstance(value, list) or len(value) > len(a) or any(not isinstance(v, str) or v not in a for v in value) \
                or len(set(value)) != len(value):
            raise ValueError(f"{setting} expects a list of unique values from {', '.join(a)}")
        return list(value)
    if kind == "list-str":
        if not isinstance(value, list) or len(value) > 100 or any(not isinstance(v, str) or not a.fullmatch(v) for v in value):
            raise ValueError(f"{setting}: invalid list")
        return list(value)
    if kind == "theme":
        if not isinstance(value, str) or value not in theme_names():
            raise ValueError("unknown theme")
        return value
    if kind == "key":
        if not isinstance(value, str) or len(value) != 1 or not (33 <= ord(value) <= 126):
            raise ValueError("a key must be one printable character")
        return value
    if kind == "dir":
        if not isinstance(value, str) or len(value) > 1024 or not _no_ctl(value) \
                or not value.startswith("/") or ".." in value.split("/") or not os.path.isdir(value):
            raise ValueError("download dir must be an absolute path to an existing directory")
        return value
    if kind == "home":
        if not isinstance(value, str) or len(value) > 1024 or not _no_ctl(value) or " " in value or "|" in value \
                or not (re.fullmatch(r"https?://[^\s|]+", value, re.I) or re.fullmatch(r"about:[a-z-]+", value, re.I)):
            raise ValueError("homepage must be http(s) or about:")
        return value
    raise ValueError("bad setting spec")


def _settings_parts(setting: str):
    """Location inside settings.json for a validated id: list of keys."""
    head, _, rest = setting.partition(".")
    if setting == "theme":
        return ["theme"]
    if head == "nixfox":
        return ["nixfox"] + rest.split(".")
    if head in ("knobs", "settings", "firefox"):
        return [head, rest]
    if head == "firefoxPrefs":
        return [head, rest]  # pref names contain dots; stored flat
    if head == "keys":
        group, _, name = rest.partition(".")
        return ["keys", group, name]
    raise ValueError("bad setting")


def settings_flatten(data: dict) -> dict:
    flat = {}
    for setting in SETTINGS_SPEC:
        node = data
        for part in _settings_parts(setting):
            if not isinstance(node, dict) or part not in node:
                node = None
                break
            node = node[part]
        else:
            flat[setting] = node
    return flat


def settings_get(_message: dict | None = None) -> dict:
    path = settings_path()
    data = settings_load(path)
    return {"ok": True, "path": str(path), "settings": settings_flatten(data)}


def _settings_prune(data: dict, parts: list) -> None:
    node = data
    chain = []
    for part in parts[:-1]:
        if not isinstance(node, dict) or part not in node:
            return
        chain.append((node, part))
        node = node[part]
    if isinstance(node, dict):
        node.pop(parts[-1], None)
    for parent, key in reversed(chain):
        if isinstance(parent.get(key), dict) and not parent[key]:
            del parent[key]


def settings_set(message: dict) -> dict:
    setting = message.get("path")
    value = settings_check(setting, message.get("value"))
    path = settings_path()
    flat = settings_flatten(settings_load(path))
    if setting.startswith("keys."):
        group = setting.split(".")[1]
        table = LEADER_KEYS if group == "leader" else CTRLW_KEYS
        eff = {name: flat.get(f"keys.{group}.{name}", default) for name, default in table.items()}
        name = setting.split(".")[2]
        for other, key in eff.items():
            if other != name and key == value:
                raise ValueError(f"key '{value}' is already used by {group}.{other}")
    data = settings_load(path)
    parts = _settings_parts(setting)
    node = data
    for part in parts[:-1]:
        child = node.get(part)
        if not isinstance(child, dict):
            child = node[part] = {}
        node = child
    node[parts[-1]] = value
    return {"ok": True, "path": str(path), "changed": settings_save(path, data)}


def settings_reset(message: dict) -> dict:
    setting = message.get("path")
    if not isinstance(setting, str) or setting not in SETTINGS_SPEC:
        raise ValueError(f"unknown setting: {str(setting)[:80]}")
    path = settings_path()
    data = settings_load(path)
    _settings_prune(data, _settings_parts(setting))
    return {"ok": True, "path": str(path), "changed": settings_save(path, data)}


# ---------------------------------------------------------------------------
# native messaging host
# ---------------------------------------------------------------------------

def native_handle(message: dict) -> dict:
    cmd = message.get("cmd")
    try:
        if cmd == "getState":
            return state_payload(include_themes=False)
        if cmd == "getThemes":
            return {"ok": True, "themes": list_themes()}
        if cmd == "previewTheme":
            name = message.get("theme")
            if message.get("clear") or not name:
                clear_preview()
                return {"ok": True, "preview": None}
            theme = load_theme(str(name))
            if theme is None:
                return {"ok": False, "error": f"unknown theme: {name}"}
            write_preview(theme)
            return {"ok": True, "preview": theme.get("name", str(name))}
        if cmd == "setTheme":
            state = set_theme(load_state(), str(message.get("theme", "")))
            return state_payload(state, include_themes=False)
        if cmd == "setKnob":
            state = coerce_knob(load_state(), str(message.get("knob", "")), message.get("value"))
            return state_payload(state, include_themes=False)
        if cmd == "toggle":
            state = toggle_knob(load_state(), str(message.get("knob", "")))
            return state_payload(state, include_themes=False)
        if cmd == "preset":
            state = apply_preset(load_state(), str(message.get("preset", "")))
            return state_payload(state, include_themes=False)
        if cmd == "reset":
            state = reset_state()
            return state_payload(state, include_themes=False)
        if cmd == "chromeAction":
            return post_chrome_action(message.get("action", ""), message.get("payload"))
        if cmd == "watch":
            return {"ok": True}
        if cmd == "chromeCss":
            return chrome_css_payload()
        if cmd == "sysinfo":
            return {"ok": True, "sysinfo": sysinfo()}
        if cmd == "fastfetch":
            return fastfetch_html()
        if cmd == "nitch":
            return nitch_html()
        if cmd == "openAxSettings":
            return open_ax_settings()
        if cmd == "github":
            return github_info(message)
        if cmd == "termOpen":
            return term_open(message)
        if cmd == "termWrite":
            return term_write(message)
        if cmd == "termResize":
            return term_resize(message)
        if cmd == "termClose":
            return term_close(message)
        if cmd == "openTerminal":
            return open_external_terminal(message)
        if cmd in ("tile", "untile", "focusApp", "tileStatus"):
            return tile_native(message)
        if cmd == "extAdd":
            return ext_add(message)
        if cmd == "extRemove":
            return ext_remove(message)
        if cmd == "extList":
            return ext_list(message)
        if cmd == "settingsGet":
            return settings_get(message)
        if cmd == "settingsSet":
            return settings_set(message)
        if cmd == "settingsReset":
            return settings_reset(message)
        return {"ok": False, "error": f"unknown command: {cmd}"}
    except ValueError as exc:
        return {"ok": False, "error": str(exc)}
    except Exception as exc:  # noqa: BLE001 - keep the host alive on surprises
        return {"ok": False, "error": f"{type(exc).__name__}: {exc}"}


def native_read() -> dict | None:
    header = sys.stdin.buffer.read(4)
    if len(header) < 4:
        return None
    (length,) = struct.unpack("<I", header)
    if length == 0 or length > 32 * 1024 * 1024:
        return None
    payload = sys.stdin.buffer.read(length)
    if len(payload) < length:
        return None
    return json.loads(payload.decode("utf-8"))


def native_write(message: dict) -> None:
    payload = json.dumps(message, ensure_ascii=False).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(payload)))
    sys.stdout.buffer.write(payload)
    sys.stdout.buffer.flush()


def _native_handle_message(request: dict):
    try:
        response = native_handle(request)
    except Exception as exc:  # noqa: BLE001
        response = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    if isinstance(response, dict) and "_id" in request:
        response["_id"] = request["_id"]
    return response


WATCH_STATE = False


def _state_signature() -> tuple:
    sig = []
    for path in (state_file(), override_file(), preview_file()):
        try:
            st = path.stat()
            sig.append((st.st_mtime_ns, st.st_size))
        except OSError:
            sig.append(None)
    return tuple(sig)


def native_loop() -> int:
    global WATCH_STATE
    last_sig = None
    # Chrome/Firefox can also pass one initial argument identifying the caller;
    # it is not needed here. The loop multiplexes framed native messages on
    # stdin with live PTY output for the embedded browser terminal.
    stdin_fd = sys.stdin.fileno()
    inbuf = bytearray()
    try:
        while True:
            watch = [stdin_fd] + [s["fd"] for s in TERM_SESSIONS.values()]
            timeout = 0.25 if TERM_SESSIONS else None
            if WATCH_STATE:
                timeout = 0.5
            try:
                readable, _, _ = select.select(watch, [], [], timeout)
            except InterruptedError:
                continue
            except OSError:
                break
            if WATCH_STATE:
                # Push theme/knob changes made by the CLI to the background's
                # long-lived port (only ports that sent {cmd:"watch"} get this).
                sig = _state_signature()
                if last_sig is not None and sig != last_sig:
                    try:
                        native_write({"type": "stateChanged"})
                    except (BrokenPipeError, OSError):
                        return 0
                last_sig = sig
            for fd in readable:
                if fd == stdin_fd:
                    try:
                        chunk = os.read(stdin_fd, 65536)
                    except OSError:
                        chunk = b""
                    if not chunk:
                        return 0
                    inbuf.extend(chunk)
                    while len(inbuf) >= 4:
                        (length,) = struct.unpack("<I", inbuf[:4])
                        if length == 0 or length > 32 * 1024 * 1024:
                            return 0
                        if len(inbuf) < 4 + length:
                            break
                        raw = bytes(inbuf[4 : 4 + length])
                        del inbuf[: 4 + length]
                        try:
                            message = json.loads(raw.decode("utf-8"))
                        except (ValueError, UnicodeDecodeError):
                            message = {}
                        request = message if isinstance(message, dict) else {}
                        response = _native_handle_message(request)
                        if request.get("cmd") == "watch":
                            WATCH_STATE = True
                            last_sig = _state_signature()
                        elif WATCH_STATE:
                            last_sig = _state_signature()
                        if response is not None:
                            try:
                                native_write(response)
                            except (BrokenPipeError, OSError):
                                return 0
                else:
                    tid = TERM_FD_TO_ID.get(fd)
                    if tid is None:
                        continue
                    try:
                        data = os.read(fd, 65536)
                    except OSError:
                        data = b""
                    if not data:
                        _finish_term(tid)
                    else:
                        try:
                            native_write(
                                {
                                    "event": "termData",
                                    "id": tid,
                                    "data": base64.b64encode(data).decode("ascii"),
                                }
                            )
                        except (BrokenPipeError, OSError):
                            return 0
    except (BrokenPipeError, KeyboardInterrupt):
        return 0
    finally:
        _close_all_terms()
    return 0


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

USAGE = """nixfox-ctl — NIXFOX runtime control

  nixfox-ctl get [--json]          show current theme, knobs and state paths
  nixfox-ctl theme <name|--reset>  switch palette (or forget the override)
  nixfox-ctl list-themes           list available palettes
  nixfox-ctl preset <dim|standard|overdrive>
  nixfox-ctl set <knob> <value>    set a knob (ints 0-100, toggles on/off)
  nixfox-ctl toggle <knob>         flip a boolean knob
  nixfox-ctl reset                 remove runtime override
  nixfox-ctl sysinfo [--json]      fastfetch-style host information
  nixfox-ctl github [user]         contribution calendar + top repos (via gh, cached 30 min)
  nixfox-ctl focus-browser         focus the NIXFOX window (for nvim in the tiled Ghostty)
  nixfox-ctl tile [side] [ratio]   tile NIXFOX + Ghostty (side right|bottom)
  nixfox-ctl untile                restore the window frames
  nixfox-ctl tile-status           JSON status of the tiler
  nixfox-ctl native                native-messaging host (internal)

Knobs: scanlines bloom vignette transparency_level (0-100)
       text_tint (0.0-1.0, amber tint of page text)
       ui_font_size (11-20 px, browser UI text only)
       bezel power_on curvature transparency (on/off)
"""


def print_state_human(payload: dict) -> None:
    state = payload["state"]
    theme = payload["theme"]
    knobs = state["knobs"]
    print(f"theme: {state['theme']} ({theme.get('label', state['theme'])})")
    print(
        "knobs: "
        + " ".join(
            f"{k}={('on' if v else 'off') if isinstance(v, bool) else v}"
            for k, v in knobs.items()
        )
    )
    print(f"state:    {payload['paths']['state']}")
    print(f"override: {payload['paths']['override']}")


def main(argv: list[str]) -> int:
    args = list(argv[1:])
    if not args or args[0] in ("-h", "--help", "help"):
        print(USAGE, end="")
        return 0
    cmd = args[0]
    rest = args[1:]
    try:
        if cmd == "native":
            return native_loop()
        if cmd == "get":
            payload = state_payload()
            if "--json" in rest:
                print(json.dumps(payload, indent=2))
            else:
                print_state_human(payload)
            return 0
        if cmd == "list-themes":
            for theme in list_themes():
                print(f"{theme['name']}\t{theme.get('label', theme['name'])}")
            return 0
        if cmd == "theme":
            if not rest:
                print("usage: nixfox-ctl theme <name|--reset>", file=sys.stderr)
                return 2
            state = set_theme(load_state(), rest[0])
            payload = state_payload(state)
            if rest[0] in ("--reset", "reset"):
                print(f"NIXFOX theme override cleared (default: {payload['state']['theme']})")
            else:
                print(f"NIXFOX theme set to: {state['theme']} — restart Firefox to apply chrome/page CSS")
            return 0
        if cmd == "preset":
            if not rest:
                print("usage: nixfox-ctl preset <dim|standard|overdrive>", file=sys.stderr)
                return 2
            state = apply_preset(load_state(), rest[0])
            print(f"NIXFOX preset set to: {rest[0]}")
            return 0
        if cmd == "set":
            if len(rest) < 2:
                print("usage: nixfox-ctl set <knob> <value>", file=sys.stderr)
                return 2
            state = coerce_knob(load_state(), rest[0], rest[1])
            knob = rest[0].replace("-", "_")
            value = state["knobs"][knob]
            if isinstance(value, bool):
                value = "on" if value else "off"
            print(f"NIXFOX {knob} = {value}")
            return 0
        if cmd == "toggle":
            if not rest:
                print("usage: nixfox-ctl toggle <knob>", file=sys.stderr)
                return 2
            state = toggle_knob(load_state(), rest[0])
            knob = rest[0].replace("-", "_")
            print(f"NIXFOX {knob} = {'on' if state['knobs'][knob] else 'off'}")
            return 0
        if cmd == "reset":
            reset_state()
            print("NIXFOX runtime override cleared (build-time defaults apply)")
            return 0
        if cmd == "action":
            if not rest:
                print(
                    "usage: nixfox-ctl action <name> (deprecated: handled by the extension now) [json-payload]",
                    file=sys.stderr,
                )
                return 2
            payload = None
            if len(rest) > 1:
                parsed = json.loads(rest[1])
                if isinstance(parsed, dict):
                    payload = parsed
            res = post_chrome_action(rest[0], payload)
            if not res.get("ok"):
                print(f"nixfox-ctl: {res.get('error')}", file=sys.stderr)
                return 1
            print(f"NIXFOX chrome action: {res['action']}")
            return 0
        if cmd in ("focus-browser", "tile", "untile", "tile-status"):
            if cmd == "focus-browser":
                res = tile_run(["focus", "--app", "browser"], with_pid=False)
            elif cmd == "tile":
                side = rest[0] if rest else "right"
                ratio = rest[1] if len(rest) > 1 else "0.4"
                res = tile_native({"cmd": "tile", "side": side, "ratio": ratio}, with_pid=False)
            elif cmd == "untile":
                res = tile_run(["untile"], with_pid=False)
            else:
                res = tile_run(["status"], with_pid=False)
            print(json.dumps(res))
            return 0 if res.get("ok") else 1
        if cmd == "github":
            print(json.dumps(github_info({"user": rest[0] if rest else None}), indent=2))
            return 0
        if cmd == "sysinfo":
            info = sysinfo()
            if "--json" in rest:
                print(json.dumps(info, indent=2))
            else:
                for key, value in info.items():
                    if value is not None:
                        print(f"{key}: {value}")
            return 0
        print(f"nixfox-ctl: unknown command '{cmd}'\n\n{USAGE}", file=sys.stderr)
        return 2
    except ValueError as exc:
        print(f"nixfox-ctl: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
