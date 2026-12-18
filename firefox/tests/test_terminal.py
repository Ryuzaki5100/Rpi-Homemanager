"""Terminal toggles (Alt+x/b/s, Space t), in-browser xterm speed/keys, native
tile commands and the nixfox-tile helper. The tile helper is faked
(NIXFOX_TILE_BIN -> fake_tile.py): no test moves a real window."""
import json
import os
import struct
import subprocess
import sys
import time

import pytest
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait

from conftest import HERE, vim_js

EXT_ID = "nixfox@ryuzaki.dev"
SCRIPTS = HERE.parent.parent / "scripts"
CTL = SCRIPTS / "nixfox_ctl.py"
FAKE = HERE / "fake_tile.py"


def chrome(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        return d.execute_script(script, *args)


def wait(pred, timeout=8, step=0.1):
    end = time.time() + timeout
    while time.time() < end:
        try:
            v = pred()
        except Exception:
            v = None
        if v:
            return v
        time.sleep(step)
    return None


def ext_async(d, js, *args):
    d.set_script_timeout(20)
    return d.execute_async_script("const done=arguments[arguments.length-1];" + js, *args)


@pytest.fixture(scope="module")
def uuid(nixfox_loaded, driver):
    return chrome(driver, f"""
      return JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids"))["{EXT_ID}"];
    """)


def open_inputs(page):
    d = page("inputs.html")
    WebDriverWait(d, 10).until(lambda x: x.execute_script(
        "return document.readyState==='complete' && !!document.getElementById('inp')"))
    WebDriverWait(d, 10).until(lambda x: vim_js(x, 
        "var m=arguments[0].getElementById('nf-vim-mode');return !!m && m.textContent==='NORMAL'"))
    time.sleep(0.3)
    return d


def ext_page(d, uuid):
    d.get(f"moz-extension://{uuid}/start/start.html")
    assert wait(lambda: d.execute_script("return !!window.browser && !!browser.runtime"), 5)


def set_term_cfg(d, cfg):
    ext_async(d, "browser.storage.local.set({nixfoxTerminal: arguments[0]}).then(() => done(true));", cfg)


def run_cmd(d, cid):
    return ext_async(d, "browser.runtime.sendMessage({type:'runCommand', id: arguments[0]}).then(done);", cid)


def bg_state(d):
    return ext_async(d, """
      browser.runtime.getBackgroundPage().then(bg => done({
        log: bg.__nfKeyLog || [], st: JSON.parse(JSON.stringify(bg.__nfTermState))}));""")


def fake_native(d):
    """Record tile calls instead of running the helper (the browser talks to
    whatever native host is installed, which may predate tile)."""
    ext_async(d, """browser.runtime.getBackgroundPage().then(bg => {
      bg.__nfTileLog = []; bg.__nfTileFakeSide = null; })
      .then(() => browser.storage.local.set({nixfoxTileFake: true})).then(() => done(1));""")


def tile_log(d):
    return ext_async(d, "browser.runtime.getBackgroundPage().then(bg => done(JSON.parse(JSON.stringify(bg.__nfTileLog || []))));")


def tiles(d):
    return [x for x in tile_log(d) if x["cmd"] == "tile"]


def press_alt(d, code, key):
    """Option+<key> through the text input processor; `key` is what macOS
    would type (an approximation sign, ...) if nobody stops it."""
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


@pytest.fixture(autouse=True)
def clean_terminals(driver, uuid):
    yield
    try:
        ext_page(driver, uuid)
        st = bg_state(driver)["st"]
        if st["splitTabId"] is not None:
            ext_async(driver, "browser.tabs.remove(arguments[0]).then(() => done(1), () => done(0));", st["splitTabId"])
        if st["floatWinId"] is not None:
            ext_async(driver, "browser.windows.remove(arguments[0]).then(() => done(1), () => done(0));", st["floatWinId"])
        ext_async(driver, """browser.tabs.query({url: browser.runtime.getURL('terminal/*')})
          .then(ts => browser.tabs.remove(ts.map(t => t.id))).then(() => done(1), () => done(0));""")
        ext_async(driver, "browser.storage.local.remove('nixfoxTerminal').then(() => done(1));")
    finally:
        ext_async(driver, "browser.storage.local.remove('nixfoxTileFake').then(() => done(1));")


# --- chrome keys ------------------------------------------------------------

def test_alt_xbs_send_commands_and_never_type_symbols(driver, page, uuid):
    d = driver
    ext_page(d, uuid)
    set_term_cfg(d, {"backend": "xterm"})
    bg0 = len(bg_state(d)["log"])
    d = open_inputs(page)
    el = d.find_element(By.ID, "inp")
    el.click()
    d.execute_script("arguments[0].value='';", el)
    for code, key in (("KeyX", "≈"), ("KeyB", "∫"), ("KeyS", "ß")):
        press_alt(d, code, key)
        time.sleep(0.6)
    assert el.get_attribute("value") == "", "Option+x/b/s typed a symbol"
    ext_page(d, uuid)
    got = bg_state(d)
    assert got["log"][bg0:] == ["terminal-float", "terminal-bottom", "terminal-side"], got
    # x opened the float; b opened a bottom split that s replaced by a side split
    assert got["st"]["floatWinId"] is not None
    assert got["st"]["splitTabId"] is not None
    assert got["st"]["splitOrientation"] == "horizontal"


def test_xterm_side_split_opens_terminal_and_toggles_closed(driver, uuid):
    d = driver
    ext_page(d, uuid)
    set_term_cfg(d, {"backend": "xterm"})
    turl = f"moz-extension://{uuid}/terminal/terminal.html"
    nterm = "return gBrowser.tabs.filter(t => t.linkedBrowser.currentURI.spec === arguments[0]).length"
    panes = "return gBrowser.tabs.filter(t => t.splitview).length"
    res = run_cmd(d, "terminal-side")
    assert res["ok"], res
    assert wait(lambda: chrome(d, nterm, turl) == 1), "terminal split tab missing"
    assert wait(lambda: chrome(d, panes) == 2), "not a split view"
    res = run_cmd(d, "terminal-side")
    assert res["ok"], res
    assert wait(lambda: chrome(d, nterm, turl) == 0), "toggle did not close the terminal"
    assert wait(lambda: chrome(d, panes) == 0)
    # bottom = top/bottom orientation
    assert run_cmd(d, "terminal-bottom")["ok"]
    assert wait(lambda: chrome(d, "return gBrowser.tabpanels.getAttribute('data-nixfox-split')") == "vertical")
    assert run_cmd(d, "terminal-bottom")["ok"]
    assert wait(lambda: chrome(d, nterm, turl) == 0)


def test_ghostty_backend_tiles_untiles_and_alt_l_focuses_it(driver, uuid):
    d = driver
    ext_page(d, uuid)
    set_term_cfg(d, {"backend": "ghostty", "ratio": 0.35, "command": "nvim"})
    fake_native(d)
    res = run_cmd(d, "terminal-side")
    assert res["ok"], res
    assert tiles(d) == [{"cmd": "tile", "side": "right", "ratio": 0.35, "command": "nvim", "app": "Ghostty"}]
    # Alt+l with nothing to the right focuses the tiled Ghostty
    press_alt(d, "KeyL", "\u00ac")
    assert wait(lambda: any(x["cmd"] == "focusApp" and x["app"] == "Ghostty" for x in tile_log(d))), tile_log(d)
    # Alt+h never focuses Ghostty while it sits on the right
    n = len([x for x in tile_log(d) if x["cmd"] == "focusApp"])
    press_alt(d, "KeyH", "\u02d9")
    time.sleep(0.6)
    assert len([x for x in tile_log(d) if x["cmd"] == "focusApp"]) == n
    # toggling the same side untiles
    assert run_cmd(d, "terminal-side")["ok"]
    assert any(x["cmd"] == "untile" for x in tile_log(d))
    # bottom tiles to the bottom; Space t (position side) moves it to the right
    assert run_cmd(d, "terminal-bottom")["ok"]
    assert tiles(d)[-1]["side"] == "bottom"
    assert run_cmd(d, "terminal-default")["ok"]
    assert tiles(d)[-1]["side"] == "right"
    assert run_cmd(d, "terminal-side")["ok"]  # untile again


def test_tile_accessibility_error_falls_back_to_xterm_split_with_notice(driver, uuid):
    d = driver
    ext_page(d, uuid)
    set_term_cfg(d, {"backend": "ghostty"})
    fake_native(d)
    ext_async(d, "browser.storage.local.set({nixfoxTileFake: 'accessibility'}).then(() => done(1));")
    turl = f"moz-extension://{uuid}/terminal/terminal.html"
    nterm = "return gBrowser.tabs.filter(t => t.linkedBrowser.currentURI.spec === arguments[0]).length"
    res = run_cmd(d, "terminal-side")
    assert res["ok"], res
    assert "Accessibility" in res["notice"], res
    assert res["noticeAction"] == {"id": "openAxSettings", "label": "open settings"}, res
    assert tiles(d), "tile was never attempted"
    assert wait(lambda: chrome(d, nterm, turl) == 1), "xterm fallback split missing"
    assert wait(lambda: chrome(d, "return gBrowser.tabpanels.getAttribute('data-nixfox-split')") == "horizontal")


def test_leader_t_uses_the_default_position(driver, page, uuid):
    d = driver
    ext_page(d, uuid)
    set_term_cfg(d, {"backend": "ghostty", "position": "bottom"})
    fake_native(d)
    d = open_inputs(page)
    ActionChains(d).send_keys(" ").pause(0.1).send_keys("t").perform()
    ext_page(d, uuid)
    assert wait(lambda: tiles(d), 6), "Space t did not tile"
    assert tiles(d)[-1]["side"] == "bottom"


# --- in-browser terminal -----------------------------------------------------

def open_terminal(d, uuid):
    d.get(f"moz-extension://{uuid}/terminal/terminal.html")
    wait(lambda: d.execute_script(
        "const p=[...window.__nfTermPanes.values()][0];return !!p && (p.sessionId||p.dead)"), 10)
    if not d.execute_script("const p=[...window.__nfTermPanes.values()][0];return !!p && !!p.sessionId"):
        pytest.skip("no PTY session available from the native host in this environment")
    d.execute_script("window.__nfTermLog = [];")
    d.execute_script("document.querySelector('.xterm-helper-textarea').focus()")
    return d


def badge(d):
    return vim_js(d, "var m=arguments[0].getElementById('nf-vim-mode');return m && m.textContent")


def pty_text(d):
    return "".join(m.get("text", "") for m in d.execute_script("return window.__nfTermLog")
                   if m["cmd"] == "termWrite")


def test_terminal_jk_leaves_input_and_other_keys_reach_pty(driver, uuid):
    d = open_terminal(driver, uuid)
    assert wait(lambda: badge(d) == "TERMINAL")
    ActionChains(d).send_keys("echo hi").perform()
    assert wait(lambda: "echo hi" in pty_text(d)), pty_text(d)
    # a lone j is held for the chord window, then still reaches the PTY
    ActionChains(d).send_keys("j").perform()
    assert wait(lambda: pty_text(d).endswith("j"), 2)
    before = pty_text(d)
    ActionChains(d).send_keys("j").pause(0.03).send_keys("k").perform()
    assert wait(lambda: badge(d) == "NORMAL"), badge(d)
    time.sleep(0.3)
    assert pty_text(d) == before, "the jk chord leaked into the PTY"
    # i goes back into the terminal
    ActionChains(d).send_keys("i").perform()
    assert wait(lambda: badge(d) == "TERMINAL"), badge(d)
    # Esc Esc leaves too; the first Esc still went to the PTY
    d.execute_script("window.__nfTermLog = [];")
    ActionChains(d).send_keys(Keys.ESCAPE).pause(0.05).send_keys(Keys.ESCAPE).perform()
    assert wait(lambda: badge(d) == "NORMAL"), badge(d)
    assert "\x1b" in pty_text(d)


def set_alt_screen(d, on):
    d.execute_script("[...window.__nfTermPanes.values()][0].term.write(arguments[0]);",
                     "\x1b[?1049h" if on else "\x1b[?1049l")
    assert wait(lambda: d.execute_script(
        "return [...window.__nfTermPanes.values()][0].term.buffer.active.type") == ("alternate" if on else "normal"))


def test_terminal_alternate_screen_owns_jk_and_esc(driver, uuid):
    d = open_terminal(driver, uuid)
    assert wait(lambda: badge(d) == "TERMINAL")
    set_alt_screen(d, True)
    d.execute_script("window.__nfTermLog = [];")
    ActionChains(d).send_keys("j").pause(0.01).send_keys("k").perform()
    assert wait(lambda: pty_text(d) == "jk", 2), pty_text(d)
    assert badge(d) == "TERMINAL"
    ActionChains(d).send_keys(Keys.ESCAPE).pause(0.05).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.3)
    assert badge(d) == "TERMINAL" and pty_text(d).count("\x1b") >= 2
    # Ctrl-\ Ctrl-n leaves even here
    ActionChains(d).key_down(Keys.CONTROL).send_keys("\\").key_up(Keys.CONTROL) \
        .key_down(Keys.CONTROL).send_keys("n").key_up(Keys.CONTROL).perform()
    assert wait(lambda: badge(d) == "NORMAL"), badge(d)
    set_alt_screen(d, False)


