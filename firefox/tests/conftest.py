"""Fixtures for the NIXFOX headless smoke tests.

Env (set by scripts/nixfox-dev.sh test):
  NIXFOX_FIREFOX_BIN  built Firefox ESR binary
  NIXFOX_PROFILE      assembled, writable copy of the nixfox profile
"""
import atexit
import functools
import hashlib
import http.server
import io
import json
import os
import pwd
import shutil
import subprocess
import tempfile
import threading
import zipfile
from pathlib import Path

import pytest
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

HERE = Path(__file__).parent

# ---------------------------------------------------------------------------
# Safety net: the suite must NEVER touch the user's real NIXFOX settings.
# Isolation env is set at import time (before anything imports nixfox_ctl) so
# in-process calls and subprocesses default to throwaway dirs; a snapshot/
# restore guard backs that up and names any test that leaks anyway.
# ---------------------------------------------------------------------------
_REAL_HOME = Path(pwd.getpwuid(os.getuid()).pw_dir)
_GUARDED = [
    _REAL_HOME / ".local/state/firefox/settings.json",
    _REAL_HOME / ".local/state/firefox/override.css",
    _REAL_HOME / "dotfiles/firefox/settings.json",
    _REAL_HOME / "dotfiles/firefox/extensions.json",
]


def _snap(path):
    try:
        st = path.stat()
        return (path.read_bytes(), st.st_mode & 0o7777, st.st_mtime_ns)
    except FileNotFoundError:
        return None


_SNAPSHOT = {p: _snap(p) for p in _GUARDED}


def _changed_since_snapshot():
    """Detect-only: report real files that changed and re-snapshot them. Never
    restore — the user may change settings in their own Nixfox while tests run,
    and a restore would silently undo that."""
    changed = []
    for p in _GUARDED:
        now = _snap(p)
        if now != _SNAPSHOT[p]:
            changed.append(p)
            _SNAPSHOT[p] = now
    return changed

_ISO = Path(tempfile.mkdtemp(prefix="nixfox-iso."))
atexit.register(shutil.rmtree, _ISO, True)
(_ISO / "state").mkdir()
(_ISO / "dotfiles/firefox").mkdir(parents=True)
(_ISO / "dotfiles/flake.nix").write_text("{}\n")
for _f in ("settings.json", "extensions.json"):
    _src = Path(__file__).resolve().parent.parent / _f
    if _src.exists():
        shutil.copy(_src, _ISO / "dotfiles/firefox" / _f)
shutil.copytree(Path(__file__).resolve().parent.parent / "themes", _ISO / "config/themes")
shutil.copy(Path(__file__).resolve().parent.parent / "base16-themes.json", _ISO / "config/base16-themes.json")
os.environ["NIXFOX_STATE_DIR"] = str(_ISO / "state")
os.environ["NIXFOX_DOTFILES"] = str(_ISO / "dotfiles")
os.environ["NIXFOX_CONFIG_DIR"] = str(_ISO / "config")


@pytest.fixture(autouse=True)
def _real_settings_test_guard():
    yield
    changed = _changed_since_snapshot()
    if changed:
        pytest.fail("test touched real NIXFOX settings: " + ", ".join(map(str, changed)), pytrace=False)


SOLID = (0, 200, 0)  # known colour of img/video/canvas on media.html


@pytest.fixture(scope="session")
def site(tmp_path_factory):
    root = tmp_path_factory.mktemp("site")
    for f in (HERE / "fixtures").iterdir():
        shutil.copy(f, root / f.name)
    from PIL import Image

    Image.new("RGB", (64, 64), SOLID).save(root / "solid.png")
    if shutil.which("ffmpeg"):
        subprocess.run(
            ["ffmpeg", "-y", "-loglevel", "error", "-f", "lavfi", "-i",
             "color=c=0x00c800:s=128x128:d=2:r=10", "-c:v", "libvpx", "-b:v", "1M",
             "-pix_fmt", "yuv420p", str(root / "solid.webm")],
            check=False,
        )
    srv = serve(root)
    _SITE_ROOT.append(root)
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


_SITE_ROOT = []


