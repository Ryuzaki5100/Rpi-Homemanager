"""Phase 4: keyboard hints reach everything (shadow, frames, listeners, chrome)."""
import time

import pytest
from selenium.webdriver import ActionChains

from conftest import hint_tags
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait


def keys(d, s, gap=0.12):
    for ch in s:
        ActionChains(d).send_keys(ch).perform()
        time.sleep(gap)


def chrome(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        return d.execute_script(script, *args)


def labels(d):
    return [[t[0], t[1], t[2]] for t in hint_tags(d)]


def rect(d, sel):
    return d.execute_script(
        "var r=document.querySelector(arguments[0]).getBoundingClientRect();"
        "return [r.left,r.top,r.right,r.bottom]", sel)


def label_over(d, box, pad=14):
    for text, x, y in labels(d):
        if box[0] - pad <= x <= box[2] + pad and box[1] - pad <= y <= box[3] + pad:
            return text
    return None


def focus_body(d):
    d.find_element(By.TAG_NAME, "body").click()
    time.sleep(0.1)


def open_hints(d, seq="f"):
    focus_body(d)
    keys(d, seq, gap=0.05)
    WebDriverWait(d, 5).until(lambda x: len(labels(x)) > 0)
    return d


@pytest.fixture
def h2(nixfox_loaded, page):
    d = page("hints2.html")
    time.sleep(0.6)
    return d


def test_hint_targets(h2):
    d = open_hints(h2)
    for sel in ("#tab", "#lbl", "#cur", "#sum", "#vid", "#rx", "#lnk"):
        assert label_over(d, rect(d, sel)), sel


def test_occluded_button_has_no_hint(h2):
    d = open_hints(h2)
    assert label_over(d, rect(d, "#occ"), pad=4) is None


def test_pointerdown_only_div_fires(h2):
    d = open_hints(h2)
    lab = label_over(d, rect(d, "#rx"))
    keys(d, lab)
    WebDriverWait(d, 3).until(lambda x: x.execute_script("return window.__rx") == 1)


def frame_eval(d, frame_id, script):
    d.switch_to.frame(frame_id)
    try:
        return d.execute_script(script)
    finally:
        d.switch_to.default_content()


def test_cross_origin_iframe_link(nixfox_loaded, driver, site, site_x):
    d = driver
    assert site_x != site
    d.get(f"{site}/xorigin.html")
    d.execute_script("document.getElementById('xf').src=arguments[0]", f"{site_x}/iframe.html")
    WebDriverWait(d, 10).until(lambda x: frame_eval(x, "xf", "return !!document.getElementById('framelink')"))
    time.sleep(1.0)
    d = open_hints(d)
    fr = rect(d, "#xf")
    box = [fr[0] + 5, fr[1] + 5, fr[0] + 80, fr[1] + 30]
    WebDriverWait(d, 5).until(lambda x: label_over(x, box, pad=10))
    lab = label_over(d, box, pad=10)
    keys(d, lab)
    WebDriverWait(d, 5).until(lambda x: frame_eval(x, "xf", "return location.hash") == "#y")


def test_hook_is_native_looking(h2):
    info = h2.execute_script("""
      var f = EventTarget.prototype.addEventListener;
      return [f.length, f.name, Function.prototype.toString.call(f), Object.keys(window).filter(k => /nfClickable|__nf|nixfox/i.test(k))];""")
    print("HOOK", info)
    assert info[0] == 2 and info[1] == "addEventListener"
    assert "[native code]" in info[2]
    assert info[3] == []


def test_hostile_top_cannot_drive_child_frame(nixfox_loaded, driver, site, site_x):
    d = driver
    d.get(f"{site}/attack_top.html?{site_x}/victim.html")
    time.sleep(3.5)
    got = d.execute_script("return window.__got")
    assert got == [], got  # the victim frame never talks to its (hostile) parent
    assert not frame_eval(d, "v", "return window.__vclicks")
    # and the legitimate path still works: f hints the victim button, activation clicks it
    d = open_hints(d)
    fr = rect(d, "#v")
    box = [fr[0] + 5, fr[1] + 5, fr[0] + 120, fr[1] + 30]
    WebDriverWait(d, 5).until(lambda x: label_over(x, box, pad=10))
    keys(d, label_over(d, box, pad=10))
    WebDriverWait(d, 5).until(lambda x: frame_eval(x, "v", "return window.__vclicks") == 1)


@pytest.fixture
def hostile_child(nixfox_loaded, driver, site, site_x):
    d = driver
    d.get(f"{site}/attack2.html")
    d.execute_script("document.getElementById('h').src=arguments[0]", f"{site_x}/attack_child.html")
    time.sleep(1.5)
    return d


def test_hostile_child_cannot_change_f_or_yf(hostile_child):
    d = hostile_child
    chrome(d, "Cc['@mozilla.org/widget/clipboardhelper;1'].getService(Ci.nsIClipboardHelper).copyString('')")
    d = open_hints(d, "yf")
    lab = label_over(d, rect(d, "#real"))
    assert lab
    keys(d, lab)
    url = d.execute_script("return document.getElementById('real').href")
    deadline = time.time() + 5
    got = ""
    while time.time() < deadline and got != url:
        time.sleep(0.2)
        got = clipboard(d)
    assert got == url and "evil" not in got


def test_malformed_frame_traffic_does_not_break_f(hostile_child):
    d = open_hints(hostile_child)
    assert label_over(d, rect(d, "#real"))
    assert len(labels(d)) < 50


def clipboard(d):
    return chrome(d, """
      const t = Cc["@mozilla.org/widget/transferable;1"].createInstance(Ci.nsITransferable);
      t.init(null); t.addDataFlavor("text/plain");
      Services.clipboard.getData(t, Ci.nsIClipboard.kGlobalClipboard);
      const o = {}; t.getTransferData("text/plain", o);
      return o.value.QueryInterface(Ci.nsISupportsString).data;""")


def test_yf_yanks_link_url(h2):
    chrome(h2, "Cc['@mozilla.org/widget/clipboardhelper;1'].getService(Ci.nsIClipboardHelper).copyString('')")
    d = open_hints(h2, "yf")
    lab = label_over(d, rect(d, "#lnk"))
    keys(d, lab)
    url = h2.execute_script("return document.getElementById('lnk').href")
    deadline = time.time() + 5
    got = ""
    while time.time() < deadline and got != url:
        time.sleep(0.2)
        got = clipboard(h2)
    assert got == url


def test_semicolon_b_opens_background_tab(h2):
    q = "return [gBrowser.tabs.length, gBrowser.tabContainer.selectedIndex]"
    before = chrome(h2, q)
    d = open_hints(h2, ";b")
    keys(d, label_over(d, rect(d, "#lnk")))
    try:
        WebDriverWait(d, 6).until(lambda x: chrome(x, q)[0] == before[0] + 1)
        assert chrome(d, q)[1] == before[1]
    finally:
        chrome(d, "for (const t of Array.from(gBrowser.tabs)) if (t !== gBrowser.selectedTab) gBrowser.removeTab(t)")


def test_gu_chrome_hints_select_tab(h2):
    d = h2
    chrome(d, """
      window.__nfTestTab = gBrowser.addTab('about:blank', {inBackground: true,
        triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal()});
      window.__nfOrigTab = gBrowser.selectedTab;""")
    try:
        # The IDE chrome may collapse the urlbar (on-demand prompt): then it has
        # no hint, which is correct; otherwise it must get one.
        probe = """
          const u = document.getElementById('urlbar'); if (!u) return 0;
          const r = u.getBoundingClientRect(), cs = getComputedStyle(u);
          return (cs.visibility === 'visible' && cs.opacity !== '0' && r.width > 20 && r.height > 8) ? 1 : 0;"""
        time.sleep(1.0)
        urlbar_visible = bool(chrome(d, probe))
        time.sleep(0.5)
        focus_body(d)
        keys(d, "gu", gap=0.05)
        WebDriverWait(d, 6).until(lambda x: chrome(
            x, "var b=document.getElementById('nixfox-chrome-hints');return b?b.children.length:0") >= 2)
        info = chrome(d, """
          const hs = Array.from(document.querySelectorAll('#nixfox-chrome-hints .nixfox-chrome-hint'));
          const by = k => { const h = hs.find(h => h.getAttribute('data-target') === k); return h ? h.textContent : null; };
          return {n: hs.length, urlbar: by('urlbar'), tab1: by('tab:1')};""")
        assert info["n"] >= (3 if urlbar_visible else 2) and info["tab1"], info
        if urlbar_visible:
            assert info["urlbar"], info
        keys(d, info["tab1"])
        WebDriverWait(d, 5).until(lambda x: chrome(x, "return gBrowser.tabContainer.selectedIndex") == 1)
    finally:
        chrome(d, """
          const b = document.getElementById('nixfox-chrome-hints'); if (b) b.remove();
          if (window.__nfOrigTab && window.__nfOrigTab.parentNode) gBrowser.selectedTab = window.__nfOrigTab;
          if (window.__nfTestTab && window.__nfTestTab.parentNode) gBrowser.removeTab(window.__nfTestTab);""")


def test_perf_3000_links(nixfox_loaded, page):
    d = page("perf.html")
    time.sleep(0.8)
    focus_body(d)
    runs = []
    for _ in range(3):
        d.execute_script("performance.clearMarks()")
        ActionChains(d).send_keys("f").perform()
        WebDriverWait(d, 5).until(lambda x: x.execute_script(
            "return performance.getEntriesByName('nixfox-hints-painted').length") > 0)
        runs.append(d.execute_script("""
          var s = performance.getEntriesByName('nixfox-hints-start').pop();
          var e = performance.getEntriesByName('nixfox-hints-painted').pop();
          return e.startTime - s.startTime;"""))
        ActionChains(d).send_keys(Keys.ESCAPE).perform()
        time.sleep(0.3)
    runs.sort()
    print("PERF", runs)
    assert runs[1] < 500, runs


def read_clip(d):
    return clipboard(d)


def test_yf_cross_origin_link_invisible_to_page(nixfox_loaded, driver, site, site_x):
    d = driver
    d.get(f"{site}/copyspy.html")
    d.execute_script("document.getElementById('v').src=arguments[0]", f"{site_x}/victim.html")
    WebDriverWait(d, 10).until(lambda x: frame_eval(x, "v", "return !!document.getElementById('vl')"))
    time.sleep(1.0)
    chrome(d, "Cc['@mozilla.org/widget/clipboardhelper;1'].getService(Ci.nsIClipboardHelper).copyString('')")
    d = open_hints(d, "yf")
    fr = rect(d, "#v")
    box = [fr[0] + 5, fr[1] + 40, fr[0] + 120, fr[1] + 80]
    WebDriverWait(d, 5).until(lambda x: label_over(x, box, pad=10))
    keys(d, label_over(d, box, pad=10))
    want = f"{site_x}/victim.html#secret-link"
    deadline = time.time() + 6
    got = ""
    while time.time() < deadline and got != want:
        time.sleep(0.2)
        got = read_clip(d)
    assert got == want, got
    time.sleep(0.5)
    spy = "\n".join(d.execute_script("return window.__spy"))
    assert "secret-link" not in spy and "victim.html" not in spy and "COPYEVENT" not in spy, spy
    assert "evil" not in got


def test_page_cannot_see_hint_labels(nixfox_loaded, driver, site, site_x):
    d = driver
    d.get(f"{site}/copyspy.html")
    d.execute_script("document.getElementById('v').src=arguments[0]", f"{site_x}/victim.html")
    WebDriverWait(d, 10).until(lambda x: frame_eval(x, "v", "return !!document.getElementById('vl')"))
    time.sleep(1.0)
    d = open_hints(d)
    assert len(hint_tags(d)) >= 2
    seen = d.execute_script("""
      var host = document.getElementById('nixfox-vim-root');
      return {
        byClass: document.querySelectorAll('.nf-vim-hint').length,
        all: Array.from(document.querySelectorAll('*')).filter(e => /nf-vim-hint\\b/.test(String(e.className))).length,
        shadow: host ? String(host.shadowRoot) : 'nohost',
        hostKids: host ? host.children.length : -1,
        hostText: host ? host.textContent : '',
        spy: window.__spy.join('\\n')
      };""")
    assert seen["byClass"] == 0 and seen["all"] == 0, seen
    assert seen["shadow"] in ("null", "nohost") and seen["hostKids"] == 0 and seen["hostText"] == "", seen
    assert "nf-vim-hint:" not in seen["spy"] and "nf-vim-hint\"" not in seen["spy"], seen["spy"]


def test_token_swap_relay_gets_nothing(nixfox_loaded, driver, site, site_x):
    d = driver
    d.get(f"{site}/swap.html")
    d.execute_script("document.getElementById('a').src=arguments[0];document.getElementById('b').src=arguments[1]",
                     f"{site_x}/victim.html", f"{site_x}/blank.html")
    WebDriverWait(d, 10).until(lambda x: frame_eval(x, "a", "return !!document.getElementById('vb')"))
    WebDriverWait(d, 10).until(lambda x: frame_eval(x, "b", "return document.readyState") == "complete")
    time.sleep(1.5)
    assert d.execute_script("return window.__got") == []
    d = open_hints(d)
    a, b = rect(d, "#a"), rect(d, "#b")
    assert label_over(d, a, pad=0)
    assert label_over(d, b, pad=0) is None, labels(d)


def test_custom_element_with_ctor_listener_upgrades_and_is_hinted(nixfox_loaded, page):
    d = page("hints3.html")
    time.sleep(0.6)
    assert d.execute_script("return [window.__ctor, document.querySelectorAll('#card .kid').length]") == [1, 1]
    assert d.execute_script("return document.querySelectorAll('[data-nf-clickable]').length") == 0
    open_hints(d)
    lab = label_over(d, rect(d, "#card"))
    assert lab
    keys(d, lab)
    WebDriverWait(d, 3).until(lambda x: x.execute_script("return window.__clicked") == 1)
    assert d.execute_script("return document.querySelectorAll('[data-nf-clickable]').length") == 0