def test_terminal_ctrl_backslash_sequences(driver, uuid):
    d = open_terminal(driver, uuid)
    assert wait(lambda: badge(d) == "TERMINAL")
    set_alt_screen(d, False)
    ActionChains(d).key_down(Keys.CONTROL).send_keys("\\").key_up(Keys.CONTROL) \
        .key_down(Keys.CONTROL).send_keys("n").key_up(Keys.CONTROL).perform()
    assert wait(lambda: badge(d) == "NORMAL"), badge(d)
    ActionChains(d).send_keys("i").perform()
    assert wait(lambda: badge(d) == "TERMINAL")
    d.execute_script("window.__nfTermLog = [];")
    ActionChains(d).key_down(Keys.CONTROL).send_keys("\\").key_up(Keys.CONTROL).send_keys("x").perform()
    assert wait(lambda: pty_text(d) == "\x1cx", 2), repr(pty_text(d))
    assert badge(d) == "TERMINAL"


def test_terminal_cmd_keys_go_to_browser(driver, uuid):
    d = open_terminal(driver, uuid)
    res = d.execute_script("""
      const ta = document.querySelector('.xterm-helper-textarea');
      const out = {};
      for (const k of ['c', 'j', 'v']) {
        const ev = new KeyboardEvent('keydown', {key: k, code: 'Key' + k.toUpperCase(), metaKey: true,
                                                 bubbles: true, cancelable: true});
        ta.dispatchEvent(ev);
        out[k] = ev.defaultPrevented;
      }
      return out;""")
    assert res == {"c": False, "j": False, "v": False}, res
    time.sleep(0.4)
    assert pty_text(d) == ""


