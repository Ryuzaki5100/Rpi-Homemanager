"""Start page (boot, panes, matrix) and idle screensaver checks."""
import time

import pytest
from selenium.webdriver import ActionChains
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait

EXT_ID = "nixfox@ryuzaki.dev"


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


@pytest.fixture(scope="module")
def uuid(nixfox_loaded, driver):
    return chrome(driver, f"""
      return JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids"))["{EXT_ID}"];
    """)


def ext_async(d, js, *args):
    d.set_script_timeout(15)
    return d.execute_async_script("const done=arguments[arguments.length-1];" + js, *args)


def set_cfg(d, value):
    """Write (or clear with None) browser.storage.local nixfoxStart."""
    ext_async(d, """
      const v = arguments[0];
      (v === null ? browser.storage.local.remove('nixfoxStart')
                  : browser.storage.local.set({nixfoxStart: v})).then(() => done(true));
    """, value)


@pytest.fixture
def start(driver, uuid):
    """Start page with no boot (flag set), errors captured, default config."""
    driver.set_window_size(1280, 800)
    driver.get(f"moz-extension://{uuid}/start/start.html")
    set_cfg(driver, None)
    ext_async(driver, "browser.storage.session.set({nixfoxBooted: Date.now()}).then(() => done(true));")
    driver.get(f"moz-extension://{uuid}/start/start.html")
    driver.execute_script("""
      window.__errs = [];
      window.addEventListener('error', e => window.__errs.push(String(e.message)));
      window.addEventListener('unhandledrejection', e => window.__errs.push(String(e.reason)));""")
    assert wait(lambda: driver.execute_script("return !document.getElementById('boot')"), 5), "boot overlay lingered"
    yield driver
    set_cfg(driver, None)


def errs(d):
    return d.execute_script("return window.__errs")


def test_three_panes_render(start):
    d = start
    assert d.execute_script(
        "return [...document.querySelectorAll('.pane')].filter(p => !p.hidden && p.offsetWidth > 100).map(p => p.dataset.pane)"
    ) == ["fetch", "github", "matrix"]
    cols = d.execute_script(
        "return getComputedStyle(document.getElementById('panes')).gridTemplateColumns.split(' ').length")
    assert cols == 2  # default layout is `split`
    assert not errs(d), errs(d)


def test_layout_and_pane_order_configurable(start, uuid):
    d = start
    set_cfg(d, {"layout": "left-stack", "panes": ["matrix", "fetch", "github"]})
    d.get(f"moz-extension://{uuid}/start/start.html")
    assert wait(lambda: d.execute_script("return document.getElementById('panes').dataset.layout") == "left-stack")
    assert d.execute_script("return document.querySelector('[data-pane=matrix]').style.gridArea") == "s1"
    r = d.execute_script("""
      const a = document.querySelector('[data-pane=matrix]').getBoundingClientRect();
      const b = document.querySelector('[data-pane=fetch]').getBoundingClientRect();
      return [a.left < b.left, a.height > b.height];""")
    assert r == [True, True]


def test_boot_runs_then_skips_on_keypress_and_not_again(driver, uuid):
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    set_cfg(d, None)
    time.sleep(1.3)  # let the page's own boot claim land first
    ext_async(d, "browser.storage.session.remove(['nixfoxBooted','nixfoxBootWindows']).then(() => done(true));")
    d.get(f"moz-extension://{uuid}/start/start.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('boot-post') && document.getElementById('boot-post').children.length >= 2"), 4), \
        "POST text never appeared"
    ActionChains(d).send_keys(Keys.SPACE).perform()
    assert wait(lambda: d.execute_script("return !document.getElementById('boot')"), 2), "keypress did not skip boot"
    # Second open in the same browser session: no boot at all.
    d.get(f"moz-extension://{uuid}/start/start.html")
    time.sleep(0.2)
    assert wait(lambda: d.execute_script("return !document.getElementById('boot')"), 1.5)
    assert d.execute_script("return document.getElementById('boot-post') === null")


