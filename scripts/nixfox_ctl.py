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

import copy
import json
import os
import platform
import re
import socket
import struct
import subprocess
import sys
import tempfile
import time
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
    "dim": {"scanlines": 20, "bloom": 20, "vignette": 30, "overlay_strength": 16},
    "standard": {"scanlines": 45, "bloom": 45, "vignette": 58, "overlay_strength": 35},
    "overdrive": {"scanlines": 78, "bloom": 88, "vignette": 88, "overlay_strength": 68},
}

# knob name -> ("int"|"bool", min, max)
KNOBS = {
    "scanlines": ("int", 0, 100),
    "bloom": ("int", 0, 100),
    "vignette": ("int", 0, 100),
    "overlay_strength": ("int", 0, 100),
    "bezel": ("bool", 0, 1),
    "power_on": ("bool", 0, 1),
    "overlay": ("bool", 0, 1),
    "flicker": ("bool", 0, 1),
    "curvature": ("bool", 0, 1),
    "transparency": ("bool", 0, 1),
    "transparency_level": ("int", 0, 100),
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


def action_file() -> Path:
    return state_dir() / "chrome-action"


def themes_dir() -> Path:
    return config_dir() / "themes"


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
            "overlay": True,
            "overlay_strength": 35,
            "flicker": False,
            "curvature": False,
            "transparency": True,
            "transparency_level": 30,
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


def list_themes() -> list[dict]:
    themes = []
    directory = themes_dir()
    try:
        names = sorted(p.stem for p in directory.glob("*.json"))
    except OSError:
        names = []
    # keep a stable, pleasant ordering: default first, then alphabetical
    defaults = load_defaults()
    default = defaults.get("theme", DEFAULT_THEME)
    if default in names:
        names.remove(default)
        names.insert(0, default)
    for name in names:
        try:
            data = json.loads((directory / f"{name}.json").read_text())
        except (OSError, ValueError):
            continue
        if not isinstance(data, dict):
            continue
        data.setdefault("name", name)
        data.setdefault("label", name.replace("-", " ").title())
        themes.append(data)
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


def knobs_css(knobs: dict) -> str:
    scan = int(knobs.get("scanlines", 45)) / 100
    bloom = int(knobs.get("bloom", 45)) / 100
    vig = int(knobs.get("vignette", 58)) / 100
    overlay = 1 if knobs.get("overlay", True) else 0
    overlay_strength = int(knobs.get("overlay_strength", 35)) / 100
    flicker = 1 if knobs.get("flicker", False) else 0
    curvature = 1 if knobs.get("curvature", False) else 0
    bezel = 1 if knobs.get("bezel", True) else 0
    glass, glass_strong, glass_weak = glass_percentages(knobs)
    transparency = 1 if knobs.get("transparency", True) else 0
    return "\n".join(
        [
            f"  --nf-scanlines: {scan:.2f};",
            f"  --nf-bloom: {bloom:.2f};",
            f"  --nf-vignette: {vig:.2f};",
            f"  --nf-overlay-on: {overlay};",
            f"  --nf-overlay-strength: {overlay_strength:.2f};",
            f"  --nf-flicker-on: {flicker};",
            f"  --nf-curvature-on: {curvature};",
            f"  --nf-bezel-w: {10 if bezel else 0}px;",
            f"  --nf-bezel-r: {16 if bezel else 0}px;",
            f"  --nf-transparency-on: {transparency};",
            f"  --nf-glass-pct: {glass};",
            f"  --nf-glass-pct-strong: {glass_strong};",
            f"  --nf-glass-pct-weak: {glass_weak};",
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


def save_state(state: dict, write_css: bool = True) -> dict:
    state = normalise_state(state)
    if load_theme(state.get("theme", "")) is None:
        raise ValueError(f"unknown theme: {state.get('theme')}")
    atomic_write(state_file(), json.dumps(state, indent=2) + "\n")
    if write_css:
        write_override(state)
    return state


def reset_state() -> dict:
    for path in (state_file(), override_file()):
        try:
            path.unlink()
        except FileNotFoundError:
            pass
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


def post_chrome_action(action: str) -> dict:
    """Queue a privileged chrome action (sidebar toggle, focus move).

    live-chrome-autoconfig.js polls this file in every browser window and runs
    the action in the focused window. Doing sidebar/focus work from the
    AutoConfig bridge sidesteps the user-gesture restriction on
    browser.sidebarAction.toggle() from extension background contexts.
    """
    action = str(action or "").strip()
    if not action:
        return {"ok": False, "error": "missing action"}
    token = f"{time.time_ns()}|{action}\n"
    atomic_write(action_file(), token)
    return {"ok": True, "action": action, "token": token.strip()}


def state_payload(state: dict | None = None) -> dict:
    state = state or load_state()
    theme = load_theme(state["theme"]) or load_theme(DEFAULT_THEME) or {}
    return {
        "ok": True,
        "state": state,
        "theme": theme,
        "themes": list_themes(),
        "defaults": load_defaults(),
        "paths": {
            "state": str(state_file()),
            "override": str(override_file()),
            "themes": str(themes_dir()),
        },
    }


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
    return info


# ---------------------------------------------------------------------------
# native messaging host
# ---------------------------------------------------------------------------

def native_handle(message: dict) -> dict:
    cmd = message.get("cmd")
    try:
        if cmd == "getState":
            return state_payload()
        if cmd == "setTheme":
            state = set_theme(load_state(), str(message.get("theme", "")))
            return state_payload(state)
        if cmd == "setKnob":
            state = coerce_knob(load_state(), str(message.get("knob", "")), message.get("value"))
            return state_payload(state)
        if cmd == "toggle":
            state = toggle_knob(load_state(), str(message.get("knob", "")))
            return state_payload(state)
        if cmd == "preset":
            state = apply_preset(load_state(), str(message.get("preset", "")))
            return state_payload(state)
        if cmd == "reset":
            state = reset_state()
            return state_payload(state)
        if cmd == "chromeAction":
            return post_chrome_action(message.get("action", ""))
        if cmd == "sysinfo":
            return {"ok": True, "sysinfo": sysinfo()}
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


def native_loop() -> int:
    # Chrome/Firefox can also pass one initial argument identifying the caller;
    # it is not needed here.
    while True:
        try:
            message = native_read()
        except (ValueError, UnicodeDecodeError):
            break
        if message is None:
            break
        request = message if isinstance(message, dict) else {}
        response = native_handle(request)
        if "_id" in request:
            response["_id"] = request["_id"]
        try:
            native_write(response)
        except BrokenPipeError:
            break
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
  nixfox-ctl native                native-messaging host (internal)

Knobs: scanlines bloom vignette overlay_strength transparency_level (0-100)
       bezel power_on overlay flicker curvature transparency (on/off)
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
                print("usage: nixfox-ctl action <toggle-sidebar|focus-sidebar|focus-content>", file=sys.stderr)
                return 2
            res = post_chrome_action(rest[0])
            if not res.get("ok"):
                print(f"nixfox-ctl: {res.get('error')}", file=sys.stderr)
                return 1
            print(f"NIXFOX chrome action: {res['action']}")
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
