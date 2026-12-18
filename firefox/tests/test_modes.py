"""Modal key engine (shared/modes.js + vim.js + overlay.js) behaviour checks."""
import time

import pytest
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys
from selenium.webdriver.support.ui import WebDriverWait

from conftest import hint_tags, ov_find, ov_js, vim_js

EXT_ID = "nixfox@ryuzaki.dev"


@pytest.fixture
def inputs(nixfox_loaded, page):
    d = page("inputs.html")
    WebDriverWait(d, 10).until(lambda x: x.execute_script(
        "return document.readyState==='complete' && !!document.getElementById('inp')"))
    WebDriverWait(d, 10).until(lambda x: vim_js(x, 
        "var m=arguments[0].getElementById('nf-vim-mode');return !!m && m.textContent==='NORMAL'"))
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
    return vim_js(d, "var m=arguments[0].getElementById('nf-vim-mode');return m&&m.textContent")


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
    return ov_js(d,
        "var p=arguments[0].querySelector('.nf-palette');"
        "return !!p && !p.classList.contains('nf-hidden')")


def palette_tag(d):
    return ov_js(d,
        "var t=arguments[0].querySelector('[data-nf-mode-tag]');return t&&t.textContent")


def selected_index(d):
    return ov_js(d,
        "var r=arguments[0].querySelector('.nf-row.nf-selected');"
        "return r?Number(r.getAttribute('data-nf-index')):-1")


def cmd_open(d):
    return vim_js(d, 
        "return !arguments[0].getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')")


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
    WebDriverWait(driver, 10).until(lambda x: vim_js(x, 
        "return !!arguments[0].getElementById('nf-vim-mode')"))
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
    inp = ov_find(inputs, ".nf-input")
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
    assert ov_js(inputs,
        "var p=arguments[0].querySelector('[data-nf-cs-picker]');return !!p&&!p.classList.contains('nf-hidden')")
    flt = ov_find(inputs, "[data-nf-cs-filter]")
    flt.click()
    keys(inputs, "gru", "j", "k")
    time.sleep(0.3)
    assert flt.get_attribute("value") == "gru"
    assert ov_js(inputs,
        "return arguments[0].querySelector('[data-nf-cs-mode-tag]').textContent") == "NORMAL"
    keys(inputs, Keys.ESCAPE)


def test_command_bar_jk(inputs):
    focus_page(inputs)
    keys(inputs, ":")
    time.sleep(0.2)
    assert cmd_open(inputs)
    keys(inputs, "ab", "j", "k")
    time.sleep(0.3)
    assert not cmd_open(inputs)
    assert "j" not in vim_js(inputs, "return arguments[0].getElementById('nf-vim-cmdinput').value")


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
    assert vim_js(inputs, "return document.activeElement===document.body")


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
    txt = vim_js(inputs, 
        "var w=arguments[0].getElementById('nf-vim-whichkey');"
        "return w && !w.classList.contains('nf-vim-hidden') ? w.textContent : null")
    assert txt, "which-key popup not shown"
    rows = vim_js(inputs, 
        "return Array.from(arguments[0].querySelectorAll('#nf-vim-whichkey .nf-vim-wk-row b')).map(b=>b.textContent)")
    assert "e" in rows and "h" in rows
    keys(inputs, Keys.ESCAPE)
    time.sleep(0.2)
    assert vim_js(inputs, 
        "return arguments[0].getElementById('nf-vim-whichkey').classList.contains('nf-vim-hidden')")


def _wait(pred, timeout=6):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if pred():
                return True
        except Exception:
            pass
        time.sleep(0.1)
    return False