def test_boot_finishes_on_its_own(driver, uuid):
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    set_cfg(d, {"boot": {"minMs": 1200}})
    time.sleep(1.3)  # let the page's own boot claim land first
    ext_async(d, "browser.storage.session.remove(['nixfoxBooted','nixfoxBootWindows']).then(() => done(true));")
    d.get(f"moz-extension://{uuid}/start/start.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('boot')"), 2)
    assert wait(lambda: d.execute_script("return !document.getElementById('boot')"), 5), "boot never finished"
    set_cfg(d, None)


def test_hidden_start_page_does_not_claim_boot(driver, uuid):
    """Firefox preloads about:newtab hidden; it must not use up the session's boot."""
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    set_cfg(d, None)
    time.sleep(1.3)  # let the page's own boot claim land first
    ext_async(d, "browser.storage.session.remove(['nixfoxBooted','nixfoxBootWindows']).then(() => done(true));")
    ext_async(d, f"browser.tabs.create({{url: 'moz-extension://{uuid}/start/start.html', active: false}}).then(t => done(t.id));")
    time.sleep(1.5)
    claimed = ext_async(d, "browser.storage.session.get('nixfoxBootWindows').then(r => done(!!(r.nixfoxBootWindows || []).length));")
    assert not claimed, "a hidden start page claimed the boot"
    d.get(f"moz-extension://{uuid}/start/start.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('boot-post') && document.getElementById('boot-post').children.length >= 1"), 4), \
        "visible start page did not boot"
    ActionChains(d).send_keys(Keys.SPACE).perform()
    ext_async(d, "browser.tabs.query({active: false}).then(ts => browser.tabs.remove(ts.filter(t => t.url && t.url.includes('/start/start.html')).map(t => t.id))).then(() => done(true), () => done(true));")


def matrix_sig(d):
    return d.execute_script("""
      const c = document.getElementById('matrix');
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0, sum = 0;
      for (let i = 3; i < px.length; i += 4) { if (px[i] > 0) { lit++; sum += px[i] * (i % 997); } }
      return [lit, sum];""")


def test_matrix_draws_and_pauses_when_hidden(start):
    d = start
    lit, _ = matrix_sig(d)
    assert lit > 200, f"matrix canvas looks blank ({lit} lit pixels)"
    assert wait(lambda: matrix_sig(d) != matrix_sig(d), 3), "matrix is not animating"
    d.execute_script("""
      Object.defineProperty(document, 'visibilityState', {configurable: true, get: () => 'hidden'});
      document.dispatchEvent(new Event('visibilitychange'));""")
    time.sleep(0.5)  # let a pending frame land
    a = matrix_sig(d)
    time.sleep(0.8)
    assert matrix_sig(d) == a, "matrix kept drawing while hidden"
    d.execute_script("""
      delete document.visibilityState;
      document.dispatchEvent(new Event('visibilitychange'));""")
    assert wait(lambda: matrix_sig(d) != a, 3), "matrix did not resume"
    assert not errs(d), errs(d)


def test_sysinfo_pane_has_key_value_lines(start):
    d = start
    assert wait(lambda: d.execute_script("return document.querySelectorAll('#fetch-rows dt').length") >= 6, 6)
    rows = d.execute_script("""
      return [...document.querySelectorAll('#fetch-rows dt')].map((dt, i) =>
        [dt.textContent, dt.nextElementSibling.textContent]);""")
    assert all(k and v for k, v in rows), rows
    assert d.execute_script("return document.getElementById('fetch-logo').textContent.length") > 100
    assert not errs(d), errs(d)


def test_github_pane_graph_or_offline(start):
    d = start

    def state():
        return d.execute_script("return document.getElementById('gh-body').dataset.state || ''")
    st = wait(state, 20)
    assert st in ("graph", "repos", "offline"), st
    if st == "graph":
        n = d.execute_script("return document.querySelectorAll('#gh-graph .gh-cell').length")
        assert n >= 300, n
    elif st == "offline":
        assert "offline" in d.execute_script("return document.getElementById('gh-body').textContent")
    assert not errs(d), errs(d)


