"""Extension manager (palette view + AMO client + dotfiles recording).

Network-free: the background's AMO base is switched to the fixture server via
the `nixfoxAmoBase` storage hook (honoured only for http://127.0.0.1:<port>/),
which also serves a real unsigned XPI. NIXFOX_DOTFILES points the native host
at a temp dir, so the real ~/dotfiles/firefox/extensions.json is never touched.
"""
import base64
import io
import json
import os
import sys
import time
from pathlib import Path

import pytest
from PIL import Image
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from conftest import TEST_ADDON_ID

EXT_ID = "nixfox@ryuzaki.dev"
HERE = Path(__file__).parent
SHOTS = Path(os.environ.get("NIXFOX_SHOTS", "/private/tmp/claude-501/s/316825941831/scratchpad"))
VIEW = "#nixfox-overlay-root [data-nf-ext]"

sys.path.insert(0, str(HERE.parent.parent / "scripts"))
import nixfox_ctl as ctl  # noqa: E402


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


def chrome(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        d.set_script_timeout(20)
        return d.execute_async_script("const done=arguments[arguments.length-1];" + script, *args)


def ext_async(d, js, *args):
    d.set_script_timeout(20)
    return d.execute_async_script("const done=arguments[arguments.length-1];" + js, *args)


def keys(d, *seq, gap=0.05):
    ac = ActionChains(d)
    for i, k in enumerate(seq):
        if i:
            ac.pause(gap)
        ac.send_keys(k)
    ac.perform()


@pytest.fixture(scope="module")
def uuid(nixfox_loaded, driver):
    return chrome(driver, f"""
      done(JSON.parse(Services.prefs.getStringPref("extensions.webextensions.uuids"))["{EXT_ID}"]);""")


@pytest.fixture(scope="module")
def amo(driver, uuid, amo_mock):
    """Point the background at the mock AMO; clean up the test add-on after."""
    driver.get(f"moz-extension://{uuid}/start/start.html")
    ext_async(driver, "browser.storage.local.set({nixfoxAmoBase: arguments[0]}).then(done)", amo_mock["base"])
    yield amo_mock
    driver.get(f"moz-extension://{uuid}/start/start.html")
    ext_async(driver, "browser.storage.local.remove('nixfoxAmoBase').then(done)")
    uninstall_direct(driver, TEST_ADDON_ID)


@pytest.fixture(scope="module")
def native_ext(driver, uuid):
    """True when the native host Firefox resolved knows extList. On macOS the
    host manifest dir cannot be redirected for a test run, so until
    home-manager switch installs this tree's nixfox-ctl the registered (older)
    host is used and the dotfiles-recording assertions are skipped."""
    driver.get(f"moz-extension://{uuid}/start/start.html")
    r = ext_async(driver, "browser.runtime.sendNativeMessage('nixfox', {cmd: 'extList'}).then(done, e => done({ok:false,error:String(e)}))")
    return bool(r and r.get("ok"))


def uninstall_direct(d, aid):
    chrome(d, """
      const {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      AddonManager.getAddonByID(arguments[0]).then(a => a ? a.uninstall() : null).then(() => done(true));""", aid)


def addon_state(d, aid):
    """None if absent, else {'disabled': bool}."""
    return chrome(d, """
      const {AddonManager} = ChromeUtils.importESModule("resource://gre/modules/AddonManager.sys.mjs");
      AddonManager.getAddonByID(arguments[0]).then(a => done(a ? {disabled: a.userDisabled} : null));""", aid)


def mgmt_all(d, uuid):
    """browser.management.getAll() ids, read from a scratch extension tab."""
    keep = d.current_window_handle
    d.switch_to.new_window("tab")
    try:
        d.get(f"moz-extension://{uuid}/start/start.html")
        return ext_async(d, "browser.management.getAll().then(a => done(a.map(x => [x.id, x.enabled])))")
    finally:
        d.close()
        d.switch_to.window(keep)


def dotfile_entries(root):
    return json.loads((Path(root) / "firefox" / "extensions.json").read_text())


# ---- view helpers ----------------------------------------------------------

def view_open(d):
    return d.execute_script(
        "var v=document.querySelector(arguments[0]);return !!v&&!v.classList.contains('nf-hidden')", VIEW)


def view_mode(d):
    return d.execute_script("var v=document.querySelector(arguments[0]);return v&&v.getAttribute('data-mode')", VIEW)


def view_tab(d):
    return d.execute_script("var v=document.querySelector(arguments[0]);return v&&v.getAttribute('data-tab')", VIEW)


def rows(d):
    return d.execute_script(
        "return Array.from(document.querySelectorAll(arguments[0]+' .nf-ext-row')).map(r=>r.textContent)", VIEW)


def selected(d):
    return d.execute_script(
        "var r=document.querySelector(arguments[0]+' .nf-ext-selected');"
        "return r?Number(r.getAttribute('data-nf-ext-index')):-1", VIEW)


def detail(d):
    return d.execute_script("return document.querySelector(arguments[0]+' .nf-ext-detail').textContent", VIEW)


def msg(d):
    return d.execute_script("return document.querySelector(arguments[0]+' .nf-ext-msg').textContent", VIEW)


def open_view(d, site):
    d.get(f"{site}/blank.html")
    d.execute_script("document.activeElement&&document.activeElement.blur();document.body.tabIndex=-1;document.body.focus();")
    time.sleep(0.3)
    ActionChains(d).key_down(Keys.CONTROL).send_keys("p").key_up(Keys.CONTROL).perform()
    inp = wait(lambda: d.find_element(By.CSS_SELECTOR, "#nixfox-overlay-root .nf-palette input"))
    assert inp and wait(lambda: inp.is_displayed()), "palette did not open"
    inp.send_keys("Extensions: manage")
    time.sleep(0.5)
    # SEARCH rows sort first: walk down to the "Extensions: manage" row.
    labels = d.execute_script(
        "return Array.from(document.querySelectorAll('#nixfox-overlay-root .nf-row')).map(r=>r.textContent)")
    idx = next(i for i, t in enumerate(labels) if t.lstrip(" ▸").startswith("GUIExtensions: manage") or "Extensions: manage" in t and "Search" not in t and "TAB" not in t)
    for _ in range(idx):
        inp.send_keys(Keys.ARROW_DOWN)
    inp.send_keys(Keys.ENTER)
    assert wait(lambda: view_open(d), 6), "extension view did not open from the palette entry"


def close_view(d):
    if view_open(d):
        d.execute_script(
            "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));")
        wait(lambda: not view_open(d), 3)


@pytest.fixture
def view(driver, site, amo):
    open_view(driver, site)
    yield driver
    close_view(driver)


def to_search(d, query):
    keys(d, Keys.TAB)
    assert wait(lambda: view_tab(d) == "search")
    d.find_element(By.CSS_SELECTOR, VIEW + " input").send_keys(query)


# ---- tests -------------------------------------------------------------------

def test_open_modes_and_close(view):
    d = view
    assert view_tab(d) == "installed"
    assert view_mode(d) == "insert"
    keys(d, "j", "k")  # jk chord leaves insert
    assert wait(lambda: view_mode(d) == "normal"), view_mode(d)
    assert d.find_element(By.CSS_SELECTOR, VIEW + " input").get_attribute("value") == ""
    keys(d, "]")  # normal-mode tab switch
    assert wait(lambda: view_tab(d) == "search")
    keys(d, "[")
    assert wait(lambda: view_tab(d) == "installed")
    keys(d, "/")
    assert wait(lambda: view_mode(d) == "insert")
    keys(d, Keys.ESCAPE)
    assert wait(lambda: not view_open(d)), "Esc did not close the view"


def test_ex_command_opens_view(driver, site, amo):
    d = driver
    d.get(f"{site}/blank.html")
    d.execute_script("document.activeElement&&document.activeElement.blur();document.body.tabIndex=-1;document.body.focus();")
    time.sleep(0.3)
    keys(d, ":", "e", "x", "t", Keys.ENTER, gap=0.1)
    try:
        assert wait(lambda: view_open(d), 6), ":ext did not open the extension view"
    finally:
        close_view(d)


def test_search_detail_reviews_and_navigation(view, amo):
    d = view
    before = len(amo["hits"])
    to_search(d, "test evil")
    assert wait(lambda: len(rows(d)) == 2, 6), rows(d)  # debounced search rendered both mock results
    r = rows(d)
    assert "NF Test Addon" in r[0] and "12.3k users" in r[0], r
    assert wait(lambda: "Test Author" in detail(d) and "review body 0" in detail(d), 6), detail(d)
    text = detail(d)
    assert "★★★★★" in text and "4.5" in text and "storage" in text and "example.com" in text, text
    assert d.execute_script(
        "return document.querySelectorAll(arguments[0]+' .nf-ext-review').length", VIEW) == 5, "last 5 reviews"
    # normal mode: j/k move the selection, wrap-free two-item list
    keys(d, "j", "k")
    assert wait(lambda: view_mode(d) == "normal")
    assert selected(d) == 0
    keys(d, "j")
    assert wait(lambda: selected(d) == 1)
    keys(d, "k")
    assert wait(lambda: selected(d) == 0)
    keys(d, "?")
    assert wait(lambda: "dd" in detail(d) and "remove" in detail(d))
    searches = [h for h in amo["hits"][before:] if "/addons/search/" in h]
    assert len(searches) == 1, searches  # debounce coalesced the keystrokes
    shot = SHOTS / "ext.png"
    if SHOTS.is_dir():
        keys(d, "?")
        time.sleep(0.8)
        Image.open(io.BytesIO(d.get_screenshot_as_png())).save(shot)
    # cached: same query again must not hit the mock a second time
    keys(d, "/")
    d.find_element(By.CSS_SELECTOR, VIEW + " input").send_keys("x")
    d.find_element(By.CSS_SELECTOR, VIEW + " input").send_keys(Keys.BACKSPACE)
    time.sleep(0.8)
    searches = [h for h in amo["hits"][before:] if "/addons/search/" in h]
    assert len(searches) == 1, searches  # "evilx" was debounced away; "test evil" again is cached


def test_install_toggle_remove_flow(view, amo, ext_dotfiles, uuid, driver, native_ext):
    d = view
    json_path = Path(ext_dotfiles) / "firefox" / "extensions.json"
    assert dotfile_entries(ext_dotfiles) == []
    to_search(d, "test")
    assert wait(lambda: any("NF Test Addon" in x for x in rows(d)), 6)
    keys(d, "j", "k")
    assert wait(lambda: view_mode(d) == "normal")
    # confirm prompt; n cancels
    keys(d, Keys.ENTER)
    assert wait(lambda: msg(d) == "install NF Test Addon? y/n"), msg(d)
    keys(d, "n")
    time.sleep(0.8)
    assert addon_state(d, TEST_ADDON_ID) is None
    # confirm with y
    keys(d, "i")
    assert wait(lambda: msg(d) == "install NF Test Addon? y/n")
    keys(d, "y")
    assert wait(lambda: addon_state(d, TEST_ADDON_ID), 20), "add-on not installed"
    if native_ext:
        assert wait(lambda: "recorded in ~/dotfiles/firefox/extensions.json" in msg(d), 10), msg(d)
        assert "commit & home-manager switch" in msg(d)
        ents = dotfile_entries(ext_dotfiles)
        assert len(ents) == 1, ents
        e = ents[0]
        sri = "sha256-" + base64.b64encode(bytes.fromhex(amo["sha256_hex"])).decode()
        assert e["id"] == TEST_ADDON_ID and e["slug"] == "nf-test" and e["name"] == "NF Test Addon", e
        assert e["sha256"] == sri and e["url"].endswith("/xpi/nf-test.xpi"), e
        assert json_path.read_text().endswith("]\n")
    else:
        assert wait(lambda: "NOT recorded in dotfiles" in msg(d), 10), msg(d)
    assert [i for i, en in mgmt_all(d, uuid) if i == TEST_ADDON_ID] == [TEST_ADDON_ID]

    # installed tab: entry with the dotfiles marker; e toggles enable
    keys(d, "[")
    assert wait(lambda: view_tab(d) == "installed")
    marker = "● in dotfiles" if native_ext else "○ not in dotfiles"
    assert wait(lambda: any("NF Test Addon" in x and marker in x for x in rows(d)), 6), rows(d)
    idx = next(i for i, x in enumerate(rows(d)) if "NF Test Addon" in x)
    d.execute_script("document.querySelectorAll(arguments[0]+' .nf-ext-row')[arguments[1]]"
                     ".dispatchEvent(new MouseEvent('mousedown',{bubbles:true,cancelable:true}))", VIEW, idx)
    assert wait(lambda: selected(d) == idx)
    keys(d, "e")
    assert wait(lambda: (addon_state(d, TEST_ADDON_ID) or {}).get("disabled") is True, 8), f"not disabled: {msg(d)}"
    assert wait(lambda: any("off" in x for x in rows(d) if "NF Test Addon" in x))
    keys(d, "e")
    assert wait(lambda: (addon_state(d, TEST_ADDON_ID) or {}).get("disabled") is False, 8), "not re-enabled"

    # dd + y removes from the browser and from the JSON
    keys(d, "d", "d")
    assert wait(lambda: msg(d) == "remove NF Test Addon? y/n"), msg(d)
    keys(d, "y")
    assert wait(lambda: addon_state(d, TEST_ADDON_ID) is None, 15), "add-on still installed"
    if native_ext:
        assert wait(lambda: dotfile_entries(ext_dotfiles) == [], 8), dotfile_entries(ext_dotfiles)
        assert wait(lambda: "recorded in ~/dotfiles/firefox/extensions.json" in msg(d), 8)


def test_non_amo_install_refused(view, amo, ext_dotfiles):
    """A detail whose XPI is not on addons.mozilla.org never reaches AddonManager."""
    d = view
    to_search(d, "evil")
    assert wait(lambda: any("Evil Addon" in x for x in rows(d)), 6)
    keys(d, "j", "k")
    assert wait(lambda: view_mode(d) == "normal")
    keys(d, Keys.ENTER)
    assert wait(lambda: msg(d) == "install Evil Addon? y/n")
    keys(d, "y")
    assert wait(lambda: "refusing non-AMO download url" in msg(d), 8), msg(d)
    assert addon_state(d, "evil@example.com") is None
    assert dotfile_entries(ext_dotfiles) == []


# ---- native host: dotfiles list (no browser) ------------------------------------

@pytest.fixture
def dotfiles(tmp_path, monkeypatch):
    (tmp_path / "flake.nix").write_text("{}\n")
    monkeypatch.setenv("NIXFOX_DOTFILES", str(tmp_path))
    monkeypatch.delenv("NIXFOX_EXT_TEST", raising=False)
    return tmp_path


GOOD = {
    "id": "a@b.c", "slug": "a-b", "name": "Zed", "version": "1.2",
    "url": "https://addons.mozilla.org/firefox/downloads/file/1/a-1.2.xpi", "sha256": "ab" * 32,
}


def test_ext_add_remove_list(dotfiles):
    r = ctl.native_handle({"cmd": "extAdd", **GOOD})
    assert r["ok"] and r["changed"] is True and r["path"].endswith("firefox/extensions.json"), r
    sri = "sha256-" + base64.b64encode(bytes.fromhex("ab" * 32)).decode()
    ents = json.loads((dotfiles / "firefox" / "extensions.json").read_text())
    assert ents[0]["sha256"] == sri
    assert ctl.native_handle({"cmd": "extAdd", **GOOD})["changed"] is False  # idempotent
    ctl.native_handle({"cmd": "extAdd", **{**GOOD, "id": "z@b.c", "name": "alpha"}})
    ctl.native_handle({"cmd": "extAdd", **{**GOOD, "version": "2.0", "name": "Zed2"}})  # replace by id
    lst = ctl.native_handle({"cmd": "extList"})["extensions"]
    assert [e["name"] for e in lst] == ["alpha", "Zed2"], lst  # sorted by name, deduped by id
    text = (dotfiles / "firefox" / "extensions.json").read_text()
    assert text.endswith("]\n") and '\n  {\n    "id"' in text
    assert ctl.native_handle({"cmd": "extRemove", "id": "z@b.c"})["changed"] is True
    assert ctl.native_handle({"cmd": "extRemove", "id": "z@b.c"})["changed"] is False
    assert [e["id"] for e in ctl.native_handle({"cmd": "extList"})["extensions"]] == ["a@b.c"]


@pytest.mark.parametrize("bad", [
    {"url": "https://evil.example.com/a.xpi"},
    {"url": "http://addons.mozilla.org/firefox/a.xpi"},
    {"url": "https://addons.mozilla.org/firefox/a.zip"},
    {"url": "http://127.0.0.1:1234/a.xpi"},  # loopback only with NIXFOX_EXT_TEST=1
    {"id": "bad id!"},
    {"id": ""},
    {"sha256": "xyz"},
])
def test_ext_add_rejects(dotfiles, bad):
    r = ctl.native_handle({"cmd": "extAdd", **{**GOOD, **bad}})
    assert r["ok"] is False, r
    assert not (dotfiles / "firefox" / "extensions.json").exists()


def test_ext_requires_dotfiles_checkout(tmp_path, monkeypatch):
    monkeypatch.setenv("NIXFOX_DOTFILES", str(tmp_path))  # no flake.nix
    for cmd in ("extAdd", "extRemove", "extList"):
        r = ctl.native_handle({"cmd": cmd, **GOOD})
        assert r["ok"] is False and "flake.nix" in r["error"], r