def test_which_key_cells_never_overlap(inputs):
    d = inputs
    focus_page(d)
    for width in (1000, 520):
        d.set_window_size(width, 700)
        keys(d, " ")
        time.sleep(0.7)
        res = vim_js(d, """
          const rows = [...arguments[0].querySelectorAll('#nf-vim-whichkey .nf-vim-wk-row')];
          const rects = rows.map(r => r.getBoundingClientRect());
          let overlap = 0, escaped = 0;
          for (let i = 0; i < rows.length; i++) {
            for (let j = i + 1; j < rows.length; j++) {
              const a = rects[i], b = rects[j];
              if (a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5) overlap++;
            }
            const sp = rows[i].querySelector('span').getBoundingClientRect();
            if (sp.right > rects[i].right + 0.5 || sp.left < rects[i].left - 0.5) escaped++;
          }
          const w = arguments[0].getElementById('nf-vim-whichkey').getBoundingClientRect();
          return {n: rows.length, overlap, escaped, inView: w.left >= 0 && w.right <= window.innerWidth};""")
        assert res["n"] >= 8 and res["overlap"] == 0 and res["escaped"] == 0 and res["inView"], (width, res)
        if width == 1000:
            d.save_screenshot("/private/tmp/claude-501/s/316825941831/scratchpad/whichkey2.png")
        keys(d, Keys.ESCAPE)
        time.sleep(0.2)
    d.set_window_size(1000, 700)


def test_command_completions_never_overlap_and_are_opaque(inputs):
    """At a large UI font the completion rows used to be squeezed into a fixed
    160px box (overlapping text) over a slightly see-through panel."""
    d = inputs
    focus_page(d)
    d.execute_script("document.documentElement.style.setProperty('--nf-ui-font-size', '20px')")
    try:
        keys(d, ":")
        time.sleep(0.4)
        assert cmd_open(d)
        res = vim_js(d, """
          const root = arguments[0];
          const rows = [...root.querySelectorAll('.nf-vim-completion')];
          const r = rows.map(e => e.getBoundingClientRect());
          let overlap = 0, squashed = 0;
          const fs = parseFloat(getComputedStyle(rows[0]).fontSize);
          for (let i = 0; i < r.length; i++) {
            if (r[i].height < fs * 1.2) squashed++;
            if (i && r[i].top < r[i - 1].bottom - 0.5) overlap++;
          }
          const bg = getComputedStyle(root.querySelector('.nf-vim-cmdwrap')).backgroundColor;
          return {n: rows.length, overlap, squashed, bg};""")
        assert res["n"] >= 8 and res["overlap"] == 0 and res["squashed"] == 0, res
        bg = res["bg"]
        assert not bg.startswith("rgba") or bg.rstrip(")").split(",")[-1].strip() in ("1", "1.0"), bg
        # Moving the selection past the visible rows keeps it in view.
        for _ in range(12):
            keys(d, Keys.TAB)
        vis = vim_js(d, """
          const box = arguments[0].querySelector('.nf-vim-completions').getBoundingClientRect();
          const sel = arguments[0].querySelector('.nf-vim-completion.selected').getBoundingClientRect();
          return sel.top >= box.top - 0.5 && sel.bottom <= box.bottom + 0.5;""")
        assert vis
        keys(d, Keys.ESCAPE)
    finally:
        d.execute_script("document.documentElement.style.removeProperty('--nf-ui-font-size')")


def test_ui_font_size_var_scales_ui_not_page(inputs):
    d = inputs
    sizes = lambda: vim_js(d, """
      return [parseFloat(getComputedStyle(arguments[0].getElementById('nf-vim-statusbar')).fontSize),
              parseFloat(getComputedStyle(document.body).fontSize)];""")
    base_ui, base_page = sizes()
    d.execute_script("document.documentElement.style.setProperty('--nf-ui-font-size', '20px')")
    big_ui, big_page = sizes()
    d.execute_script("document.documentElement.style.removeProperty('--nf-ui-font-size')")
    assert big_ui > base_ui * 1.3, (base_ui, big_ui)
    assert big_page == base_page


