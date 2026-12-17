"""browser.nixfox experiment bridge checks (chrome-context, headless)."""
import os
import time
from pathlib import Path

import pytest
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By

from conftest import HERE, vim_js

AUTOCONFIG = HERE.parent / "live-chrome-autoconfig.js"


def chrome(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        return d.execute_script(script, *args)


def chrome_async(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        d.set_script_timeout(15)
        return d.execute_async_script(script, *args)


@pytest.fixture
def inputs(nixfox_loaded, page):
    d = page("inputs.html")
    from selenium.webdriver.support.ui import WebDriverWait
    WebDriverWait(d, 10).until(lambda x: x.execute_script(
        "return document.readyState==='complete' && !!document.getElementById('inp')"))
    WebDriverWait(d, 10).until(lambda x: vim_js(x, 
        "var m=arguments[0].getElementById('nf-vim-mode');return !!m && m.textContent==='NORMAL'"))
    time.sleep(0.5)
    return d


def test_experiment_loaded(nixfox_loaded, driver):
    assert chrome(driver, "return Services.prefs.getBoolPref('extensions.experiments.enabled', false)")
    res = chrome_async(driver, """
      const done = arguments[arguments.length - 1];
      const { AddonManager } = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      AddonManager.getAddonByID("nixfox@ryuzaki.dev").then(a => done(a ? a.isActive : null));
    """)
    assert res is True


def _wait(pred, timeout=8.0, step=0.1):
    end = time.time() + timeout
    while time.time() < end:
        v = pred()
        if v:
            return v
        time.sleep(step)
    return pred()


def test_space_e_toggles_sidebar_and_keeps_focus(inputs):
    d = inputs
    sidebar_open = "return !!(window.SidebarController && SidebarController.isOpen)"
    # Settle first: the sidebar may still be opening from install/session restore.
    # Wait until an install/restore-time sidebar has fully loaded, then close it.
    _wait(lambda: chrome(d, """
      const sc = window.SidebarController;
      if (!sc || !sc.isOpen) return false;
      const doc = sc.browser.contentDocument;
      const inner = doc && doc.getElementById("webext-panels-browser");
      return !!inner && inner.currentURI && /tree\\.html/.test(inner.currentURI.spec);
    """), timeout=6)
    chrome(d, "SidebarController.hide()")
    assert _wait(lambda: not chrome(d, sidebar_open)), "sidebar would not close"
    time.sleep(0.5)
    d.find_element(By.TAG_NAME, "body").click()
    ActionChains(d).send_keys(" ").pause(0.05).send_keys("e").perform()
    ok = _wait(lambda: chrome(d, sidebar_open))
    assert ok, "Space e did not open the sidebar"
    time.sleep(0.5)
    focus = chrome(d, """
      const el = Services.focus.focusedElement;
      return {isContent: el === gBrowser.selectedBrowser, id: el && el.id, name: el && el.localName};
    """)
    assert focus["isContent"], focus
    chrome(d, "SidebarController.hide()")


def _frame(msg):
    import json
    import struct
    raw = json.dumps(msg).encode()
    return struct.pack("<I", len(raw)) + raw


def _read_frame(fd, timeout):
    import json
    import select
    import struct
    buf = b""
    end = time.time() + timeout
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], max(0.0, end - time.time()))
        if not r:
            break
        chunk = os.read(fd, 65536)
        if not chunk:
            break
        buf += chunk
        if len(buf) >= 4:
            (n,) = struct.unpack("<I", buf[:4])
            if len(buf) >= 4 + n:
                return json.loads(buf[4:4 + n])
    return None


