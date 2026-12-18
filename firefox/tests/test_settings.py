"""Settings page (settings/settings.html): open modes, TUI navigation, live apply,
dotfiles persistence (settings.json), pref allowlist, sender gating and the
native host validator. NIXFOX_DOTFILES / NIXFOX_STATE_DIR point at temp dirs, so
the real ~/dotfiles/firefox/settings.json is never touched."""
import json
import os
import sys
import time
from pathlib import Path

import pytest
from selenium.webdriver import ActionChains
from selenium.webdriver.common.keys import Keys

EXT_ID = "nixfox@ryuzaki.dev"
HERE = Path(__file__).parent
SHOTS = Path(os.environ.get("NIXFOX_SHOTS", "/private/tmp/claude-501/s/316825941831/scratchpad"))

sys.path.insert(0, str(HERE.parent.parent / "scripts"))
import nixfox_ctl as ctl  # noqa: E402


def chrome(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        d.set_script_timeout(20)
        return d.execute_async_script("const done=arguments[arguments.length-1];" + script, *args)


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


def keys(d, *seq, gap=0.06):
    ac = ActionChains(d)
    for i, k in enumerate(seq):
        if i:
            ac.pause(gap)
        ac.send_keys(k)
    ac.perform()
    time.sleep(0.25)


@pytest.fixture(scope="module")
def uuid(nixfox_loaded, driver):
    return chrome(driver, f"""
      done(JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids"))["{EXT_ID}"]);""")


@pytest.fixture(scope="module")
def host_ok(driver, uuid):
    """The native host Firefox resolved knows settingsGet (an installed older
    host may not)."""
    driver.get(f"moz-extension://{uuid}/start/start.html")
    r = ext_async(driver, "browser.runtime.sendNativeMessage('nixfox', {cmd: 'settingsGet'}).then(done, e => done({ok:false,error:String(e)}))")
    return bool(r and r.get("ok"))


def jpath(ext_dotfiles):
    return ext_dotfiles / "firefox" / "settings.json"


def saved(ext_dotfiles):
    try:
        return json.loads(jpath(ext_dotfiles).read_text())
    except (OSError, ValueError):
        return {}


@pytest.fixture(autouse=True)
def clean(driver, uuid, ext_dotfiles):
    yield
    d = driver
    try:
        for h in list(d.window_handles):
            d.switch_to.window(h)
            if d.current_url.startswith(f"moz-extension://{uuid}/settings/") and len(d.window_handles) > 1:
                d.close()
        d.switch_to.window(d.window_handles[0])
    except Exception:
        pass
    d.get(f"moz-extension://{uuid}/start/start.html")
    ext_async(d, """browser.storage.local.remove(['nixfoxSettings', 'nixfoxStart', 'nixfoxTerminal'])
      .then(() => browser.runtime.sendNativeMessage('nixfox', {cmd: 'reset'})).then(() => done(1), () => done(0));""")
    chrome(driver, "Services.prefs.clearUserPref('general.smoothScroll'); done(1);")
    try:
        jpath(ext_dotfiles).unlink()
    except OSError:
        pass


def open_page(d, uuid):
    d.get(f"moz-extension://{uuid}/settings/settings.html")
    assert wait(lambda: d.execute_script("return document.documentElement.getAttribute('data-settings-ready')"), 10)
    return d


def sel_id(d):
    return d.execute_script("var r=document.querySelector('.row.sel');return r&&r.dataset.id")


def cat_name(d):
    return d.execute_script("var r=document.querySelector('.cat.sel');return r&&r.textContent")


def row(d, rid):
    return d.execute_script("return !!document.querySelector('.row[data-id=\"'+arguments[0]+'\"]')", rid)


def focus_row(d, rid):
    """Select a category + row with the mouse."""
    cat = d.execute_script("return NixfoxSettingsSchema.categories.indexOf(NixfoxSettingsSchema.byId[arguments[0]].cat)", rid)
    d.find_element("css selector", f'.cat[data-cat="{cat}"]').click()
    time.sleep(0.2)
    d.find_element("css selector", f'.row[data-id="{rid}"] .lab').click()
    time.sleep(0.2)
    assert sel_id(d) == rid


def stored(d, key):
    return ext_async(d, "browser.storage.local.get(arguments[0]).then(r => done(r[arguments[0]] === undefined ? null : r[arguments[0]]))", key)


def knobs(d):
    return ext_async(d, "browser.runtime.sendMessage({type:'getState'}).then(r => done(r.state.knobs))")


def status_mode(d):
    return d.execute_script("return document.querySelector('#status .mode').textContent.trim()")


# ---------------------------------------------------------------------------
# open modes
# ---------------------------------------------------------------------------

def set_open_as(d, uuid, mode):
    d.get(f"moz-extension://{uuid}/start/start.html")
    ext_async(d, "browser.storage.local.set({nixfoxSettings: {'settings.openAs': arguments[0]}}).then(() => done(1))", mode)


def switch_to_settings(d, uuid, timeout=8):
    def find():
        for h in d.window_handles:
            d.switch_to.window(h)
            if d.current_url.startswith(f"moz-extension://{uuid}/settings/"):
                return True
        return False
    return wait(find, timeout)


def run_ex(d, line):
    return ext_async(d, "browser.runtime.sendMessage({type:'vimCommand', line: arguments[0]}).then(done)", line)


def test_open_as_tab_via_command_bar_and_focus_existing(driver, page, uuid):
    d = driver
    set_open_as(d, uuid, "tab")
    orig = d.current_window_handle
    d = page("inputs.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
    d.execute_script("document.body.tabIndex=-1;document.body.focus()")
    time.sleep(0.4)
    keys(d, ":")
    keys(d, "settings", Keys.ENTER, gap=0.03)
    assert switch_to_settings(d, uuid), "settings tab did not open"
    assert wait(lambda: d.execute_script("return document.documentElement.getAttribute('data-settings-ready')"))
    n = len(d.window_handles)
    # a second :settings focuses the existing page instead of opening another
    d.switch_to.window(orig)
    d.get(f"moz-extension://{uuid}/start/start.html")
    res = run_ex(d, "settings")
    assert res["ok"] and res.get("mode") == "existing", res
    assert len(d.window_handles) == n
    switch_to_settings(d, uuid)
    SHOTS.is_dir() and d.save_screenshot(str(SHOTS / "settings-tab.png"))
    d.close()
    d.switch_to.window(orig)


def test_open_as_float_window(driver, uuid):
    d = driver
    set_open_as(d, uuid, "float")
    orig = d.current_window_handle
    res = run_ex(d, "set")
    assert res["ok"] and res["mode"] == "float", res
    assert switch_to_settings(d, uuid), "float window did not open"
    assert wait(lambda: d.execute_script("return document.documentElement.getAttribute('data-settings-ready')"))
    assert d.execute_script("return window.outerWidth") > 400
    SHOTS.is_dir() and d.save_screenshot(str(SHOTS / "settings-float.png"))
    d.close()
    d.switch_to.window(orig)


def test_open_as_side_tiles_the_page(driver, uuid):
    d = driver
    set_open_as(d, uuid, "side")
    orig = d.current_window_handle
    res = run_ex(d, "settings")
    assert res["ok"] and res["mode"] == "side", res
    assert wait(lambda: chrome(d, "done(!!gBrowser.tabpanels.hasAttribute('data-nixfox-tile'))"))
    assert switch_to_settings(d, uuid)
    chrome(d, "window.__nixfoxTile('only'); done(1)")
    d.close()
    d.switch_to.window(orig)
    assert wait(lambda: not chrome(d, "done(!!gBrowser.tabpanels.hasAttribute('data-nixfox-tile'))"))


# ---------------------------------------------------------------------------
# navigation, search
# ---------------------------------------------------------------------------

def test_keyboard_navigation_and_adjust(driver, uuid):
    d = open_page(driver, uuid)
    assert cat_name(d).startswith("Appearance")
    assert sel_id(d) == "knobs.scanlines"
    keys(d, "j")
    assert sel_id(d) == "knobs.bloom"
    keys(d, "k")
    assert sel_id(d) == "knobs.scanlines"
    before = knobs(d)["scanlines"]
    keys(d, "l")
    assert wait(lambda: knobs(d)["scanlines"] == before + 1), (knobs(d), d.find_element("id", "status-msg").text, sel_id(d))
    keys(d, "h")
    assert wait(lambda: knobs(d)["scanlines"] == before)
    # Tab to the category column, j moves categories, Tab back; Enter toggles a bool
    keys(d, Keys.TAB)
    keys(d, "j")
    assert cat_name(d) == "Fonts"
    keys(d, "k", Keys.TAB)
    keys(d, "j", "j", "j")
    assert sel_id(d) == "knobs.bezel"
    was = knobs(d)["bezel"]
    keys(d, Keys.ENTER)
    assert wait(lambda: knobs(d)["bezel"] == (not was))
    keys(d, " ")
    assert wait(lambda: knobs(d)["bezel"] == was)
    keys(d, "?")
    assert d.execute_script("return !document.getElementById('help').classList.contains('hidden')")
    keys(d, Keys.ESCAPE)
    assert d.execute_script("return document.getElementById('help').classList.contains('hidden')")


def test_search_filters_and_jk_returns_to_normal(driver, uuid):
    d = open_page(driver, uuid)
    keys(d, "/")
    assert status_mode(d) == "INSERT"
    keys(d, "smooth")
    ids = d.execute_script("return [...document.querySelectorAll('.row[data-id]')].map(r => r.dataset.id)")
    assert ids[0] == "firefoxPrefs.general.smoothScroll", ids
    assert len(ids) >= 1
    # r and every other letter reach the filter (the lowercase-r bug)
    inp = d.find_element("id", "search")
    inp.clear()
    inp.click()
    keys(d, "rstuvwxyz")
    assert inp.get_attribute("value") == "rstuvwxyz"
    inp.clear()
    inp.click()
    keys(d, "scan", "j", "k")
    assert wait(lambda: status_mode(d) == "NORMAL")
    assert inp.get_attribute("value") == "scan"
    assert "j" not in inp.get_attribute("value")
    assert d.execute_script("return document.activeElement === document.getElementById('search')") is False
    keys(d, Keys.ESCAPE)  # clears the query
    assert inp.get_attribute("value") == ""
    assert wait(lambda: cat_name(d).startswith("Appearance"))


# ---------------------------------------------------------------------------
# live apply + persistence
# ---------------------------------------------------------------------------

def test_toggle_knob_applies_live_and_persists_then_reset(driver, uuid, ext_dotfiles, host_ok):
    d = open_page(driver, uuid)
    assert d.execute_script("return getComputedStyle(document.documentElement).getPropertyValue('--nf-bezel-w')").strip() == "10px"
    focus_row(d, "knobs.bezel")
    keys(d, Keys.ENTER)
    assert wait(lambda: d.execute_script("return getComputedStyle(document.documentElement).getPropertyValue('--nf-bezel-w')").strip() == "0px")
    assert d.execute_script("return document.querySelector('.row[data-id=\"knobs.bezel\"]').classList.contains('changed')")
    if host_ok:
        assert wait(lambda: saved(ext_dotfiles).get("knobs", {}).get("bezel") is False), saved(ext_dotfiles)
        assert "saved to" in d.find_element("id", "status-msg").text
    keys(d, "R")
    assert wait(lambda: d.execute_script("return getComputedStyle(document.documentElement).getPropertyValue('--nf-bezel-w')").strip() == "10px")
    assert not d.execute_script("return document.querySelector('.row[data-id=\"knobs.bezel\"]').classList.contains('changed')")
    if host_ok:
        assert wait(lambda: "knobs" not in saved(ext_dotfiles)), saved(ext_dotfiles)


def test_slider_mouse_drag_and_keys(driver, uuid, ext_dotfiles, host_ok):
    d = open_page(driver, uuid)
    track = d.find_element("css selector", '.row[data-id="knobs.bloom"] .slider')
    w = track.size["width"]
    ActionChains(d).move_to_element_with_offset(track, -(w // 2) + 3, 0).click_and_hold().move_by_offset(int(w * 0.8), 0).release().perform()
    assert wait(lambda: 70 <= knobs(d)["bloom"] <= 95), knobs(d)
    assert d.execute_script("return document.querySelector('.row[data-id=\"knobs.bloom\"]').classList.contains('sel')")
    if host_ok:
        assert wait(lambda: isinstance(saved(ext_dotfiles).get("knobs", {}).get("bloom"), int))
    v = knobs(d)["bloom"]
    keys(d, "l", "l")
    assert wait(lambda: knobs(d)["bloom"] == min(100, v + 2))


def test_enum_popup_and_list_editor_changes_start_page(driver, uuid, ext_dotfiles, host_ok):
    d = open_page(driver, uuid)
    focus_row(d, "nixfox.start.layout")
    keys(d, Keys.ENTER)
    assert status_mode(d) == "MENU"
    assert d.execute_script("return !document.getElementById('popup').classList.contains('hidden')")
    keys(d, "j", Keys.ENTER)
    assert wait(lambda: (stored(d, "nixfoxStart") or {}).get("layout") == "three-columns"), stored(d, "nixfoxStart")
    # panes list: J reorders, dd deletes, a adds back
    focus_row(d, "nixfox.start.panes")
    keys(d, Keys.ENTER)
    assert status_mode(d) == "LIST"
    keys(d, "J")
    assert wait(lambda: (stored(d, "nixfoxStart") or {}).get("panes") == ["fetch", "matrix", "github"]), stored(d, "nixfoxStart")
    keys(d, "d", "d")
    assert wait(lambda: (stored(d, "nixfoxStart") or {}).get("panes") == ["fetch", "github"]), stored(d, "nixfoxStart")
    keys(d, "a")
    assert status_mode(d) == "MENU"
    keys(d, Keys.ENTER)
    assert wait(lambda: sorted((stored(d, "nixfoxStart") or {}).get("panes") or []) == ["fetch", "github", "matrix"])
    keys(d, "K")
    keys(d, Keys.ESCAPE)
    if host_ok:
        assert wait(lambda: saved(ext_dotfiles).get("nixfox", {}).get("start", {}).get("layout") == "three-columns")
        assert isinstance(saved(ext_dotfiles)["nixfox"]["start"]["panes"], list)
    # the start page honours the new order
    panes = stored(d, "nixfoxStart")["panes"]
    ext_async(d, "browser.storage.session.set({nixfoxBooted: Date.now()}).then(() => done(1))")
    d.get(f"moz-extension://{uuid}/start/start.html")
    assert wait(lambda: d.execute_script("return document.getElementById('panes') && document.getElementById('panes').dataset.layout") == "three-columns")
    slots = d.execute_script("return [...document.querySelectorAll('.pane')].map(p => [p.dataset.pane, p.style.gridArea])")
    assert dict(slots)[panes[0]] == "s1" and dict(slots)[panes[1]] == "s2", (slots, panes)


def test_key_recorder_remaps_leader_and_rejects_conflicts(driver, page, uuid, ext_dotfiles, host_ok):
    set_open_as(driver, uuid, "tab")  # leader x will open the settings page as a tab
    d = open_page(driver, uuid)
    focus_row(d, "keys.leader.settings")
    keys(d, Keys.ENTER)
    assert status_mode(d) == "KEY"
    keys(d, "x")
    assert wait(lambda: (stored(d, "nixfoxSettings") or {}).get("keys.leader.settings") == "x"), stored(d, "nixfoxSettings")
    if host_ok:
        assert wait(lambda: saved(ext_dotfiles).get("keys", {}).get("leader", {}).get("settings") == "x"), saved(ext_dotfiles)
    # conflict: leader e is taken by "x"? no, use an existing key: 'e' (toggle sidebar)
    focus_row(d, "keys.leader.open")
    keys(d, Keys.ENTER, "e")
    assert wait(lambda: d.execute_script("return !!document.querySelector('.row[data-id=\"keys.leader.open\"] .err')"))
    assert (stored(d, "nixfoxSettings") or {}).get("keys.leader.open") is None
    # the new key works on a page: Space x opens settings (already open one is focused)
    orig = d.current_window_handle
    d.get(f"moz-extension://{uuid}/start/start.html")
    d = page("inputs.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
    d.execute_script("document.body.tabIndex=-1;document.body.focus()")
    time.sleep(0.5)
    ActionChains(d).send_keys(" ").pause(0.1).send_keys("x").perform()
    assert switch_to_settings(d, uuid), "Space x did not open settings"
    d.close()
    d.switch_to.window(orig)


def test_firefox_pref_toggle_and_allowlist(driver, uuid):
    d = open_page(driver, uuid)
    start = chrome(d, "done(Services.prefs.getBoolPref('general.smoothScroll', true))")
    focus_row(d, "firefoxPrefs.general.smoothScroll")
    keys(d, Keys.ENTER)
    assert wait(lambda: chrome(d, "done(Services.prefs.getBoolPref('general.smoothScroll', true))") == (not start))
    keys(d, "R")
    assert wait(lambda: chrome(d, "done(Services.prefs.getBoolPref('general.smoothScroll', true))") == True)  # noqa: E712
    # prefSet only takes allowlisted names / types
    bad = ext_async(d, "browser.nixfox.prefSet('browser.cache.disk.enable', false).then(done)")
    assert bad["ok"] is False and "not allowed" in bad["error"]
    bad = ext_async(d, "browser.nixfox.prefSet('general.smoothScroll', 'yes').then(done)")
    assert bad["ok"] is False
    bad = ext_async(d, "browser.nixfox.prefSet('browser.startup.homepage', 'javascript:alert(1)').then(done)")
    assert bad["ok"] is False
    bad = ext_async(d, "browser.nixfox.prefSet('network.cookie.cookieBehavior', 9).then(done)")
    assert bad["ok"] is False
    assert chrome(d, "done(Services.prefs.getPrefType('browser.cache.disk.enable') !== 0 ? Services.prefs.getBoolPref('browser.cache.disk.enable') : null)") in (True, None)
    res = ext_async(d, "browser.runtime.sendMessage({type:'settingsApply', id:'firefoxPrefs.browser.cache.disk.enable', value:false}).then(done)")
    assert res["ok"] is False
    # reset clears the user value (prefClear) instead of writing a default
    focus_row(d, "firefoxPrefs.general.smoothScroll")
    keys(d, Keys.ENTER)
    assert wait(lambda: chrome(d, "done(Services.prefs.prefHasUserValue('general.smoothScroll'))"))
    keys(d, "R")
    assert wait(lambda: not chrome(d, "done(Services.prefs.prefHasUserValue('general.smoothScroll'))"))
    # no multi-homepage smuggling, no non-directory download dir
    for name, val in (("browser.startup.homepage", "https://a|file:///etc/passwd"), ("browser.download.dir", "/nonexistent-dir-xyz")):
        r = ext_async(d, "browser.nixfox.prefSet(arguments[0], arguments[1]).then(done)", name, val)
        assert r["ok"] is False, (name, r)
    d2 = ext_async(d, "browser.nixfox.prefSet('browser.download.dir', '/tmp').then(done)")
    assert d2["ok"] is True, d2
    ext_async(d, "browser.nixfox.prefClear('browser.download.dir').then(done)")


def test_experiment_mutators_refuse_other_extension_pages(driver, uuid):
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    for call in ("prefSet('general.smoothScroll', false)", "prefClear('general.smoothScroll')",
                 "tileDeleteLayout('x')", "setDefaultEngine('DuckDuckGo')"):
        r = ext_async(d, f"browser.nixfox.{call}.then(done)")
        assert r["ok"] is False and "settings page" in r["error"], (call, r)
    assert chrome(d, "done(Services.prefs.prefHasUserValue('general.smoothScroll'))") is False


def test_leader_exact_key_beats_lowercase_fallback(driver, page, uuid):
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    ext_async(d, "browser.storage.local.set({nixfoxSettings: {'keys.leader.sidebar': 't', 'keys.leader.terminal': 'z'}}).then(() => done(1))")
    d = page("inputs.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
    d.execute_script("document.body.tabIndex=-1;document.body.focus()")
    time.sleep(0.8)
    ActionChains(d).send_keys(" ").pause(0.1).send_keys("T").perform()
    d.get(f"moz-extension://{uuid}/start/start.html")
    assert wait(lambda: ext_async(d, "browser.tabs.query({url: browser.runtime.getURL('terminal/*')}).then(t => done(t.length))")), "Space T did not open the terminal tab"
    ext_async(d, "browser.tabs.query({url: browser.runtime.getURL('terminal/*')}).then(ts => browser.tabs.remove(ts.map(t => t.id))).then(() => done(1))")


def test_pinned_option_is_read_only(driver, uuid):
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")
    ext_async(d, "browser.runtime.getBackgroundPage().then(bg => { bg.NIXFOX_SETTINGS.pinned = ['nixfox.font.weight']; done(1); })")
    try:
        d = open_page(d, uuid)
        focus_row(d, "nixfox.font.weight")
        assert "pinned in .nix" in d.find_element("css selector", '.row[data-id="nixfox.font.weight"]').text
        keys(d, "l")
        assert wait(lambda: "pinned in .nix" in d.find_element("id", "status-msg").text)
        assert stored(d, "nixfoxSettings") is None
    finally:
        ext_async(d, "browser.runtime.getBackgroundPage().then(bg => { bg.NIXFOX_SETTINGS.pinned = []; done(1); })")


@pytest.mark.parametrize("width", [600, 770, 1280])
def test_layout_fits_at_widths(driver, uuid, width):
    d = driver
    w = width + 20
    try:
        for _ in range(3):  # outer size != viewport size: converge on the CSS viewport width
            d.set_window_size(w, 760)
            time.sleep(0.3)
            w += width - d.execute_script("return innerWidth")
        d = open_page(d, uuid)
        time.sleep(0.4)
        r = d.execute_script("""
          const q = s => document.querySelector(s);
          const kids = [...q('#top').children].filter(c => c.offsetParent);
          const rows = [...document.querySelectorAll('.row')];
          const cats = [...document.querySelectorAll('.cat > span:first-child')];
          return {
            oneLine: q('#top').offsetHeight <= 2.4 * parseFloat(getComputedStyle(document.body).fontSize),
            iw: innerWidth, ow: rows.filter(x => x.scrollWidth > x.clientWidth + 1).map(x => x.dataset.id + ':' + x.scrollWidth + '/' + x.clientWidth),
            hscroll: [document.documentElement, q('#cats'), q('#rows')].map(e => e.scrollWidth > e.clientWidth + 1),
            rowOver: rows.filter(x => x.scrollWidth > x.clientWidth + 1).length,
            truncated: cats.filter(c => c.scrollWidth > c.clientWidth + 1).map(c => c.textContent),
          };""")
        assert r["oneLine"], r
        assert not any(r["hscroll"]), r
        assert r["rowOver"] == 0, r
        if width >= 770:
            assert not r["truncated"], r
    finally:
        driver.set_window_size(1000, 700)


def test_only_the_settings_page_may_write(driver, uuid, ext_dotfiles):
    d = driver
    d.get(f"moz-extension://{uuid}/start/start.html")  # an extension page, but not settings/
    for msg in ({"type": "settingsApply", "id": "knobs.bezel", "value": False},
                {"type": "settingsReset", "id": "knobs.bezel"},
                {"type": "settingsLoad"}, {"type": "settingsAction", "action": "extensions"},
                {"type": "settingsClose"}):
        res = ext_async(d, "browser.runtime.sendMessage(arguments[0]).then(done)", msg)
        assert res == {"ok": False, "error": "forbidden"}, (msg, res)
    assert knobs(d)["bezel"] is True
    assert not saved(ext_dotfiles)


def test_untrusted_synthetic_events_do_nothing(driver, uuid):
    d = open_page(driver, uuid)
    before = knobs(d)["bezel"]
    focus_row(d, "knobs.bezel")
    d.execute_script("""
      for (const k of ['Enter', ' ', 'l', 'j', 'R', 'q']) {
        document.dispatchEvent(new KeyboardEvent('keydown', {key: k, bubbles: true, cancelable: true}));
      }
      const t = document.querySelector('.row[data-id="knobs.bezel"] .toggle');
      t.dispatchEvent(new MouseEvent('click', {bubbles: true}));
      const s = document.querySelector('.row[data-id="knobs.bloom"] .slider');
      const r = s.getBoundingClientRect();
      s.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, button: 0, clientX: r.left + r.width, clientY: r.top + 3}));
    """)
    time.sleep(0.6)
    assert knobs(d)["bezel"] == before
    assert sel_id(d) == "knobs.bezel"
    assert d.current_url.startswith(f"moz-extension://{uuid}/settings/")


def test_font_override_applies_live(driver, uuid):
    d = open_page(driver, uuid)
    focus_row(d, "nixfox.font.weight")
    keys(d, "l")
    assert wait(lambda: d.execute_script("return getComputedStyle(document.documentElement).getPropertyValue('--nf-font-weight')").strip() == "600")
    # the Firefox chrome itself follows (bufferline, prompt, hints use chrome.css vars)
    assert wait(lambda: chrome(d, "done(getComputedStyle(document.documentElement).getPropertyValue('--nf-font-weight').trim())") == "600")


# ---------------------------------------------------------------------------
# native host validator (no browser)
# ---------------------------------------------------------------------------

@pytest.fixture
def dotfiles(tmp_path, monkeypatch):
    (tmp_path / "flake.nix").write_text("{}\n")
    monkeypatch.setenv("NIXFOX_DOTFILES", str(tmp_path))
    return tmp_path / "firefox" / "settings.json"


def set_(path, value):
    return ctl.native_handle({"cmd": "settingsSet", "path": path, "value": value})


GOOD = {
    "nixfox.terminal.backend": "xterm",
    "nixfox.terminal.position": "bottom",
    "nixfox.terminal.ratio": 0.5,
    "nixfox.terminal.command": "nvim -u NONE",
    "nixfox.font.family": "Fira Code",
    "nixfox.font.weight": 600,
    "nixfox.start.boot.enabled": False,
    "nixfox.start.boot.minMs": 1500,
    "nixfox.start.layout": "top-wide",
    "nixfox.start.panes": ["matrix", "fetch"],
    "nixfox.start.github.enabled": False,
    "nixfox.start.github.user": "octocat",
    "nixfox.start.matrix.speed": 1.5,
    "nixfox.start.matrix.density": 2,
    "nixfox.start.matrix.charset": "binary",
    "nixfox.start.saver.enabled": True,
    "nixfox.start.saver.idleMinutes": 7.5,
    "nixfox.start.saver.scene": "drift",
    "nixfox.passthroughSites": ["*.youtube.com", "docs.google.com"],
    "knobs.scanlines": 20,
    "knobs.bezel": False,
    "knobs.text_tint": 0.55,
    "knobs.ui_font_size": 16,
    "knobs.preset": "overdrive",
    "firefoxPrefs.general.smoothScroll": False,
    "firefoxPrefs.network.cookie.cookieBehavior": 1,
    "firefoxPrefs.browser.startup.homepage": "https://example.org/",
    "firefoxPrefs.browser.download.dir": "/tmp",
    "firefox.defaultEngine": "DuckDuckGo",
    "firefoxPrefs.mousewheel.default.delta_multiplier_y": 200,
    "keys.leader.sidebar": "x",
    "keys.ctrlw.close": "Q",
    "settings.openAs": "bottom",
}


def test_validator_accepts_every_type(dotfiles):
    for path, value in GOOD.items():
        res = set_(path, value)
        assert res["ok"], (path, res)
    data = json.loads(dotfiles.read_text())
    assert data["nixfox"]["start"]["panes"] == ["matrix", "fetch"]
    assert data["knobs"]["preset"] == "overdrive"
    assert data["firefoxPrefs"]["network.cookie.cookieBehavior"] == 1
    assert data["keys"]["leader"]["sidebar"] == "x"
    assert data["settings"]["openAs"] == "bottom"
    text = dotfiles.read_text()
    assert text.endswith("}\n") and text == json.dumps(data, indent=2, sort_keys=True) + "\n"
    flat = ctl.native_handle({"cmd": "settingsGet"})["settings"]
    assert flat["nixfox.font.weight"] == 600


@pytest.mark.parametrize("path,value", [
    ("nixfox.terminal.backend", "kitty"),
    ("nixfox.terminal.ratio", 0.9),
    ("nixfox.terminal.ratio", "0.5"),
    ("nixfox.terminal.command", "nvim; rm -rf /"),
    ("nixfox.terminal.command", "nvim $(id)"),
    ("nixfox.terminal.command", "nvim\n"),
    ("nixfox.terminal.command", "nvim\r"),
    ("nixfox.terminal.command", "nvim\t"),
    ("nixfox.terminal.command", "nvim\x00"),
    ("nixfox.font.family", "Foo\n"),
    ("nixfox.start.github.user", "octo\n"),
    ("nixfox.passthroughSites", ["a.com\n"]),
    ("nixfox.passthroughSites", ["a.com\x00"]),
    ("firefox.defaultEngine", "Google\n"),
    ("firefox.defaultEngine", "bad;name"),
    ("firefoxPrefs.browser.startup.homepage", "https://a|file:///etc/passwd"),
    ("firefoxPrefs.browser.startup.homepage", "about:home\n"),
    ("firefoxPrefs.browser.download.dir", "/nonexistent-dir-xyz"),
    ("firefoxPrefs.browser.download.dir", ""),
    ("nixfox.font.family", 'x"; } body { display:none'),
    ("nixfox.font.family", "a\nb"),
    ("nixfox.font.weight", 950),
    ("nixfox.font.weight", 500.5),
    ("nixfox.start.boot.enabled", "yes"),
    ("nixfox.start.boot.minMs", 0),
    ("nixfox.start.panes", ["fetch", "fetch"]),
    ("nixfox.start.panes", ["fetch", "evil"]),
    ("nixfox.start.panes", "fetch"),
    ("nixfox.start.github.user", "a b"),
    ("nixfox.start.github.user", "x" * 60),
    ("nixfox.start.matrix.speed", 0),
    ("nixfox.start.matrix.speed", float("nan")),
    ("nixfox.start.saver.idleMinutes", 1e9),
    ("nixfox.passthroughSites", ["a.com", "b'; ${evil}"]),
    ("nixfox.passthroughSites", ["x" * 300]),
    ("nixfox.passthroughSites", "a.com"),
    ("knobs.scanlines", 101),
    ("knobs.scanlines", True),
    ("knobs.ui_font_size", 10),
    ("knobs.text_tint", 2),
    ("knobs.preset", "custom"),
    ("theme", "no-such-theme"),
    ("theme", ["retro-orange"]),
    ("firefoxPrefs.general.smoothScroll", 1),
    ("firefoxPrefs.browser.cache.disk.enable", False),
    ("firefoxPrefs.network.cookie.cookieBehavior", 7),
    ("firefoxPrefs.browser.startup.page", 2),
    ("firefoxPrefs.browser.startup.homepage", "javascript:alert(1)"),
    ("firefoxPrefs.browser.startup.homepage", "file:///etc/passwd"),
    ("firefoxPrefs.browser.startup.homepage", "https://a.com/ b"),
    ("firefoxPrefs.browser.download.dir", "relative/dir"),
    ("firefoxPrefs.browser.download.dir", "/tmp/../etc"),
    ("firefoxPrefs.mousewheel.default.delta_multiplier_y", 10),
    ("keys.leader.sidebar", "ab"),
    ("keys.leader.sidebar", " "),
    ("keys.leader.sidebar", "\n"),
    ("keys.leader.nope", "x"),
    ("keys.ctrlw.close", "é"),
    ("settings.openAs", "window"),
    ("nixfox.__proto__", {}),
    ("nixfox.terminal.backend.extra", "x"),
    ("../../etc/passwd", 1),
    ("", 1),
    (None, 1),
])
def test_validator_rejects(dotfiles, path, value):
    res = set_(path, value)
    assert res["ok"] is False, (path, value, res)
    assert not dotfiles.exists()


def test_validator_key_conflicts_reset_and_pruning(dotfiles):
    assert set_("keys.leader.settings", "x")["ok"]
    res = set_("keys.leader.open", "x")  # already used by settings
    assert res["ok"] is False and "already used" in res["error"]
    res = set_("keys.leader.open", "e")  # default of toggle-sidebar
    assert res["ok"] is False
    assert set_("keys.ctrlw.close", "x")["ok"]  # other group: no conflict
    assert set_("theme", "retro-orange")["ok"]
    assert ctl.native_handle({"cmd": "settingsReset", "path": "keys.leader.settings"})["ok"]
    assert ctl.native_handle({"cmd": "settingsReset", "path": "keys.ctrlw.close"})["ok"]
    assert json.loads(dotfiles.read_text()) == {"theme": "retro-orange"}
    assert ctl.native_handle({"cmd": "settingsReset", "path": "theme"})["ok"]
    assert dotfiles.read_text() == "{}\n"
    assert ctl.native_handle({"cmd": "settingsReset", "path": "nope"})["ok"] is False
    # corrupt JSON is reported, never overwritten
    dotfiles.write_text("{nope")
    res = set_("knobs.bloom", 5)
    assert res["ok"] is False and dotfiles.read_text() == "{nope"


def test_native_host_protocol_writes_settings(dotfiles, tmp_path):
    """The real stdio host (what Firefox spawns) handles settingsSet/Get/Reset
    end to end, independent of which host build the browser under test resolved."""
    import struct
    import subprocess
    env = dict(os.environ, NIXFOX_DOTFILES=str(dotfiles.parent.parent), NIXFOX_STATE_DIR=str(tmp_path / "state"))
    proc = subprocess.Popen([sys.executable, "-B", str(HERE.parent.parent / "scripts" / "nixfox_ctl.py"), "native"],
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)

    def call(msg):
        raw = json.dumps(msg).encode()
        proc.stdin.write(struct.pack("@I", len(raw)) + raw)
        proc.stdin.flush()
        n = struct.unpack("@I", proc.stdout.read(4))[0]
        return json.loads(proc.stdout.read(n))

    try:
        assert call({"cmd": "settingsSet", "path": "knobs.bezel", "value": False, "_id": 1})["ok"]
        assert json.loads(dotfiles.read_text()) == {"knobs": {"bezel": False}}
        assert call({"cmd": "settingsGet"})["settings"]["knobs.bezel"] is False
        assert call({"cmd": "settingsSet", "path": "knobs.bezel", "value": "x"})["ok"] is False
        assert call({"cmd": "settingsReset", "path": "knobs.bezel"})["ok"]
        assert dotfiles.read_text() == "{}\n"
    finally:
        proc.stdin.close()
        proc.wait(5)


def test_validator_refuses_a_non_dotfiles_dir(tmp_path, monkeypatch):
    monkeypatch.setenv("NIXFOX_DOTFILES", str(tmp_path))  # no flake.nix
    res = set_("knobs.bloom", 5)
    assert res["ok"] is False and "flake.nix" in res["error"]


def test_schema_mirrors_the_host_table():
    """The page schema and the host table describe the same ids, types and ranges,
    so the page can never offer something the host refuses."""
    import subprocess
    code = ("global.window = global; require(process.argv[1]);"
            "console.log(JSON.stringify(NixfoxSettingsSchema.settings.map(s => ({id: s.id, type: s.type, min: s.min, max: s.max}))))")
    out = subprocess.run(["node", "-e", code, str(HERE.parent / "extension/shared/settings-schema.js")],
                         capture_output=True, text=True, check=True).stdout
    page = {e["id"]: e for e in json.loads(out)}
    page["firefox.defaultEngine"] = page.pop("engine.default")
    persisted = {i for i in page if i.split(".")[0] in ("nixfox", "knobs", "firefoxPrefs", "keys", "settings", "firefox") or i == "theme"}
    assert persisted == set(ctl.SETTINGS_SPEC), (persisted ^ set(ctl.SETTINGS_SPEC))
    for sid, (kind, a, b) in ctl.SETTINGS_SPEC.items():
        if kind in ("int", "float"):
            assert (page[sid]["min"], page[sid]["max"]) == (a, b), sid
    assert {k for k in page if k.startswith("keys.leader.")} == {"keys.leader." + k for k in ctl.LEADER_KEYS}


def bg(d, uuid, msg):
    d.get(f"moz-extension://{uuid}/start/start.html")
    return ext_async(d, "browser.runtime.sendMessage(arguments[0]).then(done, e => done({ok:false,error:String(e)}))", msg)


def test_gui_changes_persist_to_dotfiles(driver, uuid, ext_dotfiles, host_ok):
    if not host_ok:
        pytest.skip("native host lacks settingsSet")
    # a font-size drag (several messages) lands once, debounced
    for px in (15, 16, 17):
        assert bg(driver, uuid, {"type": "setUiFontSize", "size": px})["ok"]
    assert wait(lambda: saved(ext_dotfiles).get("knobs", {}).get("ui_font_size") == 17, 5), saved(ext_dotfiles)
    # glass toggle + level
    assert bg(driver, uuid, {"type": "setTransparency", "enabled": False, "level": 40})["ok"]
    assert wait(lambda: saved(ext_dotfiles).get("knobs", {}).get("transparency") is False, 5), saved(ext_dotfiles)
    assert saved(ext_dotfiles)["knobs"].get("transparency_level") == 40
    # previewing a theme does not persist; committing does
    themes = bg(driver, uuid, {"type": "getThemes"})
    names = [t["name"] for t in (themes.get("themes") or [])]
    assert len(names) > 1, themes
    target = names[1]
    bg(driver, uuid, {"type": "previewTheme", "theme": target})
    time.sleep(1.2)
    assert "theme" not in saved(ext_dotfiles), saved(ext_dotfiles)
    assert bg(driver, uuid, {"type": "runPaletteAction", "action": {"type": "set-theme", "theme": target}})["ok"]
    assert wait(lambda: saved(ext_dotfiles).get("theme") == target, 5), saved(ext_dotfiles)