def test_no_fast_dom_mutation_outside_canvas(start):
    d = start
    time.sleep(1.5)  # settle async loads
    d.execute_script("""
      window.__mut = new Map();
      new MutationObserver(recs => { for (const r of recs) {
        const t = r.target.nodeType === 3 ? r.target.parentElement : r.target;
        if (t && t.closest && t.closest('canvas')) continue;
        window.__mut.set(t, (window.__mut.get(t) || 0) + 1);
      } }).observe(document.body, {subtree: true, childList: true, characterData: true, attributes: true});""")
    time.sleep(3)
    worst = d.execute_script("""
      let w = 0, who = '';
      for (const [t, n] of window.__mut) if (n > w) { w = n; who = t.tagName + '#' + t.id + '.' + t.className; }
      return [w, who];""")
    assert worst[0] <= 7, f"{worst[1]} mutated {worst[0]}x in 3 s"


def saver_cfg(is_wired):
    # Wired: browser.idle's real detection interval stays at 5 min so a genuine idle
    # event can't fire mid-test (idle is simulated). Fallback: local timer, 1.2 s.
    return {"enabled": True, "idleMinutes": 5 if is_wired else 0.02, "scene": "drift"}


def saver_present(d):
    return d.execute_script("return !!document.getElementById('nixfox-saver')")


def bg(d, op=None, **kw):
    """Talk to background-saver.js over its port from an extension page.
    op None: handshake only -> {"wired": True} or None when not loaded."""
    return ext_async(d, """
      const [op, extra] = arguments;
      const port = browser.runtime.connect({name: 'nixfoxSaver'});
      const t = setTimeout(() => { port.disconnect(); done(null); }, 4000);
      port.onMessage.addListener(m => {
        if (m.type === 'mode') {
          if (!op) { clearTimeout(t); port.disconnect(); done({wired: true}); return; }
          port.postMessage(Object.assign({op}, extra));
        } else { clearTimeout(t); port.disconnect(); done(m); }
      });""", op, kw)


def wired(d):
    return bool(bg(d))


def idle_now(d, **kw):
    """Idle via browser.idle can't be driven headless: simulate the state change."""
    return bg(d, "simulate", state="idle", **kw)


def active_now(d):
    return bg(d, "simulate", state="active")


def test_saver_starts_idle_and_any_key_dismisses(start):
    d = start
    is_wired = wired(d)
    set_cfg(d, {"saver": saver_cfg(is_wired)})
    try:
        if is_wired:
            time.sleep(0.5)  # background picks up the new config
            assert idle_now(d)["result"] == "started"
        assert wait(lambda: saver_present(d), 10), "saver never started"
        assert d.execute_script("return document.getElementById('nixfox-saver').dataset.scene") == "drift"
        time.sleep(1.5)  # fade in + a few frames
        assert d.execute_script("""
          const c = document.querySelector('#nixfox-saver canvas');
          const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          let lit = 0; for (let i = 0; i < px.length; i += 4) if (px[i] > 80) lit++;
          return lit""") > 200
        ActionChains(d).send_keys("x").perform()
        assert wait(lambda: not saver_present(d), 3), "keypress did not dismiss the saver"
    finally:
        if is_wired:
            active_now(d)
    assert not errs(d), errs(d)


@pytest.mark.parametrize("scene", ["gothic-l", "level-0"])
def test_other_scenes_render(start, scene):
    d = start
    res = d.execute_script("window.NixfoxSaver.start(arguments[0], {force: true}); return window.NixfoxSaver.scene", scene)
    assert res == scene
    time.sleep(2)
    lit = d.execute_script("""
      const c = document.querySelector('#nixfox-saver canvas');
      const px = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      let lit = 0; for (let i = 0; i < px.length; i += 16) if (px[i] > 60 || px[i+1] > 60) lit++;
      return lit""")
    d.execute_script("window.NixfoxSaver.stop()")
    assert lit > 100, f"{scene} drew nothing"
    assert not errs(d), errs(d)