def serve(root):
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    handler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


@pytest.fixture(scope="session")
def site_x(site):
    """Same server under `localhost`: a different site from 127.0.0.1 (so an
    out-of-process, cross-origin frame under Fission)."""
    return site.replace("127.0.0.1", "localhost")


@pytest.fixture(scope="session")
def ext_dotfiles(tmp_path_factory):
    """Temp stand-in for ~/dotfiles (NIXFOX_DOTFILES): the extension manager
    records installs in <dir>/firefox/extensions.json."""
    root = tmp_path_factory.mktemp("dotfiles")
    (root / "flake.nix").write_text("{}\n")
    (root / "firefox").mkdir()
    (root / "firefox" / "extensions.json").write_text("[]\n")
    return root


def build_test_xpi():
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("manifest.json", json.dumps({
            "manifest_version": 2, "name": "NF Test Addon", "version": "1.0",
            "browser_specific_settings": {"gecko": {
                "id": "nf-test@example.com",
                "data_collection_permissions": {"required": ["none"]}}},
        }))
    return buf.getvalue()


TEST_ADDON_ID = "nf-test@example.com"


@pytest.fixture(scope="session")
def amo_mock():
    """Network-free addons.mozilla.org API v5 stand-in on 127.0.0.1."""
    from urllib.parse import parse_qs, urlparse

    xpi = build_test_xpi()
    sha = hashlib.sha256(xpi).hexdigest()
    state = {"base": "", "hits": []}

    def addon(slug="nf-test", url=None, guid=TEST_ADDON_ID, name="NF Test Addon", hash_=None):
        return {
            "id": 4242, "guid": guid, "slug": slug, "name": {"en-US": name},
            "summary": {"en-US": "A tiny test extension"},
            "authors": [{"name": "Test Author"}],
            "average_daily_users": 12345,
            "ratings": {"average": 4.5, "count": 99},
            "icon_url": "", "url": f"https://addons.mozilla.org/en-US/firefox/addon/{slug}/",
            "homepage": {"url": {"en-US": "https://example.com/"}},
            "current_version": {"version": "1.0", "file": {
                "url": url or state["base"] + "xpi/nf-test.xpi", "hash": sha and (hash_ if hash_ is not None else "sha256:" + sha),
                "permissions": ["storage", "tabs"], "host_permissions": ["*://example.com/*"]}},
        }

    class H(http.server.BaseHTTPRequestHandler):
        def log_message(self, *a, **k):
            pass

        def reply(self, body, ctype="application/json"):
            if not isinstance(body, bytes):
                body = json.dumps(body).encode()
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            u = urlparse(self.path)
            q = parse_qs(u.query)
            state["hits"].append(self.path)
            if u.path == "/xpi/nf-test.xpi":
                return self.reply(xpi, "application/x-xpinstall")
            if u.path == "/api/v5/addons/search/":
                term = (q.get("q") or [""])[0].lower()
                res = []
                if "test" in term:
                    res.append(addon())
                if "bad" in term:
                    res.append(addon("badhash", hash_="sha256:" + "0" * 64, name="Bad Hash Addon"))
                if "evil" in term:
                    res.append(addon("evil", "https://evil.example.com/x.xpi", "evil@example.com", "Evil Addon"))
                return self.reply({"count": len(res), "results": res})
            if u.path.startswith("/api/v5/addons/addon/"):
                slug = u.path[len("/api/v5/addons/addon/"):].strip("/")
                if slug in ("nf-test", TEST_ADDON_ID):
                    return self.reply(addon())
                if slug == "badhash":
                    return self.reply(addon("badhash", hash_="sha256:" + "0" * 64, name="Bad Hash Addon"))
                if slug == "nohash":
                    return self.reply(addon("nohash", hash_="", name="No Hash Addon"))
                if slug == "evil":
                    return self.reply(addon("evil", "https://evil.example.com/x.xpi", "evil@example.com", "Evil Addon"))
            if u.path == "/api/v5/ratings/rating/":
                return self.reply({"count": 7, "results": [
                    {"score": 5 - i % 5, "title": f"title{i}", "body": f"review body {i}",
                     "user": {"name": f"user{i}"}, "created": "2026-01-01T00:00:00Z"} for i in range(7)]})
            self.send_response(404)
            self.end_headers()

    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    state["base"] = f"http://127.0.0.1:{srv.server_address[1]}/"
    state["sha256_hex"] = sha
    yield state
    srv.shutdown()


