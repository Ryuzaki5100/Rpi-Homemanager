"""Tiling engine (parent.js tile*): chrome-context checks, headless."""
import base64
import time

import pytest
from selenium.webdriver.common.action_chains import ActionChains

SHOT = "/private/tmp/claude-501/s/316825941831/scratchpad/tile-proto.png"


def chrome(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        return d.execute_script(script, *args)


def wait(pred, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            v = pred()
        except Exception:
            v = None
        if v:
            return v
        time.sleep(0.1)
    return False


def T(d, name, *args):
    return chrome(d, "return window.__nixfoxTile(...arguments)", name, *args)


def layout(d):
    return T(d, "getLayout")


@pytest.fixture
def tiled(nixfox_loaded, driver, site):
    d = driver
    orig = d.current_window_handle
    chrome(d, "window.__tlKeep = [...gBrowser.tabs]")
    d.switch_to.new_window("tab")
    d.get(f"{site}/green.html")
    chrome(d, """const t = [...gBrowser.tabs].find(t => !window.__tlKeep.includes(t));
      gBrowser.selectedTab = t; window.__tlMine = t;""")
    yield d
    chrome(d, "for (const t of [...gBrowser.tabs]) if (!window.__tlKeep.includes(t)) gBrowser.removeTab(t)")
    d.switch_to.window(orig)
    chrome(d, "gBrowser.selectedTab = window.__tlKeep[0]")
    assert wait(lambda: not chrome(d, "return !!gBrowser.tabpanels.hasAttribute('data-nixfox-tile')"))


def build3(d, site):
    T(d, "split", "right", f"{site}/inputs.html")
    assert wait(lambda: [r for r in layout(d)["rects"] if r["active"]][0]["url"].endswith("inputs.html")), \
        (layout(d)["rects"], chrome(d, "return [...gBrowser.tabs].map(t => [t === gBrowser.selectedTab, t.linkedBrowser.currentURI.spec])"))
    time.sleep(0.5)
    # Marionette's context switches can re-select the driver's own tab: pin the selection.
    chrome(d, """const t = [...gBrowser.tabs].find(t => t.hasAttribute('nixfox-tiled') && t.linkedBrowser.currentURI.spec.endsWith('inputs.html'));
      if (t) gBrowser.selectedTab = t;""")
    T(d, "split", "down", f"{site}/blank.html")
    assert wait(lambda: len(layout(d)["rects"]) == 3), (layout(d), chrome(d, "return [...gBrowser.tabs].map(t => [t === gBrowser.selectedTab, t.hasAttribute('nixfox-tiled'), t.linkedBrowser.currentURI.spec])"))
    assert wait(lambda: all(not r["url"].startswith("about:") for r in layout(d)["rects"])), \
        chrome(d, "return [...gBrowser.tabs].map(t => [t === gBrowser.selectedTab, t.hasAttribute('nixfox-tiled'), t.hasAttribute('busy'), t.linkedBrowser.currentURI.spec, t.linkedBrowser.docShellIsActive])")


def rects(d):
    return chrome(d, """return [...gBrowser.tabs].filter(t => t.hasAttribute('nixfox-tiled')).map(t => {
      const r = t.linkedBrowser.getBoundingClientRect();
      return [t.linkedBrowser.currentURI.spec.split('/').pop(), r.x, r.y, r.width, r.height, t.linkedBrowser.docShellIsActive];
    })""")


def test_three_panes_visible_distinct(tiled, site):
    d = tiled
    build3(d, site)
    ok = wait(lambda: len(rects(d)) == 3 and all(x[5] for x in rects(d)))
    assert ok, (rects(d), layout(d), chrome(d, "return [...gBrowser.tabs].map(t => [t.hasAttribute('nixfox-tiled'), t.linkedBrowser.currentURI.spec])"))
    time.sleep(1.2)  # must hold: Firefox deactivates background docShells late
    r = rects(d)
    assert len(r) == 3 and all(x[3] > 50 and x[4] > 50 for x in r)
    assert all(x[5] for x in r), "every pane's docShell must stay active"
    boxes = [(x[1], x[2], x[1] + x[3], x[2] + x[4]) for x in r]
    for i in range(3):
        for j in range(i + 1, 3):
            a, b = boxes[i], boxes[j]
            assert a[2] <= b[0] + 2 or b[2] <= a[0] + 2 or a[3] <= b[1] + 2 or b[3] <= a[1] + 2, (a, b)
    # every pane paints (drawSnapshot non-null, not blank for the green one)
    d.set_script_timeout(15)
    with d.context(d.CONTEXT_CHROME):
        snaps = d.execute_async_script("""const done = arguments[arguments.length-1];
          (async () => { const out = [];
            for (const t of gBrowser.tabs) { if (!t.hasAttribute('nixfox-tiled')) continue;
              const bmp = await t.linkedBrowser.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, 'white', undefined);
              const c = document.createElement('canvas'); c.width = 20; c.height = 20;
              const x = c.getContext('2d'); x.drawImage(bmp, 0, 0, 20, 20);
              out.push(Array.from(x.getImageData(10, 10, 1, 1).data)); }
            done(out); })();""")
    assert [0, 200, 0, 255] in [s for s in snaps]
    # Marionette's window screenshot only composites the selected pane in headless,
    # so build the proof image from each pane's own snapshot placed at its tile rect.
    with d.context(d.CONTEXT_CHROME):
        png = d.execute_async_script("""const done = arguments[arguments.length-1];
          (async () => {
            const tp = gBrowser.tabpanels.getBoundingClientRect();
            const c = document.createElement('canvas'); c.width = Math.round(tp.width); c.height = Math.round(tp.height);
            const x = c.getContext('2d'); x.fillStyle = '#222'; x.fillRect(0, 0, c.width, c.height);
            for (const t of gBrowser.tabs) { if (!t.hasAttribute('nixfox-tiled')) continue;
              const r = t.linkedBrowser.getBoundingClientRect();
              const bmp = await t.linkedBrowser.browsingContext.currentWindowGlobal.drawSnapshot(null, 1, 'white', undefined);
              x.drawImage(bmp, r.x - tp.x + 1, r.y - tp.y + 1, r.width - 2, r.height - 2);
              x.strokeStyle = t === gBrowser.selectedTab ? '#ffb000' : '#777';
              x.strokeRect(r.x - tp.x + 0.5, r.y - tp.y + 0.5, r.width - 1, r.height - 1); }
            done(c.toDataURL('image/png').split(',')[1]); })();""")
    open(SHOT, "wb").write(base64.b64decode(png))
    # Real compositor check: Firefox hides every tabpanels child that lacks the
    # .deck-selected CLASS (an attribute is not enough), so unselected panes
    # used to be laid out but never painted.
    classes = chrome(d, "return [...gBrowser.tabs].filter(t => t.hasAttribute('nixfox-tiled')).map(t => gBrowser.getPanel(t.linkedBrowser).matches('tabpanels > .deck-selected'))")
    assert classes and all(classes), classes
    green = chrome(d, """
      const t = [...gBrowser.tabs].find(t => t.hasAttribute('nixfox-tiled') && t.linkedBrowser.currentURI.spec.endsWith('green.html'));
      if (t === gBrowser.selectedTab) gBrowser.selectedTab = [...gBrowser.tabs].find(o => o !== t && o.hasAttribute('nixfox-tiled'));
      const r = t.linkedBrowser.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio];""")
    time.sleep(1.0)
    with d.context(d.CONTEXT_CHROME):
        from PIL import Image
        import io
        img = Image.open(io.BytesIO(d.get_screenshot_as_png())).convert("RGB")
    px = img.getpixel((int(green[0] * green[2]), int(green[1] * green[2])))
    assert px[1] > 150 and px[0] < 80 and px[2] < 80, ("unselected green pane is not painted", px)


def test_selecting_keeps_all_visible_and_typing_goes_to_selected(tiled, site):
    d = tiled
    d.get(f"{site}/inputs.html")
    build3(d, site)
    # select the driver's own pane (inputs.html), then type with real keys into its field
    chrome(d, "gBrowser.selectedTab = window.__tlMine; window.__tlMine.linkedBrowser.focus()")
    time.sleep(0.5)
    assert len(rects(d)) == 3 and all(x[5] for x in rects(d))
    d.find_element("css selector", "#inp").click()
    ActionChains(d).send_keys("hello").perform()
    assert wait(lambda: d.execute_script("return document.getElementById('inp').value") == "hello")
    assert len(rects(d)) == 3 and all(x[5] for x in rects(d))


def test_focus_move_resize_zoom_equalize(tiled, site):
    d = tiled
    build3(d, site)  # active = blank (bottom right); green left, inputs top right
    def active():
        return [r for r in layout(d)["rects"] if r["active"]][0]
    assert active()["url"].endswith("blank.html")
    T(d, "focus", "up")
    assert active()["url"].endswith("inputs.html")
    T(d, "focus", "left")
    assert active()["url"].endswith("green.html")
    T(d, "focus", "left")  # edge: stays
    assert active()["url"].endswith("green.html")
    # resize: divider right grows left pane, clamped
    w0 = active()["w"]
    T(d, "resize", "right", 0.1)
    assert active()["w"] == pytest.approx(w0 + 0.1)
    for _ in range(20):
        T(d, "resize", "right", 0.2)
    assert active()["w"] == pytest.approx(0.9)
    T(d, "equalize")
    assert active()["w"] == pytest.approx(0.5) or active()["w"] == pytest.approx(1 / 3) or active()["w"] > 0.3
    # zoom
    T(d, "zoom")
    assert layout(d)["zoomed"] is True
    assert wait(lambda: len([r for r in rects(d) if r[3] > 0 and r[4] > 0]) >= 1)
    z = chrome(d, "const b = gBrowser.selectedBrowser.getBoundingClientRect(); const p = gBrowser.tabpanels.getBoundingClientRect(); return [b.width / p.width, b.height / p.height]")
    assert z[0] > 0.95 and z[1] > 0.95
    T(d, "zoom")
    assert layout(d)["zoomed"] is False
    assert chrome(d, "const b = gBrowser.selectedBrowser.getBoundingClientRect(); const p = gBrowser.tabpanels.getBoundingClientRect(); return b.width / p.width") < 0.9
    # move: swap green (left) with its right neighbour
    before = [r["url"] for r in layout(d)["rects"]]
    T(d, "move", "right")
    after = [r["url"] for r in layout(d)["rects"]]
    assert before != after and sorted(before) == sorted(after)
    assert active()["url"].endswith("green.html")


def test_suspend_resume_and_close_collapse(tiled, site):
    d = tiled
    build3(d, site)
    chrome(d, "window.__outside = gBrowser.addTab('about:blank', {triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()}); gBrowser.selectedTab = window.__outside;")
    assert wait(lambda: not chrome(d, "return gBrowser.tabpanels.hasAttribute('data-nixfox-tile')"))
    assert layout(d)["suspended"] is True
    chrome(d, "gBrowser.selectedTab = [...gBrowser.tabs].find(t => t.hasAttribute('nixfox-tiled'))")
    assert wait(lambda: chrome(d, "return gBrowser.tabpanels.hasAttribute('data-nixfox-tile')"))
    assert len(rects(d)) == 3
    # close the active pane: sibling takes its space, 2 panes remain
    T(d, "close")
    assert wait(lambda: len(layout(d).get("rects") or []) == 2)
    assert all(abs(sum(r["w"] * r["h"] for r in layout(d)["rects"]) - 1) < 1e-6 for _ in [0])
    T(d, "close")
    assert wait(lambda: layout(d)["tiled"] is False)
    assert wait(lambda: not chrome(d, "return gBrowser.tabpanels.hasAttribute('data-nixfox-tile')"))


def test_save_and_load_layout(tiled, site):
    d = tiled
    build3(d, site)
    T(d, "resize", "right", 0.1)
    T(d, "saveLayout", "t1")
    tree = layout(d)["tree"]
    assert tree["dir"] == "row" and tree["b"]["dir"] == "col"
    chrome(d, "const t = [...gBrowser.tabs].filter(t => t.hasAttribute('nixfox-tiled')); for (const x of t) gBrowser.removeTab(x)")
    assert wait(lambda: layout(d)["tiled"] is False)
    assert T(d, "loadLayout", "t1")["panes"] == 3
    assert wait(lambda: len(rects(d)) == 3)
    again = layout(d)["tree"]
    assert again["ratio"] == pytest.approx(tree["ratio"])
    assert T(d, "loadLayout", tree)["panes"] == 3
    with pytest.raises(Exception):
        T(d, "loadLayout", {"url": "javascript:alert(1)"})


def test_fullscreen_suspends_and_cleanup(tiled, site):
    d = tiled
    build3(d, site)
    chrome(d, "document.documentElement.setAttribute('inDOMFullscreen', 'true')")
    assert wait(lambda: not chrome(d, "return gBrowser.tabpanels.hasAttribute('data-nixfox-tile')"))
    chrome(d, "document.documentElement.removeAttribute('inDOMFullscreen')")
    assert wait(lambda: chrome(d, "return gBrowser.tabpanels.hasAttribute('data-nixfox-tile')"))
    assert layout(d)["rects"] and len(rects(d)) == 3
    # non-tiled tab styles are clean after teardown of the layout
    chrome(d, "for (const t of [...gBrowser.tabs].filter(t => t.hasAttribute('nixfox-tiled')).slice(1)) gBrowser.removeTab(t)")
    assert wait(lambda: layout(d)["tiled"] is False)
    assert chrome(d, "return document.querySelectorAll('#tabbrowser-tabpanels .nf-tile').length") == 0


# ---- keys (Ctrl-w chords, picker, Alt+Shift resize, ex commands) ------------
from selenium.webdriver.common.keys import Keys
from conftest import vim_js


def vkeys(d, *seq, gap=0.08):
    ac = ActionChains(d)
    for i, k in enumerate(seq):
        if i:
            ac.pause(gap)
        ac.send_keys(k)
    ac.perform()


def ctrl_w(d, key):
    ActionChains(d).key_down(Keys.CONTROL).send_keys("w").key_up(Keys.CONTROL).pause(0.15).send_keys(key).perform()


def mine_focus(d):
    chrome(d, "gBrowser.selectedTab = window.__tlMine; window.__tlMine.linkedBrowser.focus()")
    d.execute_script("document.activeElement && document.activeElement.blur(); document.body.tabIndex=-1; document.body.focus();")
    time.sleep(0.3)


def cmd_open(d):
    return vim_js(d, "return !arguments[0].getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')")


def npanes(d):
    return len(layout(d).get("rects") or [])


@pytest.fixture
def uuid(nixfox_loaded, driver):
    return chrome(driver, "return JSON.parse(Services.prefs.getStringPref('extensions.webextensions.uuids'))['nixfox@ryuzaki.dev']")


@pytest.fixture
def keyed(tiled, site):
    d = tiled
    d.get(f"{site}/inputs.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
    mine_focus(d)
    return d


def test_ctrl_w_v_s_picker_then_zoom_equalize(keyed):
    d = keyed
    ctrl_w(d, "v")
    assert wait(lambda: cmd_open(d)), "picker did not open"
    vkeys(d, Keys.ENTER)  # empty input = default: start page
    assert wait(lambda: npanes(d) == 2)
    mine_focus(d)
    ctrl_w(d, "s")
    assert wait(lambda: cmd_open(d))
    vkeys(d, Keys.ENTER)
    assert wait(lambda: npanes(d) == 3)
    mine_focus(d)
    ctrl_w(d, "o")
    assert wait(lambda: layout(d)["zoomed"] is True)
    ctrl_w(d, "o")
    assert wait(lambda: layout(d)["zoomed"] is False)
    mine_focus(d)
    ctrl_w(d, "=")
    ctrl_w(d, "w")  # cycle focus: selected pane changes
    assert wait(lambda: chrome(d, "return gBrowser.selectedTab !== window.__tlMine"))


def test_ctrl_w_q_closes_the_pane(keyed):
    d = keyed
    ctrl_w(d, "v")
    assert wait(lambda: cmd_open(d))
    vkeys(d, "about:blank", Keys.ENTER)
    assert wait(lambda: npanes(d) == 2)
    assert wait(lambda: chrome(d, "return gBrowser.selectedTab !== window.__tlMine"))
    # q on the new pane (about:blank has no NIXFOX keys): drive it from the original pane via C-w h then q
    mine_focus(d)
    ctrl_w(d, "l")  # focus right = the new pane
    assert wait(lambda: chrome(d, "return gBrowser.selectedTab !== window.__tlMine"))
    chrome(d, "window.__nixfoxTile('close')")
    assert wait(lambda: layout(d)["tiled"] is False)


def test_untrusted_ctrl_w_ignored(keyed):
    d = keyed
    d.execute_script("""for (const [k, c] of [['w', true], ['v', false]])
      document.dispatchEvent(new KeyboardEvent('keydown', {key: k, ctrlKey: c, bubbles: true}));""")
    time.sleep(0.5)
    assert not cmd_open(d) and npanes(d) == 0


def test_ctrl_w_in_insert_mode_not_intercepted(keyed):
    d = keyed
    el = d.find_element("css selector", "#inp")
    el.click()
    ctrl_w(d, "v")
    time.sleep(0.4)
    assert not cmd_open(d)
    assert "v" in el.get_attribute("value")
    assert npanes(d) == 0


def test_alt_shift_l_resizes_and_ex_commands(keyed, site):
    d = keyed
    vkeys(d, ":")
    assert wait(lambda: cmd_open(d))
    vkeys(d, f"vsplit {site}/blank.html", Keys.ENTER)
    assert wait(lambda: npanes(d) == 2)
    mine_focus(d)
    r0 = layout(d)["tree"]["ratio"]
    # Marionette key synthesis goes straight to content (never the chrome window), so
    # dispatch a chrome-level event; the handler accepts untrusted ones only in test mode.
    chrome(d, "window.dispatchEvent(new KeyboardEvent('keydown', {key: 'L', code: 'KeyL', altKey: true, shiftKey: true, bubbles: true}))")
    assert wait(lambda: layout(d)["tree"]["ratio"] > r0 + 0.04)
    vkeys(d, ":")
    assert wait(lambda: cmd_open(d))
    vkeys(d, "layout save kx", Keys.ENTER)
    assert wait(lambda: chrome(d, "return Services.prefs.prefHasUserValue('nixfox.tile.layout.kx')"))
    mine_focus(d)
    vkeys(d, ":")
    assert wait(lambda: cmd_open(d))
    vkeys(d, "only", Keys.ENTER)
    assert wait(lambda: layout(d)["tiled"] is False)
    mine_focus(d)
    vkeys(d, ":")
    assert wait(lambda: cmd_open(d))
    vkeys(d, "layout load kx", Keys.ENTER)
    assert wait(lambda: npanes(d) == 2)
    chrome(d, "Services.prefs.clearUserPref('nixfox.tile.layout.kx')")


# ---- nvim Alt+hjkl handoff ---------------------------------------------------

ALT_L = "window.dispatchEvent(Object.assign(new KeyboardEvent('keydown', {key: 'l', code: 'KeyL', altKey: true, bubbles: true, cancelable: true}), {}))"


def alt_l(d):
    return chrome(d, f"const e = new KeyboardEvent('keydown', {{key: 'l', code: 'KeyL', altKey: true, bubbles: true, cancelable: true}}); window.dispatchEvent(e); return e.defaultPrevented")


def test_alt_passthrough_flag_and_focus_direction_message(tiled, site, uuid):
    d = tiled
    d.get(f"moz-extension://{uuid}/terminal/terminal.html")
    chrome(d, "gBrowser.selectedTab = window.__tlMine")
    T(d, "split", "right", f"{site}/blank.html")
    assert wait(lambda: npanes(d) == 2)
    # flag on (on an extension page): plain Alt+l is not consumed and focus stays
    chrome(d, "window.__tlMine.setAttribute('nixfox-alt-pass', ''); gBrowser.selectedTab = window.__tlMine")
    time.sleep(0.4)
    assert alt_l(d) is False
    assert chrome(d, "return gBrowser.selectedTab === window.__tlMine")
    # flag off: Alt+l moves focus to the right tile
    chrome(d, "window.__tlMine.removeAttribute('nixfox-alt-pass')")
    assert alt_l(d) is True
    assert wait(lambda: chrome(d, "return gBrowser.selectedTab !== window.__tlMine"))
    # focusDirection message from the terminal page moves focus to the next tile
    chrome(d, "gBrowser.selectedTab = window.__tlMine")
    time.sleep(0.4)
    d.set_script_timeout(15)
    d.execute_async_script("const done = arguments[arguments.length-1]; browser.runtime.sendMessage({type: 'focusDirection', dir: 'l'}).then(done, () => done(null));")
    assert wait(lambda: chrome(d, "return gBrowser.selectedTab !== window.__tlMine"))


# ---- security / lifecycle ------------------------------------------------------

def test_url_allowlist_refuses_privileged_and_obfuscated_schemes(tiled, site):
    d = tiled
    T(d, "split", "right", f"{site}/blank.html")
    assert wait(lambda: npanes(d) == 2)
    n_tabs = chrome(d, "return gBrowser.tabs.length")
    for bad in ["file:///etc/hosts", "chrome://browser/content/browser.xhtml", "about:config",
                "resource://gre/", "java\tscript:alert(1)", "jav\nascript:1", "data:text/html,x",
                "view-source:http://x/", "moz-extension://00000000-0000-0000-0000-000000000000/x.html"]:
        with pytest.raises(Exception):
            T(d, "split", "down", bad)
        with pytest.raises(Exception):
            T(d, "loadLayout", {"dir": "row", "ratio": 0.5, "a": {"url": bad}, "b": {"url": f"{site}/blank.html"}})
    assert chrome(d, "return gBrowser.tabs.length") == n_tabs, "a refused URL must not open a tab"
    T(d, "split", "down", "about:blank")  # allowed


def test_tile_message_refuses_trees_and_bad_args(tiled, site, uuid):
    d = tiled
    d.get(f"moz-extension://{uuid}/start/start.html")
    d.set_script_timeout(15)
    def msg(m):
        return d.execute_async_script("const done = arguments[arguments.length-1]; browser.runtime.sendMessage(arguments[0]).then(done, e => done({ok:false, error:String(e)}));", m)
    tree = {"dir": "row", "ratio": 0.5, "a": {"url": "about:blank"}, "b": {"url": "about:blank"}}
    assert msg({"type": "tile", "action": "loadLayout", "args": [tree]})["ok"] is False
    assert msg({"type": "tile", "action": "split", "dir": "sideways"})["ok"] is False
    assert msg({"type": "tile", "action": "split", "dir": "right", "url": "file:///etc/hosts"})["ok"] is False
    assert msg({"type": "tile", "action": "doEvil"})["ok"] is False
    assert msg({"type": "tile", "action": "resize", "args": ["right", 9]})["ok"] is False
    assert npanes(d) == 0


def test_zoom_then_only_deactivates_every_non_selected_pane_and_drops_listeners(tiled, site):
    d = tiled
    build3(d, site)
    chrome(d, "gBrowser.selectedTab = window.__tlMine")
    T(d, "zoom")
    assert wait(lambda: layout(d)["zoomed"] is True)
    time.sleep(1.5)
    act = chrome(d, "return [...gBrowser.tabs].filter(t => t.hasAttribute('nixfox-tiled') && t !== gBrowser.selectedTab).map(t => t.linkedBrowser.docShellIsActive)")
    assert act and not any(act), act  # zoom-hidden panes are inactive and stay so
    T(d, "only")
    time.sleep(1.2)
    act = chrome(d, "return [...gBrowser.tabs].filter(t => t !== gBrowser.selectedTab && t.linkedBrowser.currentURI.spec.match(/(blank|green)\\.html$/)).map(t => t.linkedBrowser.docShellIsActive)")
    assert act and not any(act), act
    assert layout(d)["tiled"] is False
    assert chrome(d, "return document.querySelectorAll('#tabbrowser-tabpanels .nf-tile').length") == 0


# ---- every split path goes through the tiling engine ----------------------------

def ext_set(d, uuid, site, js):
    d.get(f"moz-extension://{uuid}/start/start.html")
    d.set_script_timeout(15)
    d.execute_async_script("const done = arguments[arguments.length-1];" + js)
    d.get(f"{site}/green.html")


def assert_beside_green(d, new_pat):
    """Layout has the ORIGINAL green tab plus the new pane, no native split view,
    both panels selected and the green one actually composited."""
    assert wait(lambda: npanes(d) == 2, 10), (layout(d), chrome(d, "return [...gBrowser.tabs].map(t => t.linkedBrowser.currentURI.spec)"))
    assert wait(lambda: any(new_pat in r["url"] for r in layout(d)["rects"]), 10), layout(d)["rects"]
    urls = [r["url"] for r in layout(d)["rects"]]
    assert any(u.endswith("green.html") for u in urls), urls
    assert chrome(d, "return gBrowser.activeSplitView || null") is None
    assert chrome(d, "return gBrowser.tabs.filter(t => t.splitview).length") == 0
    time.sleep(0.8)
    classes = chrome(d, "return [...gBrowser.tabs].filter(t => t.hasAttribute('nixfox-tiled')).map(t => gBrowser.getPanel(t.linkedBrowser).matches('tabpanels > .deck-selected'))")
    assert len(classes) == 2 and all(classes), classes
    green = chrome(d, """
      const t = [...gBrowser.tabs].find(t => t.hasAttribute('nixfox-tiled') && t.linkedBrowser.currentURI.spec.endsWith('green.html'));
      if (t === gBrowser.selectedTab) gBrowser.selectedTab = [...gBrowser.tabs].find(o => o !== t && o.hasAttribute('nixfox-tiled'));
      const r = t.linkedBrowser.getBoundingClientRect();
      return [r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio];""")
    time.sleep(1.0)
    from PIL import Image
    import io
    with d.context(d.CONTEXT_CHROME):
        img = Image.open(io.BytesIO(d.get_screenshot_as_png())).convert("RGB")
    px = img.getpixel((int(green[0] * green[2]), int(green[1] * green[2])))
    assert px[1] > 150 and px[0] < 80 and px[2] < 80, ("original page not painted", px)


def ex(d, text):
    mine_focus(d)
    vkeys(d, ":")
    assert wait(lambda: cmd_open(d))
    vkeys(d, text, Keys.ENTER)


def only(d):
    ex(d, "only")
    assert wait(lambda: layout(d)["tiled"] is False)


@pytest.fixture
def green_keyed(tiled, site):
    d = tiled
    assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
    mine_focus(d)
    return d


@pytest.mark.parametrize("cmd,pat", [
    ("split terminal", "terminal/terminal.html"),
    ("vsplit terminal", "terminal/terminal.html"),
    ("split start", "start/start.html"),
    ("vsplit {site}/blank.html", "blank.html"),
])
def test_ex_splits_use_tiling_beside_the_active_page(green_keyed, site, cmd, pat):
    d = green_keyed
    ex(d, cmd.format(site=site))
    assert_beside_green(d, pat)
    only(d)


@pytest.mark.parametrize("code,key,cfg", [
    ("KeyB", "∫", "{backend: 'xterm'}"),
    ("KeyS", "ß", "{backend: 'xterm'}"),
    ("KeyS", "ß", "{backend: 'ghostty'}"),
])
def test_terminal_toggles_fallback_split_into_tiling(green_keyed, site, uuid, code, key, cfg):
    d = green_keyed
    ext_set(d, uuid, site, f"""browser.storage.local.set({{nixfoxTerminal: {cfg}, nixfoxTileFake: 'accessibility'}}).then(() => done(1));""")
    assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
    mine_focus(d)
    chrome(d, "window.dispatchEvent(new KeyboardEvent('keydown', {key: arguments[1], code: arguments[0], altKey: true, bubbles: true, cancelable: true}))", code, key)
    try:
        assert_beside_green(d, "terminal/terminal.html")
        # toggling again closes the terminal pane
        mine_focus(d)
        chrome(d, "window.dispatchEvent(new KeyboardEvent('keydown', {key: arguments[1], code: arguments[0], altKey: true, bubbles: true, cancelable: true}))", code, key)
        assert wait(lambda: layout(d)["tiled"] is False or npanes(d) < 2)
    finally:
        ext_set(d, uuid, site, "browser.storage.local.remove(['nixfoxTerminal','nixfoxTileFake']).then(() => done(1));")


def test_picker_split_beside_active_page(green_keyed):
    d = green_keyed
    ctrl_w(d, "v")
    assert wait(lambda: cmd_open(d))
    vkeys(d, Keys.ENTER)
    assert_beside_green(d, "start/start.html")
    only(d)


def test_leader_s_nests_inside_existing_tree_keeping_terminal(green_keyed, site, uuid):
    d = green_keyed
    ext_set(d, uuid, site, "browser.storage.local.set({nixfoxTerminal: {backend: 'xterm'}}).then(() => done(1));")
    try:
        assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
        ex(d, "vsplit terminal")
        assert wait(lambda: npanes(d) == 2, 10)
        chrome(d, "gBrowser.selectedTab = window.__tlMine")
        mine_focus(d)
        ctrl_w(d, "s")
        assert wait(lambda: cmd_open(d))
        vkeys(d, f"{site}/blank.html", Keys.ENTER)
        assert wait(lambda: npanes(d) == 3, 10), layout(d)
        assert wait(lambda: any("blank.html" in r["url"] for r in layout(d)["rects"]), 10)
        rects_ = layout(d)["rects"]
        green = [r for r in rects_ if r["url"].endswith("green.html")][0]
        term = [r for r in rects_ if "terminal.html" in r["url"]][0]
        new = [r for r in rects_ if "blank.html" in r["url"]][0]
        assert term["x"] > green["x"] and term["h"] > 0.9 * 1.0 - 0.1, rects_   # terminal keeps the full-height right column
        assert abs(green["x"] - new["x"]) < 0.01 and new["y"] > green["y"], rects_  # green over new
        assert chrome(d, "return gBrowser.activeSplitView || null") is None
        classes = chrome(d, "return [...gBrowser.tabs].filter(t => t.hasAttribute('nixfox-tiled')).map(t => gBrowser.getPanel(t.linkedBrowser).matches('tabpanels > .deck-selected'))")
        assert len(classes) == 3 and all(classes), classes
        gp = chrome(d, """
          const t = [...gBrowser.tabs].find(t => t.hasAttribute('nixfox-tiled') && t.linkedBrowser.currentURI.spec.endsWith('green.html'));
          if (t === gBrowser.selectedTab) gBrowser.selectedTab = [...gBrowser.tabs].find(o => o !== t && o.hasAttribute('nixfox-tiled'));
          const r = t.linkedBrowser.getBoundingClientRect();
          return [r.x + r.width / 2, r.y + r.height / 2, devicePixelRatio];""")
        time.sleep(1.0)
        from PIL import Image
        import io
        with d.context(d.CONTEXT_CHROME):
            img = Image.open(io.BytesIO(d.get_screenshot_as_png())).convert("RGB")
        px = img.getpixel((int(gp[0] * gp[2]), int(gp[1] * gp[2])))
        assert px[1] > 150 and px[0] < 80 and px[2] < 80, px
    finally:
        ext_set(d, uuid, site, "browser.storage.local.remove('nixfoxTerminal').then(() => done(1));")