def test_saver_never_starts_over_playing_video(driver, uuid):
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    is_wired = wired(d)
    set_cfg(d, {"saver": saver_cfg(is_wired)})
    d.get(f"moz-extension://{uuid}/terminal/terminal.html")
    try:
        assert wait(lambda: d.execute_script("return !!window.NixfoxSaver"), 5)
        # A fake playing media element: the saver checks paused/ended.
        d.execute_script("""
          const v = document.createElement('video');
          Object.defineProperty(v, 'paused', {get: () => false});
          Object.defineProperty(v, 'ended', {get: () => false});
          v.style.display = 'none'; document.body.appendChild(v);""")
        if is_wired:
            time.sleep(0.5)
            assert idle_now(d)["result"] == "vetoed"
        else:
            time.sleep(4)
        assert not saver_present(d), "saver started over playing media"
        d.execute_script("document.querySelector('video').remove()")
        if is_wired:
            assert idle_now(d)["result"] == "started"
        assert wait(lambda: saver_present(d), 12), "saver did not start once media stopped"
    finally:
        if is_wired:
            active_now(d)
        set_cfg(d, None)


def test_saver_respects_passthrough_mode(start):
    d = start
    is_wired = wired(d)
    d.execute_script("document.documentElement.dataset.nfMode = 'pass'")
    set_cfg(d, {"saver": saver_cfg(is_wired)})
    try:
        if is_wired:
            time.sleep(0.5)
            assert idle_now(d)["result"] == "vetoed"
        else:
            time.sleep(4)
        assert not saver_present(d)
    finally:
        d.execute_script("delete document.documentElement.dataset.nfMode")
        if is_wired:
            active_now(d)


# --- web pages: content-script side + background idle path -----------------------

WEB_PATTERN = "http://127.0.0.1/saver*.html"


class ExtWindow:
    """A second window holding an extension page, to drive tabs.* APIs."""

    def __init__(self, d, uuid):
        self.d, self.uuid = d, uuid

    def __enter__(self):
        self.main = self.d.current_window_handle
        self.d.switch_to.new_window("window")
        self.d.get(f"moz-extension://{self.uuid}/start/start.html")
        return self

    def __exit__(self, *a):
        self.d.close()
        self.d.switch_to.window(self.main)


def saver_msg(d, uuid, payload, pattern=WEB_PATTERN, inject=False):
    """tabs.sendMessage to the fixture tab. inject: try executeScript of the
    engine + scene first (needs host permissions; failures are ignored)."""
    with ExtWindow(d, uuid):
        return ext_async(d, """
          const [pattern, payload, inject] = arguments;
          (async () => {
            const [tab] = await browser.tabs.query({url: pattern});
            if (!tab) return done({error: 'no tab'});
            if (inject) for (const f of ['/shared/saver-engine.js', '/shared/saver-scenes/drift.js'])
              await browser.tabs.executeScript(tab.id, {file: f}).catch(() => {});
            try { done(await browser.tabs.sendMessage(tab.id, Object.assign({type: 'nixfoxSaver'}, payload))); }
            catch (e) { done({error: String(e)}); }
          })();""", pattern, payload, inject)


def web_saver(d, uuid, site, name="saver.html"):
    d.get(f"{site}/{name}")
    res = wait(lambda: (lambda r: r if r and r.get("ok") else None)(saver_msg(d, uuid, {"op": "probe"})), 10)
    assert res, "saver.js content script never answered a probe"
    if not res["engine"]:
        saver_msg(d, uuid, {"op": "probe"}, inject=True)
        res = saver_msg(d, uuid, {"op": "probe"})
        if not res["engine"]:
            pytest.skip("engine not injectable yet (needs host permissions + manifest content_scripts update)")
    return res


def test_web_saver_starts_on_message_and_keys_are_swallowed(driver, uuid, site):
    d = driver
    web_saver(d, uuid, site)
    d.execute_script("window.__keys = []; document.addEventListener('keydown', e => window.__keys.push(e.key));")
    r = saver_msg(d, uuid, {"op": "start", "scene": "drift"})
    assert r.get("ok"), r
    assert wait(lambda: saver_present(d), 5)
    ActionChains(d).send_keys("q").perform()
    assert wait(lambda: not saver_present(d), 3), "key did not dismiss the saver"
    assert d.execute_script("return window.__keys") == [], "dismissing key reached the page"