def test_native_host_pushes_cli_state_changes(tmp_path):
    """A host that was sent {cmd:'watch'} pushes {type:'stateChanged'} when the
    CLI rewrites state/override/preview files; unwatched hosts stay silent."""
    import subprocess
    import sys
    ctl = HERE.parent.parent / "scripts" / "nixfox_ctl.py"
    env = {**os.environ, "NIXFOX_STATE_DIR": str(tmp_path)}
    p = subprocess.Popen([sys.executable, "-B", str(ctl), "native"], env=env,
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        fd = p.stdout.fileno()
        p.stdin.write(_frame({"cmd": "watch", "_id": 1}))
        p.stdin.flush()
        assert _read_frame(fd, 3)["ok"] is True
        time.sleep(0.7)
        (tmp_path / "override.css").write_text(":root { --x: 1px; }\n")
        msg = _read_frame(fd, 2.5)
        assert msg and msg.get("type") == "stateChanged", msg
    finally:
        p.kill()
        p.wait()
    # An unwatched host never pushes.
    p = subprocess.Popen([sys.executable, "-B", str(ctl), "native"], env=env,
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        time.sleep(0.7)
        (tmp_path / "override.css").write_text(":root { --x: 2px; }\n")
        assert _read_frame(p.stdout.fileno(), 1.5) is None
    finally:
        p.kill()
        p.wait()


def test_chrome_css_slots_replace_and_preview_wins(nixfox_loaded, driver, site):
    uuid = chrome(driver, """
      return JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids"))["nixfox@ryuzaki.dev"];
    """)
    driver.get(f"moz-extension://{uuid}/start/start.html")
    var = "return getComputedStyle(document.documentElement).getPropertyValue('--nf-test-live').trim()"

    def setcss(slot, css):
        return driver.execute_async_script(
            "const done=arguments[arguments.length-1];"
            "browser.nixfox.setChromeCss(arguments[0], arguments[1]).then(done);", slot, css)
    try:
        assert setcss("theme", ":root{--nf-test-live:11px}")["ok"]
        assert _wait(lambda: chrome(driver, var) == "11px", timeout=2), chrome(driver, var)
        # A later theme push replaces (never gets outranked by) the earlier sheet.
        assert setcss("theme", ":root{--nf-test-live:22px}")["ok"]
        assert _wait(lambda: chrome(driver, var) == "22px", timeout=2), chrome(driver, var)
        # Preview sits above theme, including after a later theme change.
        assert setcss("preview", ":root{--nf-test-live:33px}")["ok"]
        assert _wait(lambda: chrome(driver, var) == "33px", timeout=2)
        assert setcss("theme", ":root{--nf-test-live:44px}")["ok"]
        time.sleep(0.3)
        assert chrome(driver, var) == "33px"
        assert setcss("preview", None)["ok"]
        assert _wait(lambda: chrome(driver, var) == "44px", timeout=2)
        # Web pages are not restyled by chrome sheets.
        driver.get(f"{site}/inputs.html")
        assert driver.execute_script(
            "return getComputedStyle(document.documentElement).getPropertyValue('--nf-test-live')").strip() == ""
    finally:
        driver.get(f"moz-extension://{uuid}/start/start.html")
        setcss("theme", None)
        setcss("preview", None)


def test_alt_hjkl_never_types_symbols(inputs):
    d = inputs
    el = d.find_element(By.ID, "inp")
    el.click()
    d.execute_script("arguments[0].value='';", el)
    for code, key in (("KeyH", "\u02d9"), ("KeyJ", "\u2206"), ("KeyK", "\u02da"), ("KeyL", "\u00ac")):
        chrome(d, """
          const [code, key] = arguments;
          const win = Services.wm.getMostRecentWindow("navigator:browser");
          const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
          tip.beginInputTransactionForTests(win);
          const KE = (o) => new win.KeyboardEvent("", o);
          tip.keydown(KE({ key: "Alt", code: "AltLeft" }));
          tip.keydown(KE({ key, code, altKey: true }), 0);
          tip.keyup(KE({ key, code, altKey: true }), 0);
          tip.keyup(KE({ key: "Alt", code: "AltLeft" }));
        """, code, key)
        time.sleep(0.2)
    assert el.get_attribute("value") == ""


def test_no_setinterval_in_autoconfig():
    assert "setInterval" not in AUTOCONFIG.read_text()