def test_terminal_resizes_are_throttled(driver, uuid):
    d = open_terminal(driver, uuid)
    n = d.execute_async_script("""
      const done = arguments[arguments.length - 1];
      const lay = document.getElementById('term-layout');
      window.__nfTermLog = [];
      let i = 0;
      const t = setInterval(() => {
        lay.style.width = (300 + i * 9) + 'px';
        if (++i >= 50) {
          clearInterval(t);
          setTimeout(() => done(window.__nfTermLog.filter(m => m.cmd === 'termResize').length), 500);
        }
      }, 8);""")
    assert 1 <= n <= 10, f"{n} pty resize messages for 50 rapid resizes"


# --- native tile commands ----------------------------------------------------

def run_ctl(*args, env=None):
    e = {**os.environ, "NIXFOX_TILE_BIN": str(FAKE), **(env or {})}
    return subprocess.run([sys.executable, "-B", str(CTL), *args], env=e,
                          capture_output=True, text=True, timeout=20)


@pytest.fixture
def fake_tile_env(tmp_path, monkeypatch):
    wrapper = tmp_path / "fake-tile"
    wrapper.write_text(f"#!/bin/sh\nexec {sys.executable} -B {FAKE} \"$@\"\n")
    wrapper.chmod(0o755)
    monkeypatch.setenv("NIXFOX_TILE_BIN", str(wrapper))
    monkeypatch.setenv("NIXFOX_FAKE_TILE_DIR", str(tmp_path / "t"))
    sys.path.insert(0, str(SCRIPTS))
    import importlib
    import nixfox_ctl
    importlib.reload(nixfox_ctl)
    yield nixfox_ctl, tmp_path / "t"
    sys.path.remove(str(SCRIPTS))