def test_web_saver_not_started_over_playing_iframe_video(driver, uuid, site):
    d = driver
    web_saver(d, uuid, site, "saver-frame.html")
    d.switch_to.frame(0)
    started = wait(lambda: d.execute_script("const v = document.getElementById('v'); return v && !v.paused && !v.ended"), 8)
    d.switch_to.default_content()
    if not started:
        pytest.skip("video did not autoplay (no ffmpeg/solid.webm?)")
    r = saver_msg(d, uuid, {"op": "start", "scene": "drift"}, pattern="http://127.0.0.1/saver-frame.html")
    assert not r.get("ok"), "saver started over a playing iframe video"
    assert not saver_present(d)
    d.switch_to.frame(0)
    d.execute_script("document.getElementById('v').pause()")
    d.switch_to.default_content()
    r = saver_msg(d, uuid, {"op": "start", "scene": "drift"}, pattern="http://127.0.0.1/saver-frame.html")
    assert r.get("ok"), r
    saver_msg(d, uuid, {"op": "stop"}, pattern="http://127.0.0.1/saver-frame.html")


def test_web_page_listeners_are_passive_while_saver_is_not_showing(driver, uuid, site):
    d = driver
    web_saver(d, uuid, site)
    res = d.execute_script("""
      const out = {};
      for (const [name, ev] of [['wheel', new WheelEvent('wheel', {cancelable: true, bubbles: true})],
                                ['touchstart', new Event('touchstart', {cancelable: true, bubbles: true})],
                                ['mousedown', new MouseEvent('mousedown', {cancelable: true, bubbles: true})],
                                ['keydown', new KeyboardEvent('keydown', {key: 'a', cancelable: true, bubbles: true})]]) {
        document.body.dispatchEvent(ev);
        out[name] = ev.defaultPrevented;
      }
      return out;""")
    assert res == {"wheel": False, "touchstart": False, "mousedown": False, "keydown": False}, res


def test_background_idle_path_on_web_page(driver, uuid, site):
    """browser.idle can't be driven headless; simulate its state change through
    background-saver's test port. Needs background-saver.js wired in the manifest."""
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    if not wired(d):
        pytest.skip("background-saver.js not wired into the manifest")
    d.get(f"{site}/saver-frame.html")
    time.sleep(1.5)
    main = d.current_window_handle
    d.switch_to.new_window("window")
    try:
        d.get(f"moz-extension://{uuid}/start/start.html")
        tab_id = ext_async(d, "browser.tabs.query({url: 'http://127.0.0.1/saver-frame.html'}).then(t => done(t[0].id));")
        d.switch_to.window(main)
        d.switch_to.frame(0)
        playing = wait(lambda: d.execute_script("const v = document.getElementById('v'); return v && !v.paused"), 8)
        d.switch_to.default_content()
        d.switch_to.window(d.window_handles[-1])
        if playing:
            r = idle_now(d, tabId=tab_id)
            assert r["result"] in ("vetoed", "frame-playing"), r
        d.switch_to.window(main)
        d.switch_to.frame(0)
        d.execute_script("document.getElementById('v').pause()")
        d.switch_to.default_content()
        d.switch_to.window(d.window_handles[-1])
        r = idle_now(d, tabId=tab_id)
        assert r["result"] == "started", r
        d.switch_to.window(main)
        assert wait(lambda: saver_present(d), 5), "background did not start the saver in the tab"
        d.switch_to.window(d.window_handles[-1])
        active_now(d)
        d.switch_to.window(main)
        assert wait(lambda: not saver_present(d), 5), "active state did not stop the saver"
    finally:
        d.switch_to.window(d.window_handles[-1])
        if d.current_window_handle != main:
            d.close()
        d.switch_to.window(main)


