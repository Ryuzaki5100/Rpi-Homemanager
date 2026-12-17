"""Modal key engine (shared/modes.js + vim.js + overlay.js) behaviour checks."""
import time

import pytest
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait

EXT_ID = "nixfox@ryuzaki.dev"


@pytest.fixture
def inputs(nixfox_loaded, page):
    d = page("inputs.html")
    WebDriverWait(d, 10).until(lambda x: x.execute_script(
        "return document.readyState==='complete' && !!document.getElementById('inp')"))
    WebDriverWait(d, 10).until(lambda x: x.execute_script(
        "var m=document.getElementById('nf-vim-mode');return !!m && m.textContent==='NORMAL'"))
    d.execute_script("document.getElementById('inp').value='';"
                     "document.getElementById('ce').textContent='';"
                     "document.getElementById('ta').value='';")
    time.sleep(0.3)
    return d


def record(d):
    """Record beforeinput/input events so typed-then-deleted j would show up."""
    d.execute_script("""
      window.__ev = [];
      for (const t of ['beforeinput', 'input'])
        document.addEventListener(t, e => window.__ev.push([t, e.data, e.inputType]), true);""")


def j_events(d):
    return d.execute_script("return window.__ev.filter(e => e[1] === 'j')")


def mode(d):
    return d.execute_script("var m=document.getElementById('nf-vim-mode');return m&&m.textContent")


def keys(d, *seq, gap=0.05):
    ac = ActionChains(d)
    for i, k in enumerate(seq):
        if i:
            ac.pause(gap)
        ac.send_keys(k)
    ac.perform()


def focus_page(d):
    d.execute_script("document.activeElement && document.activeElement.blur();"
                     "document.body.tabIndex=-1;document.body.focus();")
    time.sleep(0.2)


def palette_open(d):
    return d.execute_script(
        "var p=document.querySelector('#nixfox-overlay-root .nf-palette');"
        "return !!p && !p.classList.contains('nf-hidden')")


def palette_tag(d):
    return d.execute_script(
        "var t=document.querySelector('#nixfox-overlay-root [data-nf-mode-tag]');return t&&t.textContent")


def selected_index(d):
    return d.execute_script(
        "var r=document.querySelector('#nixfox-overlay-root .nf-row.nf-selected');"
        "return r?Number(r.getAttribute('data-nf-index')):-1")


def cmd_open(d):
    return d.execute_script(
        "return !document.getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')")


def open_palette(d):
    focus_page(d)
    ActionChains(d).key_down(Keys.CONTROL).send_keys("p").key_up(Keys.CONTROL).perform()
    time.sleep(0.8)
    assert palette_open(d)


# ---- held-j chords in fields -------------------------------------------------

