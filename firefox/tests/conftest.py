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