FAKE_TILE = {}  # dir of the fake nixfox-tile's log/state (set by the driver fixture)


@pytest.fixture(scope="session")
def driver(tmp_path_factory, ext_dotfiles):
    binary = os.environ.get("NIXFOX_FIREFOX_BIN")
    profile = os.environ.get("NIXFOX_PROFILE")
    if not binary or not profile:
        pytest.exit("run via `make nixfox-test` (NIXFOX_FIREFOX_BIN / NIXFOX_PROFILE unset)", 2)
    # userChrome/userContent @import the INSTALLED ~/.config/nixfox/*.css and the
    # live ~/.local/state/firefox/override.css. Point the test profile at the
    # working-tree chrome.css and at fixture-written default theme/knob copies.
    import re
    import json
    import sys

    sys.path.insert(0, str(HERE.parent.parent / "scripts"))
    import nixfox_ctl as ctl

    pdir = Path(profile)
    theme_name = ctl.load_defaults()["theme"]
    theme = ctl.load_theme(theme_name)
    assert theme is not None, theme_name
    (pdir / "nf-default-theme.css").write_text(
        ":root {\n" + ctl.palette_css(theme) + "\n}\n")
    (pdir / "nf-override.css").write_text(
        ":root {\n" + ctl.knobs_css(ctl.builtin_defaults()["knobs"]) + "\n}\n")

    def rewrite(path, subs):
        text = path.read_text()
        for pat, repl in subs:
            text, n = re.subn(pat, lambda _m, r=repl: r, text)
            assert n == 1, f"{path.name}: expected exactly 1 match for {pat}, got {n}"
        path.write_text(text)

    def imp(name):
        return r'@import url\("file://[^"]*/' + re.escape(name) + r'"\);'

    def tgt(p):
        return f'@import url("file://{p}");'

    rewrite(pdir / "chrome" / "userChrome.css", [
        (imp("chrome.css"), tgt(HERE.parent / "chrome.css")),
        (imp("default-theme.css"), tgt(pdir / "nf-default-theme.css")),
        (imp("override.css"), tgt(pdir / "nf-override.css")),
    ])
    rewrite(pdir / "chrome" / "userContent.css", [
        (imp("default-theme.css"), tgt(pdir / "nf-default-theme.css")),
        (imp("override.css"), tgt(pdir / "nf-override.css")),
    ])
    opts = Options()
    opts.binary_location = binary
    opts.add_argument("-headless")
    opts.add_argument("-profile")
    opts.add_argument(profile)
    opts.add_argument("-no-remote")
    opts.set_preference("extensions.autoDisableScopes", 0)
    opts.set_preference("xpinstall.signatures.required", False)
    opts.set_preference("media.autoplay.default", 0)
    opts.set_preference("nixfox.test.allowLoopbackInstall", True)  # test_ext.py fixture XPI
    opts.set_preference("nixfox.test.autoConfirm", True)  # chrome confirm for add-on ops
    # Chrome-context scripts (privileged checks) need system access.
    # NIXFOX_STATE_DIR keeps the extension's native host off the real state.
    state = tmp_path_factory.mktemp("nixfox-state")
    # Config dir for the native host (themes, base16 list): the throwaway HOME has
    # none, which would make every theme/knob mutation fail ("unknown theme").
    cfgdir = tmp_path_factory.mktemp("nixfox-config")
    shutil.copytree(HERE.parent / "themes", cfgdir / "themes")
    shutil.copy(HERE.parent / "base16-themes.json", cfgdir / "base16-themes.json")
    # Register the WORKING-TREE native host (not the installed, possibly older
    # one) under a throwaway HOME so extAdd/extList etc. exist in tests.
    import sys as _sys
    home = tmp_path_factory.mktemp("home")
    nm = (home / "Library/Application Support/Mozilla/NativeMessagingHosts"
          if _sys.platform == "darwin" else home / ".mozilla/native-messaging-hosts")
    nm.mkdir(parents=True)
    wrapper = home / "nixfox-native-host"
    wrapper.write_text(f"#!/bin/sh\nexec {_sys.executable} -B {HERE.parent.parent / 'scripts' / 'nixfox_ctl.py'} native\n")
    wrapper.chmod(0o755)
    (nm / "nixfox.json").write_text(json.dumps({
        "name": "nixfox", "description": "NIXFOX test host", "path": str(wrapper),
        "type": "stdio", "allowed_extensions": ["nixfox@ryuzaki.dev"]}))
    # The native host's tile commands run a recording stand-in, never the real
    # nixfox-tile (tests must not move real windows).
    fake_dir = tmp_path_factory.mktemp("faketile")
    fake = home / "fake-tile"
    fake.write_text(f"#!/bin/sh\nexec {_sys.executable} -B {HERE / 'fake_tile.py'} \"$@\"\n")
    fake.chmod(0o755)
    FAKE_TILE["dir"] = fake_dir
    svc = Service(env={**os.environ, "HOME": str(home), "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1",
                       "NIXFOX_TILE_BIN": str(fake), "NIXFOX_FAKE_TILE_DIR": str(fake_dir),
                       "NIXFOX_STATE_DIR": str(state), "NIXFOX_CONFIG_DIR": str(cfgdir),
                       "NIXFOX_DOTFILES": str(ext_dotfiles), "NIXFOX_EXT_TEST": "1"})
    d = webdriver.Firefox(options=opts, service=svc)
    d.set_window_size(1000, 700)
    yield d
    d.quit()