def test_ui_font_size_slider_live_update(inputs):
    d = inputs
    focus_page(d)
    cur = lambda: d.execute_script("return getComputedStyle(document.documentElement).getPropertyValue('--nf-ui-font-size').trim()")
    before = int(float((cur() or "14px")[:-2]))
    keys(d, "g", "C")
    assert _wait(lambda: ov_js(d, "return !arguments[0].querySelector('.nf-glass-panel').classList.contains('nf-hidden')")), "glass panel closed"
    rng = ov_find(d, "[data-nf-font-range]")
    rng.send_keys(Keys.ARROW_RIGHT if before < 20 else Keys.ARROW_LEFT)
    want = before + (1 if before < 20 else -1)
    assert _wait(lambda: cur() == f"{want}px"), (before, cur())
    assert ov_js(d, "return arguments[0].querySelector('[data-nf-font-value]').textContent") == f"{want}px"
    # restore
    rng.send_keys(Keys.ARROW_LEFT if before < 20 else Keys.ARROW_RIGHT)
    _wait(lambda: cur() == f"{before}px")
    keys(d, Keys.ESCAPE)


def test_ui_font_size_knob_clamps(monkeypatch, tmp_path):
    # coerce_knob saves state: never let it reach the real ~/.local/state/firefox.
    monkeypatch.setenv("NIXFOX_STATE_DIR", str(tmp_path))
    import importlib.util, pathlib
    spec = importlib.util.spec_from_file_location(
        "nixfox_ctl_fs", pathlib.Path(__file__).resolve().parents[2] / "scripts" / "nixfox_ctl.py")
    ctl = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(ctl)
    st = ctl.builtin_defaults()
    assert st["knobs"]["ui_font_size"] == 14
    assert ctl.coerce_knob(st, "ui_font_size", 99)["knobs"]["ui_font_size"] == 20
    assert ctl.coerce_knob(st, "ui-font-size", 3)["knobs"]["ui_font_size"] == 11
    assert "--nf-ui-font-size: 18px;" in ctl.knobs_css(ctl.coerce_knob(st, "ui_font_size", 18)["knobs"])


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
    assert len(hint_tags(inputs)) == 0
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
        WebDriverWait(driver, 10).until(lambda x: vim_js(x, 
            "var m=arguments[0].getElementById('nf-vim-mode');return !!m && m.textContent==='PASS'"))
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
    inp = ov_find(inputs, ".nf-input")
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


def test_which_key_never_times_out_then_runs_key(inputs):
    d = inputs
    focus_page(d)
    was = chrome_js(d, "return SidebarController.isOpen")
    keys(d, " ")
    time.sleep(3.3)
    assert vim_js(d, "var w=arguments[0].getElementById('nf-vim-whichkey');return !w.classList.contains('nf-vim-hidden')")
    keys(d, "e")
    assert _wait(lambda: chrome_js(d, "return SidebarController.isOpen") != was)
    assert vim_js(d, "return arguments[0].getElementById('nf-vim-whichkey').classList.contains('nf-vim-hidden')")
    chrome_js(d, "SidebarController.toggle && SidebarController.isOpen !== arguments[0] && SidebarController.toggle()", was)


def chrome_js(d, script, *args):
    with d.context(d.CONTEXT_CHROME):
        return d.execute_script(script, *args)


def test_consumed_key_release_never_reaches_page(nixfox_loaded, page):
    d = page("keyleak.html")
    WebDriverWait(d, 10).until(lambda x: vim_js(x, "return !!arguments[0].getElementById('nf-vim-mode')"))
    focus_page(d)
    d.execute_script("window.__log.length = 0")
    keys(d, " ")
    time.sleep(0.6)
    keys(d, " ")
    time.sleep(0.8)
    assert palette_open(d)
    keys(d, Keys.ESCAPE)
    time.sleep(0.5)
    log = d.execute_script("return window.__log")
    assert not [e for e in log if e[1] == "Space" and e[0] in ("keyup", "keypress")], log
    assert d.execute_script("return window.__vid.playing") is False
    # Shift+Esc passthrough: keys are not consumed, so the page sees them
    ActionChains(d).key_down(Keys.SHIFT).send_keys(Keys.ESCAPE).key_up(Keys.SHIFT).perform()
    time.sleep(0.4)
    d.execute_script("window.__log.length = 0")
    keys(d, "k")
    time.sleep(0.3)
    assert d.execute_script("return window.__log.some(e => e[0] === 'keyup' && e[1] === 'KeyK')")
    ActionChains(d).key_down(Keys.SHIFT).send_keys(Keys.ESCAPE).key_up(Keys.SHIFT).perform()