def test_github_graph_renders_real_calendar(start, tmp_path):
    """Network test (uses gh): NIXFOX_NET_TESTS=1 to run. State goes to a temp dir."""
    import json
    import os
    import subprocess
    import sys
    from pathlib import Path

    if os.environ.get("NIXFOX_NET_TESTS") != "1":
        pytest.skip("set NIXFOX_NET_TESTS=1 to run network tests")
    ctl = Path(__file__).resolve().parents[2] / "scripts" / "nixfox_ctl.py"
    env = {**os.environ, "NIXFOX_STATE_DIR": str(tmp_path)}
    try:
        out = subprocess.run([sys.executable, "-B", str(ctl), "github"], capture_output=True, text=True, timeout=30, env=env)
        data = json.loads(out.stdout)
    except Exception:
        pytest.skip("gh unavailable")
    if not data.get("ok"):
        pytest.skip("gh not logged in: " + str(data.get("error")))
    start.execute_script("window.__nfStart.renderGithub(arguments[0])", data)
    assert start.execute_script("return document.querySelectorAll('#gh-graph .gh-cell').length") >= 300
    assert start.execute_script("return document.querySelectorAll('.gh-repos li').length") >= 1
    assert not errs(start), errs(start)


def test_github_cli_rejects_bad_login_and_uses_state_dir(tmp_path):
    import json
    import os
    import subprocess
    import sys
    from pathlib import Path

    ctl = Path(__file__).resolve().parents[2] / "scripts" / "nixfox_ctl.py"
    env = {**os.environ, "NIXFOX_STATE_DIR": str(tmp_path)}
    out = subprocess.run([sys.executable, "-B", str(ctl), "github", "bad;login"], capture_output=True, text=True, timeout=30, env=env)
    data = json.loads(out.stdout)
    assert data["ok"] is False and "invalid" in data["error"]
    # the failure is cached under the isolated state dir, nowhere else
    assert (tmp_path / "github-fail.json").exists()


def test_split_layout_is_default_matrix_over_fetch_github_right(start):
    d = start
    assert d.execute_script("return document.getElementById('panes').dataset.layout") == "split"
    r = d.execute_script("""
      const b = (n) => document.querySelector('[data-pane=' + n + ']').getBoundingClientRect();
      const f = b('fetch'), m = b('matrix'), g = b('github');
      return {
        githubRight: g.left >= m.right - 1 && g.left >= f.right - 1,
        githubFull: Math.abs(g.height - (f.bottom - m.top)) < 3,
        matrixOverFetch: m.bottom <= f.top + 1 && Math.abs(m.left - f.left) < 2,
        equalCols: Math.abs(g.width - m.width) < 3,
      };""")
    assert all(r.values()), r
    # matrix canvas sized to its new box
    cw = d.execute_script("""
      const c = document.getElementById('matrix'); const p = c.getBoundingClientRect();
      return [c.width > 0, Math.abs(c.clientWidth - p.width) < 2];""")
    assert cw == [True, True]


def test_fetch_pane_renders_fastfetch_html_and_rejects_unsafe(start):
    d = start
    # the native nitch readout may land asynchronously and replace our HTML: let it settle first
    wait(lambda: d.execute_script("return document.getElementById('fetch-title').textContent") != "SYS://FETCH", 4)
    ok = d.execute_script("""
      return window.__nfStart.showFastfetch('<span class="ansi-1 bold">LOGO</span>  info &lt;x&gt;\\nrow2');""")
    assert ok is True
    r = d.execute_script("""
      const pre = document.getElementById('fetch-ff');
      return [pre.hidden, getComputedStyle(pre.querySelector('span')).color, pre.textContent.includes('info <x>'),
              getComputedStyle(document.querySelector('.fetch')).display];""")
    assert r[0] is False and r[2] is True and r[3] == "none" and r[1].startswith("rgb("), r
    assert d.execute_script("return window.__nfStart.showFastfetch('<img src=x onerror=1>')") is False
    assert d.execute_script("return window.__nfStart.showFastfetch('<span style=\"color:#f00\">x</span>')") is False
    # colour follows the live theme: changing --nf-error re-colours without reload
    d.execute_script("document.documentElement.style.setProperty('--nf-error', '#00ff00')")
    assert d.execute_script("return getComputedStyle(document.querySelector('#fetch-ff span')).color") == "rgb(0, 255, 0)"
    logo = ('<span class="ansi-4">  _  _ </span>  <span class="ansi-2 bold">user</span>@<span class="ansi-3">host</span>\\n'
            '<span class="ansi-4"> | \\\\| |</span>  <span class="ansi-1">os</span>  nixos\\n'
            '<span class="ansi-4"> |_|\\\\_|</span>  <span class="ansi-5">kernel</span>  6.1')
    d.execute_script("window.__nfStart.showFastfetch(arguments[0])", logo)
    d.save_screenshot("/private/tmp/claude-501/s/316825941831/scratchpad/start3.png")