def logged(dirp):
    return [json.loads(x) for x in (dirp / "log.jsonl").read_text().splitlines()]


def test_ctl_tile_commands_build_argv_and_parse_json(fake_tile_env):
    ctl, dirp = fake_tile_env
    res = ctl.native_handle({"cmd": "tile", "side": "bottom", "ratio": 0.3, "command": "nvim -u NONE"})
    assert res["ok"] and res["tiled"] and res["side"] == "bottom"
    assert logged(dirp)[-1] == ["tile", "--app", "Ghostty", "--side", "bottom", "--ratio", "0.3",
                                "--command", "nvim -u NONE", "--browser-pid", str(os.getppid())]
    st = ctl.native_handle({"cmd": "tileStatus"})
    assert st["ok"] and st["tiled"] and st["sides"] == ["bottom"]
    assert logged(dirp)[-1][:1] == ["status"]
    assert ctl.native_handle({"cmd": "focusApp", "app": "Ghostty"})["focused"] == "Ghostty"
    assert logged(dirp)[-1][:3] == ["focus", "--app", "Ghostty"]
    assert ctl.native_handle({"cmd": "untile"})["tiled"] is False
    assert logged(dirp)[-1][0] == "untile"
    # validation: bad input never reaches the helper
    n = len(logged(dirp))
    assert not ctl.native_handle({"cmd": "tile", "side": "left"})["ok"]
    assert not ctl.native_handle({"cmd": "tile", "side": "right", "command": "nvim; echo pwned"})["ok"]
    assert not ctl.native_handle({"cmd": "focusApp", "app": "Evil/App"})["ok"]
    assert len(logged(dirp)) == n


