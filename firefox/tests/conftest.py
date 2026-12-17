"""Fixtures for the NIXFOX headless smoke tests.

Env (set by scripts/nixfox-dev.sh test):
  NIXFOX_FIREFOX_BIN  built Firefox ESR binary
  NIXFOX_PROFILE      assembled, writable copy of the nixfox profile
"""
import functools
import http.server
import os
import shutil
import subprocess
import threading
from pathlib import Path

import pytest
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.firefox.service import Service

HERE = Path(__file__).parent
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
    handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(root))
    handler.log_message = lambda *a, **k: None
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


@pytest.fixture(scope="session")
def driver():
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
    # Chrome-context scripts (privileged checks) need system access.
    svc = Service(env={**os.environ, "MOZ_REMOTE_ALLOW_SYSTEM_ACCESS": "1"})
    d = webdriver.Firefox(options=opts, service=svc)
    d.set_window_size(1000, 700)
    yield d
    d.quit()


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
