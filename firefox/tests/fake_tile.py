#!/usr/bin/env python3
"""Stand-in for nixfox-tile (NIXFOX_TILE_BIN) used by the tests: records argv
in $NIXFOX_FAKE_TILE_DIR/log.jsonl and keeps tiled state in state.json. It
never touches a window."""
import json
import os
import sys
from pathlib import Path

d = Path(os.environ.get("NIXFOX_FAKE_TILE_DIR", "/tmp"))
d.mkdir(parents=True, exist_ok=True)
argv = sys.argv[1:]
with open(d / "log.jsonl", "a") as f:
    f.write(json.dumps(argv) + "\n")
state_file = d / "state.json"
state = json.loads(state_file.read_text()) if state_file.exists() else {"tiled": False}


def opt(name):
    return argv[argv.index("--" + name) + 1] if "--" + name in argv else None


cmd = argv[0] if argv else ""
if cmd == "tile":
    state = {"tiled": True, "side": opt("side"), "ratio": opt("ratio")}
    state_file.write_text(json.dumps(state))
    out = {"ok": True, "tiled": True, "side": opt("side")}
elif cmd == "untile":
    state = {"tiled": False}
    state_file.write_text(json.dumps(state))
    out = {"ok": True, "tiled": False}
elif cmd == "focus":
    out = {"ok": True, "focused": opt("app")}
elif cmd == "status":
    out = {"ok": True, "trusted": True, "tiled": state["tiled"],
           "sides": [state["side"]] if state["tiled"] else [], "frames": {}}
elif cmd == "denied":
    print(json.dumps({"ok": False, "error": "accessibility", "hint": "grant it"}))
    sys.exit(2)
else:
    out = {"ok": False, "error": "unknown"}
print(json.dumps(out))
sys.exit(0 if out.get("ok") else 1)