def test_ctl_reports_accessibility_error_and_missing_helper(fake_tile_env, tmp_path, monkeypatch):
    ctl, _ = fake_tile_env
    denied = tmp_path / "denied"
    denied.write_text("#!/bin/sh\necho '{\"ok\":false,\"error\":\"accessibility\",\"hint\":\"grant it\"}'\nexit 2\n")
    denied.chmod(0o755)
    monkeypatch.setenv("NIXFOX_TILE_BIN", str(denied))
    res = ctl.native_handle({"cmd": "tile", "side": "right"})
    assert res == {"ok": False, "error": "accessibility", "hint": "grant it"}
    monkeypatch.setenv("NIXFOX_TILE_BIN", str(tmp_path / "nope"))
    res = ctl.native_handle({"cmd": "untile"})
    assert res["ok"] is False and "nixfox-tile" in res["error"]


def test_cli_focus_browser_does_not_pass_the_shell_pid(tmp_path):
    env = {"NIXFOX_FAKE_TILE_DIR": str(tmp_path)}
    r = run_ctl("focus-browser", env=env)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout)["focused"] == "browser"
    assert [json.loads(x) for x in (tmp_path / "log.jsonl").read_text().splitlines()] == [["focus", "--app", "browser"]]
    assert json.loads(run_ctl("tile", "right", "0.5", env=env).stdout)["tiled"] is True