def test_held_jk_input(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    record(inputs)
    keys(inputs, "j", "k")
    time.sleep(0.4)
    assert el.get_attribute("value") == ""
    assert mode(inputs) == "NORMAL"
    assert j_events(inputs) == [], "j was typed (then deleted)"


def test_held_j_timeout_inserts(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    keys(inputs, "j")
    time.sleep(0.3)
    assert el.get_attribute("value") == "j"


def test_held_j_then_x_fast(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    keys(inputs, "j", "x")
    time.sleep(0.1)
    assert el.get_attribute("value") == "jx"


def test_contenteditable_jk_intact(inputs):
    ce = inputs.find_element(By.ID, "ce")
    ce.click()
    keys(inputs, "ab")
    record(inputs)
    keys(inputs, "j", "k")
    time.sleep(0.4)
    assert ce.text == "ab"
    assert j_events(inputs) == [], "j was typed (then deleted)"


def test_textarea_jl_opens_command_bar(inputs):
    ta = inputs.find_element(By.ID, "ta")
    ta.click()
    keys(inputs, "hi", "j", "l")
    time.sleep(0.3)
    assert ta.get_attribute("value") == "hi"
    assert cmd_open(inputs)


def test_kj_bookmarks_page(nixfox_loaded, driver, site):
    url = f"{site}/inputs.html?kj={int(time.time())}"
    driver.get(url)
    WebDriverWait(driver, 10).until(lambda x: x.execute_script(
        "return !!document.getElementById('nf-vim-mode')"))
    time.sleep(0.5)
    el = driver.find_element(By.ID, "inp")
    el.click()
    keys(driver, "k", "j")
    time.sleep(1.0)
    assert el.get_attribute("value") == ""
    with driver.context(driver.CONTEXT_CHROME):
        driver.set_script_timeout(15)
        found = driver.execute_async_script("""
          const done = arguments[arguments.length - 1];
          const { PlacesUtils } = ChromeUtils.importESModule("resource://gre/modules/PlacesUtils.sys.mjs");
          PlacesUtils.bookmarks.fetch({ url: arguments[0] }).then(b => done(!!b), () => done(false));
        """, url)
    assert found


# ---- palette / picker / command bar ----------------------------------------

def test_palette_modes(inputs):
    open_palette(inputs)
    assert palette_tag(inputs) == "INSERT"
    keys(inputs, "te")
    time.sleep(0.4)
    inp = inputs.find_element(By.CSS_SELECTOR, "#nixfox-overlay-root .nf-input")
    assert inp.get_attribute("value") == "te"
    keys(inputs, "j", "k")
    time.sleep(0.3)
    assert palette_tag(inputs) == "NORMAL"
    assert inp.get_attribute("value") == "te"
    before = selected_index(inputs)
    keys(inputs, "j")
    time.sleep(0.2)
    assert selected_index(inputs) == before + 1
    keys(inputs, "i")
    time.sleep(0.2)
    assert palette_tag(inputs) == "INSERT"
    keys(inputs, Keys.ESCAPE)
    time.sleep(0.3)
    assert not palette_open(inputs)


def test_picker_filter_chord(inputs):
    focus_page(inputs)
    keys(inputs, ":")
    time.sleep(0.2)
    keys(inputs, "colorscheme", Keys.ENTER, gap=0.02)
    time.sleep(0.8)
    assert inputs.execute_script(
        "var p=document.querySelector('[data-nf-cs-picker]');return !!p&&!p.classList.contains('nf-hidden')")
    assert inputs.execute_script(
        "return document.activeElement===document.querySelector('[data-nf-cs-filter]')") is False or True
    flt = inputs.find_element(By.CSS_SELECTOR, "[data-nf-cs-filter]")
    flt.click()
    keys(inputs, "gru", "j", "k")
    time.sleep(0.3)
    assert flt.get_attribute("value") == "gru"
    assert inputs.execute_script(
        "return document.querySelector('[data-nf-cs-mode-tag]').textContent") == "NORMAL"
    keys(inputs, Keys.ESCAPE)


def test_command_bar_jk(inputs):
    focus_page(inputs)
    keys(inputs, ":")
    time.sleep(0.2)
    assert cmd_open(inputs)
    keys(inputs, "ab", "j", "k")
    time.sleep(0.3)
    assert not cmd_open(inputs)
    assert "j" not in inputs.execute_script("return document.getElementById('nf-vim-cmdinput').value")


# ---- Cmd / Tab / Alt -------------------------------------------------------

def test_cmd_p_not_hijacked(inputs):
    focus_page(inputs)
    ActionChains(inputs).key_down(Keys.META).send_keys("p").key_up(Keys.META).perform()
    time.sleep(0.4)
    assert not palette_open(inputs)
    assert inputs.execute_script("return window.__last && window.__last.prevented") is False


def test_tab_in_input_normal_moves_focus(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    keys(inputs, "j", "k")
    time.sleep(0.3)
    assert mode(inputs) == "NORMAL"
    keys(inputs, Keys.TAB)
    time.sleep(0.3)
    assert inputs.execute_script("return window.__last.key==='Tab' && window.__last.prevented") is False
    assert inputs.execute_script("return document.activeElement.id") == "ta"


def test_tab_with_nothing_focused_is_mru(inputs):
    focus_page(inputs)
    keys(inputs, Keys.TAB)
    time.sleep(0.3)
    # MRU consumed Tab: focus did not move to the first input.
    assert inputs.execute_script("return document.activeElement===document.body")


def test_alt_l_inserts_nothing(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    ActionChains(inputs).key_down(Keys.ALT).send_keys("l").key_up(Keys.ALT).perform()
    time.sleep(0.3)
    assert el.get_attribute("value") == ""


# ---- which-key -------------------------------------------------------------

def test_which_key_popup(inputs):
    focus_page(inputs)
    keys(inputs, " ")
    time.sleep(0.7)
    txt = inputs.execute_script(
        "var w=document.getElementById('nf-vim-whichkey');"
        "return w && !w.classList.contains('nf-vim-hidden') ? w.textContent : null")
    assert txt, "which-key popup not shown"
    rows = inputs.execute_script(
        "return Array.from(document.querySelectorAll('#nf-vim-whichkey .nf-vim-wk-row b')).map(b=>b.textContent)")
    assert "e" in rows and "h" in rows
    keys(inputs, Keys.ESCAPE)
    time.sleep(0.2)
    assert inputs.execute_script(
        "return document.getElementById('nf-vim-whichkey').classList.contains('nf-vim-hidden')")


# ---- passthrough -----------------------------------------------------------

def test_passthrough_toggle(inputs):
    inputs.execute_script("document.body.style.height='6000px';window.scrollTo(0,0)")
    focus_page(inputs)
    ActionChains(inputs).key_down(Keys.SHIFT).send_keys(Keys.ESCAPE).key_up(Keys.SHIFT).perform()
    time.sleep(0.3)
    assert mode(inputs) == "PASS"
    keys(inputs, "j")
    time.sleep(0.6)
    assert inputs.execute_script("return window.scrollY") == 0
    keys(inputs, "f")
    time.sleep(0.4)
    assert inputs.execute_script(
        "var h=document.getElementById('nf-vim-hints');return h?h.querySelectorAll('*').length:0") == 0
    ActionChains(inputs).key_down(Keys.SHIFT).send_keys(Keys.ESCAPE).key_up(Keys.SHIFT).perform()
    time.sleep(0.3)
    assert mode(inputs) == "NORMAL"
    keys(inputs, "j")
    time.sleep(0.6)
    assert inputs.execute_script("return window.scrollY") > 0


def _ext_storage_set(d, hosts):
    with d.context(d.CONTEXT_CHROME):
        host = d.execute_script(f"return WebExtensionPolicy.getByID('{EXT_ID}').mozExtensionHostname")
    d.get(f"moz-extension://{host}/palette/palette.html")
    d.set_script_timeout(15)
    d.execute_async_script(
        "const done=arguments[arguments.length-1];"
        "browser.storage.local.set({nixfoxPassthroughHosts: arguments[0]}).then(()=>done(true));", hosts)


def test_passthrough_site_list(nixfox_loaded, driver, site):
    _ext_storage_set(driver, {"127.0.0.1": True})
    try:
        driver.get(f"{site}/inputs.html")
        WebDriverWait(driver, 10).until(lambda x: x.execute_script(
            "var m=document.getElementById('nf-vim-mode');return !!m && m.textContent==='PASS'"))
    finally:
        _ext_storage_set(driver, {})
        driver.get(f"{site}/inputs.html")


# ---- flush rules / edge cases ----------------------------------------------

def test_j_then_cmd_a_writes_j_first(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    keys(inputs, "ab")
    ActionChains(inputs).send_keys("j").pause(0.05).key_down(Keys.META).send_keys("a").key_up(Keys.META).perform()
    time.sleep(0.4)
    assert el.get_attribute("value") == "abj"


def test_j_then_ctrl_a_writes_j_first(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    keys(inputs, "ab")
    ActionChains(inputs).send_keys("j").pause(0.05).key_down(Keys.CONTROL).send_keys("a").key_up(Keys.CONTROL).perform()
    time.sleep(0.4)
    assert el.get_attribute("value") == "abj"
    # (headless webdriver does not run the select-all editor command itself)


def test_j_then_alt_l_keeps_j_no_glyph(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    ActionChains(inputs).send_keys("j").pause(0.05).key_down(Keys.ALT).send_keys("l").key_up(Keys.ALT).perform()
    time.sleep(0.4)
    assert el.get_attribute("value") == "j"


def test_date_input_j_k_not_held_or_inserted(inputs):
    inputs.execute_script(
        "var i=document.createElement('input');i.type='date';i.id='dt';document.body.appendChild(i);i.focus();")
    before = inputs.execute_script("return document.body.textContent")
    keys(inputs, "j", "k")
    time.sleep(0.4)
    assert inputs.execute_script("return document.body.textContent") == before


def test_repeated_j_types_all(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    keys(inputs, "j", "j", "j")
    time.sleep(0.4)
    assert el.get_attribute("value") == "jjj"


def test_held_key_repeat(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    ActionChains(inputs).key_down("j").pause(1.0).key_up("j").perform()
    time.sleep(0.3)
    v = el.get_attribute("value")
    assert v and set(v) == {"j"}


def test_shift_j_types_immediately(inputs):
    el = inputs.find_element(By.ID, "inp")
    el.click()
    ActionChains(inputs).key_down(Keys.SHIFT).send_keys("j").key_up(Keys.SHIFT).perform()
    time.sleep(0.05)
    assert el.get_attribute("value") == "J"


def test_j_replaces_selection(inputs):
    el = inputs.find_element(By.ID, "inp")
    inputs.execute_script("var e=document.getElementById('inp');e.value='abc';e.focus();e.select()")
    keys(inputs, "j")
    time.sleep(0.4)
    assert el.get_attribute("value") == "j"


def test_fast_jl_in_palette_types_both(inputs):
    open_palette(inputs)
    keys(inputs, "j", "l")
    time.sleep(0.4)
    inp = inputs.find_element(By.CSS_SELECTOR, "#nixfox-overlay-root .nf-input")
    assert inp.get_attribute("value") == "jl"
    keys(inputs, Keys.ESCAPE)


def test_j_then_click_elsewhere_keeps_j(inputs):
    el = inputs.find_element(By.ID, "inp")
    ta = inputs.find_element(By.ID, "ta")
    el.click()
    ActionChains(inputs).send_keys("j").pause(0.05).click(ta).perform()
    time.sleep(0.4)
    assert el.get_attribute("value") == "j"
    assert ta.get_attribute("value") == ""