def _ctl():
    import importlib.util
    import pathlib
    spec = importlib.util.spec_from_file_location(
        "nixfox_ctl_ff", pathlib.Path(__file__).resolve().parents[2] / "scripts" / "nixfox_ctl.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_ansi_to_html_colours_escape_and_cursor_emulation():
    ctl = _ctl()
    html, cols, rows = ctl.ansi_to_html(
        "\x1b[1m\x1b[32mLOGO\x1b[m\n\x1b[38;5;196mR\x1b[38;2;1;2;3mT\x1b[0m <b>&\x1b[?25l")
    assert '<span class="ansi-2 bold">LOGO</span>' in html
    assert 'class="ansi-1"' in html and 'class="ansi-0"' in html and "style=" not in html and "#" not in html
    assert "&lt;b&gt;&amp;" in html and "\x1b" not in html
    assert rows == 2
    # logo drawn first, then cursor up + forward places info beside it
    html, cols, rows = ctl.ansi_to_html("AAAA\nBBBB\x1b[1A\x1b[2Cinfo")
    assert html.split("\n") == ["AAAA  info", "BBBB"], html
    assert (cols, rows) == (10, 2)


def test_fastfetch_native_command_uses_override_and_caches(tmp_path, monkeypatch):
    ctl = _ctl()
    fake = tmp_path / "fastfetch"
    fake.write_text("#!/bin/sh\nprintf '\\033[31m@@\\033[m  host\\n'\n")
    fake.chmod(0o755)
    monkeypatch.setenv("NIXFOX_FASTFETCH_BIN", str(fake))
    monkeypatch.setenv("NIXFOX_STATE_DIR", str(tmp_path / "state"))
    res = ctl.native_handle({"cmd": "fastfetch"})
    assert res["ok"] and "@@" in res["html"] and "ansi-1" in res["html"], res
    fake.write_text("#!/bin/sh\nexit 1\n")
    assert ctl.native_handle({"cmd": "fastfetch"}).get("cached") is True
    monkeypatch.setenv("NIXFOX_FASTFETCH_BIN", str(tmp_path / "missing"))
    assert ctl.native_handle({"cmd": "fastfetch"})["ok"] is False


def test_nitch_native_command_override_and_fastfetch_fallback(tmp_path, monkeypatch):
    ctl = _ctl()
    monkeypatch.setenv("NIXFOX_STATE_DIR", str(tmp_path / "state"))
    fake = tmp_path / "nitch"
    fake.write_text("#!/bin/sh\nprintf '\\033[34m>>\\033[m nitch\\n'\n")
    fake.chmod(0o755)
    monkeypatch.setenv("NIXFOX_NITCH_BIN", str(fake))
    res = ctl.native_handle({"cmd": "nitch"})
    assert res["ok"] and "ansi-4" in res["html"] and "nitch" in res["html"], res
    assert ctl.native_handle({"cmd": "nitch"}).get("cached") is True
    monkeypatch.setenv("NIXFOX_NITCH_BIN", str(tmp_path / "missing"))
    assert ctl.native_handle({"cmd": "nitch"})["ok"] is False


def test_nitch_native_renderer_frame_and_rows(tmp_path, monkeypatch):
    import re as _re
    import unicodedata
    ctl = _ctl()
    info = {"system": "Darwin", "user": "ryu", "host": "mac", "os": "macOS 15.1", "kernel": "Darwin 24.1.0",
            "uptime": "3h 2m", "shell": "fish", "pkgs": 321, "memory": "8000MiB | 16384MiB"}
    text = ctl.nitch_render(info)
    plain = _re.sub(r"\x1b\[[0-9;]*m", "", text)
    frame = [l for l in plain.splitlines() if l[:1] in "╭│╰"]
    assert len(frame) == 11 and len({len(l) for l in frame}) == 1, frame
    for label in ("user", "hname", "distr", "kernel", "uptime", "shell", "pkgs", "memory", "colors"):
        assert any(l.split("│")[1].strip().endswith(label) for l in frame[1:-1]), label
    assert "macOS 15.1" in plain and plain.count("●") == 8
    monkeypatch.setenv("NIXFOX_STATE_DIR", str(tmp_path / "state"))
    monkeypatch.setenv("PATH", "/usr/bin:/bin")
    monkeypatch.delenv("NIXFOX_NITCH_BIN", raising=False)
    res = ctl.nitch_native_html()
    assert res["ok"] and res["tool"] == "nitch-native" and "ansi-" in res["html"]
    assert not _re.search(r'<(?!/?span)', res["html"]) and _re.findall(r'class="([^"]*)"', res["html"])
    assert all(_re.fullmatch(r"ansi-(bg-)?\d+( bold)?", c) for c in _re.findall(r'class="([^"]*)"', res["html"]))
    assert ctl.nitch_native_html().get("cached") is True


def test_start_page_renders_nitch_native(start):
    d = start
    ctl = _ctl()
    html = ctl.ansi_to_html(ctl.nitch_render({"system": "Darwin", "user": "u", "host": "h", "os": "macOS 1",
                                              "kernel": "Darwin 1", "uptime": "1m", "shell": "sh", "pkgs": 1,
                                              "memory": "1MiB | 2MiB"}))[0]
    wait(lambda: d.execute_script("return document.getElementById('fetch-title').textContent") != "SYS://FETCH", 4)
    r = d.execute_script("""
      const ok = window.__nfStart.showFastfetch(arguments[0]);
      const pre = document.getElementById('fetch-ff');
      return [ok, pre.hidden, pre.textContent.includes('colors'), pre.querySelectorAll('.ansi-1').length];""", html)
    assert r[0] is True and r[1] is False and r[2] is True and r[3] > 0, r


START_URL = "moz-extension://{}/start/start.html"


def _booted(d):
    return d.execute_script("return !!document.getElementById('boot-post') && document.getElementById('boot-post').children.length >= 1")


def test_boot_per_window(driver, uuid):
    """New window boots; a second tab in it does not; after closing it another window boots again."""
    d = driver
    d.get(START_URL.format(uuid))
    set_cfg(d, {"boot": {"minMs": 6000}})
    time.sleep(1.3)  # let the page's own boot claim land first
    ext_async(d, "browser.storage.session.remove(['nixfoxBooted','nixfoxBootWindows']).then(() => done(true));")
    home = d.current_window_handle
    try:
        def new_window():
            before = set(d.window_handles)
            wid = ext_async(d, f"browser.windows.create({{url: '{START_URL.format(uuid)}'}}).then(w => done(w.id));")
            h = wait(lambda: set(d.window_handles) - before)
            d.switch_to.window(h.pop())
            return wid
        w1 = new_window()
        assert wait(lambda: _booted(d), 6), "new window did not boot"
        before = set(d.window_handles)
        ext_async(d, f"browser.tabs.create({{url: '{START_URL.format(uuid)}', windowId: {w1}}}).then(t => done(t.id));")
        h = wait(lambda: set(d.window_handles) - before)
        d.switch_to.window(h.pop())
        time.sleep(1.5)
        assert d.execute_script("return document.getElementById('boot-post') === null"), "second tab booted"
        ext_async(d, f"browser.windows.remove({w1}).then(() => done(true));")
        d.switch_to.window(home)
        time.sleep(0.5)
        w2 = new_window()
        assert wait(lambda: _booted(d), 6), "window after a closed one did not boot"
        ext_async(d, f"browser.windows.remove({w2}).then(() => done(true));")
    finally:
        d.switch_to.window(home)
        set_cfg(d, None)