def test_native_host_tile_roundtrip_over_stdio(tmp_path):
    env = {**os.environ, "NIXFOX_TILE_BIN": str(FAKE), "NIXFOX_FAKE_TILE_DIR": str(tmp_path),
           "NIXFOX_STATE_DIR": str(tmp_path)}
    p = subprocess.Popen([sys.executable, "-B", str(CTL), "native"], env=env,
                         stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    try:
        body = json.dumps({"cmd": "tileStatus", "_id": 7}).encode()
        p.stdin.write(struct.pack("<I", len(body)) + body)
        p.stdin.flush()
        n = struct.unpack("<I", p.stdout.read(4))[0]
        msg = json.loads(p.stdout.read(n))
        assert msg["_id"] == 7 and msg["ok"] and msg["tiled"] is False
        last = json.loads((tmp_path / "log.jsonl").read_text().splitlines()[-1])
        assert last[-2:] == ["--browser-pid", str(os.getpid())]  # the host's parent is the browser
    finally:
        p.kill()
        p.wait()


# --- the real Swift helper ---------------------------------------------------

def test_nixfox_tile_status_and_untile_are_safe(tmp_path):
    real = os.environ.get("NIXFOX_TILE_REAL")
    if not real or not os.path.exists(real):
        pytest.skip("nixfox-tile helper not built (NIXFOX_TILE_REAL unset; macOS only)")
    env = {**os.environ, "NIXFOX_TILE_STATE": str(tmp_path / "tile.json")}
    st = json.loads(subprocess.run([real, "status"], env=env, capture_output=True, text=True, timeout=20).stdout)
    assert st["ok"] is True and isinstance(st["trusted"], bool) and st["tiled"] is False
    assert st["sides"] == [] and "frames" in st
    # untile with no saved tiling never moves a window; without Accessibility
    # trust it must say so, exit non-zero and not prompt
    r = subprocess.run([real, "untile"], env=env, capture_output=True, text=True, timeout=20)
    out = json.loads(r.stdout)
    if st["trusted"]:
        assert r.returncode == 0 and out == {"ok": True, "tiled": False}
    else:
        assert r.returncode != 0 and out["error"] == "accessibility" and "Accessibility" in out["hint"]


def osc_write(d, body, token=True):
    """Write OSC 5150 into the first pane; token=True uses the pane's own token."""
    d.execute_script("""const p = [...window.__nfTermPanes.values()][0];
      if (!p.token) p.token = '0123456789abcdef0123456789abcdef';
      p.term.write('\\x1b]5150;' + (arguments[1] ? 't=' + p.token + ';' : '') + arguments[0] + '\\x07');""", body, token)
    time.sleep(0.1)


def osc_mode(d, mode):
    osc_write(d, "nixfox-mode=%s" % mode)


def test_terminal_osc_5150_needs_token_and_alt_screen(driver, uuid):
    d = open_terminal(driver, uuid)
    assert wait(lambda: badge(d) == "TERMINAL")
    d.execute_script(
        "window.__nfNav=[];browser.runtime.sendMessage=(m)=>{if(m&&m.type==='focusDirection')window.__nfNav.push(m.dir);"
        "return Promise.resolve({ok:true});};")
    app = "return [...window.__nfTermPanes.values()][0].appMode"
    # normal buffer, right token: ignored
    osc_write(d, "nixfox-nav=l")
    osc_mode(d, "n")
    assert d.execute_script(app) is None and d.execute_script("return window.__nfNav") == []
    # alt screen but no / wrong token: ignored
    set_alt_screen(d, True)
    osc_write(d, "nixfox-mode=n", token=False)
    osc_write(d, "nixfox-nav=l", token=False)
    d.execute_script("""const p = [...window.__nfTermPanes.values()][0];
      p.term.write('\\x1b]5150;t=ffffffffffffffffffffffffffffffff;nixfox-mode=n\\x07');""")
    time.sleep(0.2)
    assert d.execute_script(app) is None and d.execute_script("return window.__nfNav") == []
    # alt screen + right token: honoured
    osc_mode(d, "n")
    assert wait(lambda: d.execute_script(app) == "n")
    set_alt_screen(d, False)


def test_terminal_nvim_mode_osc_gates_second_jk(driver, uuid):
    d = open_terminal(driver, uuid)
    assert wait(lambda: badge(d) == "TERMINAL")
    set_alt_screen(d, True)
    # OSC is swallowed: nothing visible
    osc_mode(d, "i")
    assert d.execute_script(
        "const b=[...window.__nfTermPanes.values()][0].term.buffer.active;"
        "return b.getLine(0).translateToString(true)") == ""
    d.execute_script("window.__nfTermLog = [];")
    ActionChains(d).send_keys("j").pause(0.01).send_keys("k").perform()
    assert wait(lambda: pty_text(d) == "jk", 2), pty_text(d)
    assert badge(d) == "TERMINAL"
    # nvim normal mode: jk leaves, nothing reaches the PTY
    osc_mode(d, "n")
    d.execute_script("window.__nfTermLog = [];")
    ActionChains(d).send_keys("j").pause(0.03).send_keys("k").perform()
    assert wait(lambda: badge(d) == "NORMAL"), badge(d)
    time.sleep(0.3)
    assert pty_text(d) == ""
    ActionChains(d).send_keys("i").perform()
    assert wait(lambda: badge(d) == "TERMINAL")
    # j then another key after the chord window: j still reaches the PTY
    d.execute_script("window.__nfTermLog = [];")
    ActionChains(d).send_keys("j").pause(0.5).send_keys("x").perform()
    assert wait(lambda: pty_text(d) == "jx", 2), pty_text(d)
    # auto-repeat j is not delayed
    d.execute_script("window.__nfTermLog = [];")
    d.execute_script(
        "const t=document.querySelector('.xterm-helper-textarea');"
        "t.dispatchEvent(new KeyboardEvent('keydown',{key:'j',code:'KeyJ',keyCode:74,repeat:true,bubbles:true,cancelable:true}));")
    time.sleep(0.1)
    assert pty_text(d) == "j", pty_text(d)
    # leaving the alt screen resets the mode: jk is held again, then leaves via the normal path
    set_alt_screen(d, False)
    assert wait(lambda: d.execute_script("return [...window.__nfTermPanes.values()][0].appMode") is None)


def test_terminal_nvim_nav_osc_requests_focus_and_is_silent(driver, uuid):
    d = open_terminal(driver, uuid)
    set_alt_screen(d, True)
    d.execute_script(
        "window.__nfNav=[];const o=browser.runtime.sendMessage.bind(browser.runtime);"
        "browser.runtime.sendMessage=(m)=>{if(m&&m.type==='focusDirection')window.__nfNav.push(m.dir);"
        "return Promise.resolve({ok:true});};")
    osc_write(d, "nixfox-nav=l")
    assert wait(lambda: d.execute_script("return window.__nfNav") == ["l"], 2)
    assert d.execute_script(
        "return [...window.__nfTermPanes.values()][0].term.buffer.active.getLine(0).translateToString(true)") == ""
    set_alt_screen(d, False)