def vim_root(d):
    """The vim UI (status bar, ':' bar, which-key, toast, hints) lives in a
    CLOSED shadow root on #nixfox-vim-root; WebDriver can still reach it."""
    host = d.find_elements("id", "nixfox-vim-root")
    return host[0].shadow_root if host else None


def vim_js(d, js, *args):
    """execute_script with the vim shadow root as arguments[0] (extra args
    follow as arguments[1:]). getElementById/querySelector work on it."""
    return d.execute_script(js, vim_root(d), *args)


def hint_tags(d):
    """Hint labels live in a CLOSED shadow root nested in the vim shadow root.
    Returns [[text, cx, cy, left, top, right, bottom], ...] (top-frame coords)."""
    try:
        outer = vim_root(d)
        if outer is None:
            return []
        sr = outer.find_element("css selector", "#nf-vim-hints").shadow_root
    except Exception:
        return []
    return d.execute_script(
        "return Array.from(arguments[0].querySelectorAll('.nf-vim-hint')).map(h=>{"
        "var b=h.getBoundingClientRect();"
        "return [h.textContent,b.left+b.width/2,b.top+b.height/2,b.left,b.top,b.right,b.bottom]})", sr)


def ov_root(d):
    """The overlay lives in a CLOSED shadow root on #nixfox-overlay-root;
    WebDriver can still reach it (like hint_tags)."""
    host = d.find_elements("id", "nixfox-overlay-root")
    return host[0].shadow_root if host else None


def ov_js(d, js, *args):
    """execute_script with the overlay shadow root as arguments[0]
    (extra args follow as arguments[1:])."""
    return d.execute_script(js, ov_root(d), *args)


def ov_find(d, css):
    return ov_root(d).find_element("css selector", css)


@pytest.fixture
def page(driver, site):
    def go(name):
        driver.get(f"{site}/{name}")
        return driver
    return go


@pytest.fixture(scope="session")
def nixfox_loaded(driver, site):
    """Assert the NIXFOX extension content script is live (vim root present)."""
    driver.get(f"{site}/inputs.html")
    from selenium.webdriver.support.ui import WebDriverWait

    try:
        WebDriverWait(driver, 15).until(
            lambda d: d.execute_script("return !!document.getElementById('nixfox-vim-root')")
        )
    except Exception:
        pytest.fail("NIXFOX extension not loaded: #nixfox-vim-root missing")
    return True
