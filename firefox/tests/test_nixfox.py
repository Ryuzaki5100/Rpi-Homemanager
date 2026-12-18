import time

import pytest
from PIL import Image
import io
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from conftest import SOLID, hint_tags, ov_find, ov_js, vim_js


@pytest.fixture
def inputs(nixfox_loaded, page):
    d = page("inputs.html")
    from selenium.webdriver.support.ui import WebDriverWait
    WebDriverWait(d, 10).until(lambda x: x.execute_script(
        "return document.readyState==='complete' && !!document.getElementById('inp')"))
    d.execute_script("document.getElementById('inp').value='';"
                     "document.getElementById('ce').textContent='';"
                     "document.getElementById('ta').value='';")
    return d


def mode(d):
    return vim_js(d, "var m=arguments[0].getElementById('nf-vim-mode');return m&&m.textContent")


def chord(d, el, a, b, gap=0.05):
    el.click()
    ActionChains(d).send_keys(a).pause(gap).send_keys(b).perform()


def test_extension_loaded(nixfox_loaded, driver):
    assert vim_js(driver, "return !!arguments[0].getElementById('nf-vim-statusbar')")


def test_jk_input_removes_j_and_normal_mode(inputs):
    el = inputs.find_element(By.ID, "inp")
    chord(inputs, el, "j", "k")
    time.sleep(0.2)
    assert el.get_attribute("value") == ""
    assert mode(inputs) == "NORMAL"


def test_jl_opens_command_bar(inputs):
    el = inputs.find_element(By.ID, "inp")
    chord(inputs, el, "j", "l")
    time.sleep(0.2)
    assert el.get_attribute("value") == ""
    assert vim_js(inputs, 
        "return !arguments[0].getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')")


def test_slow_j_then_x_keeps_text(inputs):
    el = inputs.find_element(By.ID, "inp")
    chord(inputs, el, "j", "x", gap=0.3)
    assert el.get_attribute("value") == "jx"


def test_contenteditable_jk_leaves_text_intact(inputs):
    ce = inputs.find_element(By.ID, "ce")
    ce.click()
    ActionChains(inputs).send_keys("ab").pause(0.05).send_keys("j").pause(0.05).send_keys("k").perform()
    time.sleep(0.2)
    assert ce.text == "ab"


def focus_page(d):
    d.execute_script("document.activeElement && document.activeElement.blur();"
                     "document.body.tabIndex=-1;document.body.focus();")
    time.sleep(0.2)


def palette_open(d):
    return ov_js(d,
        "var p=arguments[0].querySelector('.nf-palette');"
        "return !!p && !p.classList.contains('nf-hidden')")


def test_ctrl_p_opens_palette_control(inputs):
    """Control for the Cmd+P test: Ctrl+P is NIXFOX's palette key and must work."""
    focus_page(inputs)
    ActionChains(inputs).key_down(Keys.CONTROL).send_keys("p").key_up(Keys.CONTROL).perform()
    time.sleep(0.4)
    assert palette_open(inputs)


def test_cmd_p_not_hijacked(inputs):
    focus_page(inputs)
    ActionChains(inputs).key_down(Keys.META).send_keys("p").key_up(Keys.META).perform()
    time.sleep(0.4)
    assert not palette_open(inputs)


def hint_count(d):
    return len(hint_tags(d))


@pytest.fixture
def hints(nixfox_loaded, page):
    d = page("hints.html")
    time.sleep(0.5)
    d.find_element(By.TAG_NAME, "body").click()
    ActionChains(d).send_keys("f").perform()
    time.sleep(0.5)
    return d


def hint_labels_over(d, selector_js):
    """Does any hint box overlap the element found by selector_js (top-frame rect)?"""
    r = d.execute_script("""
      var el = (function(){ %s })();
      if (!el) return null;
      var r = el.getBoundingClientRect();
      return [r.left, r.top, r.right, r.bottom];""" % selector_js)
    if not r:
        return False
    for t in hint_tags(d):
        if t[5] >= r[0] - 12 and t[3] <= r[2] + 12 and t[6] >= r[1] - 12 and t[4] <= r[3] + 12:
            return True
    return False


def test_hints_appear_for_plain_link(hints):
    assert hint_count(hints) >= 1
    assert hint_labels_over(hints, "return document.getElementById('plain')")


def test_hints_cover_shadow_button(hints):
    assert hint_labels_over(
        hints, "return document.getElementById('host').shadowRoot.getElementById('shadowbtn')")


def test_hints_cover_iframe_link(hints):
    assert hint_labels_over(
        hints,
        "var f=document.getElementById('frame');var r=f.contentDocument.getElementById('framelink')"
        ".getBoundingClientRect();var fr=f.getBoundingClientRect();"
        "return {getBoundingClientRect:()=>({left:fr.left+r.left,right:fr.left+r.right,"
        "top:fr.top+r.top,bottom:fr.top+r.bottom})}")


def test_hints_cover_listener_div(hints):
    assert hint_labels_over(hints, "return document.getElementById('clicker')")


def pixel(d, el_id):
    png = d.get_screenshot_as_png()
    im = Image.open(io.BytesIO(png)).convert("RGB")
    scale = im.width / d.execute_script("return window.innerWidth")
    r = d.execute_script(
        "var r=document.getElementById(arguments[0]).getBoundingClientRect();"
        "return [r.left+r.width/2,r.top+r.height/2]", el_id)
    return im.getpixel((int(r[0] * scale), int(r[1] * scale)))


def close(c, tol=12):
    return all(abs(a - b) <= tol for a, b in zip(c, SOLID))


def test_media_img_untouched(nixfox_loaded, page):
    d = page("media.html")
    time.sleep(1.5)
    assert close(pixel(d, "img")), pixel(d, "img")


def test_media_video_untouched(nixfox_loaded, page):
    d = page("media.html")
    time.sleep(2)
    assert close(pixel(d, "vid"), tol=30), pixel(d, "vid")


# --- phase 2b ---
def test_own_ui_mutation_storm_does_not_rescan(inputs):
    d = inputs
    time.sleep(1.5)
    d.execute_script("""
      var r=document.getElementById('nixfox-vim-root')||document.documentElement;
      var sb=document.getElementById('nf-vim-statusbar');
      if(!sb){sb=document.createElement('div');sb.id='nf-vim-statusbar';r.appendChild(sb);}
      window.__nfSb=sb;""")
    time.sleep(1.0)  # let any startup rescans settle
    before = int(d.execute_script("return document.documentElement.dataset.nfRescans||'0'"))
    d.execute_script("""
      var sb=window.__nfSb;
      for(var i=0;i<200;i++){
        sb.textContent='tick '+i;
        var n=document.createElement('div');n.className='nf-vim-hint';n.id='nf-test-'+i;
        sb.appendChild(n);
      }
      for(var j=0;j<200;j++){var e=document.getElementById('nf-test-'+j);if(e)e.remove();}""")
    time.sleep(1.0)
    after = int(d.execute_script("return document.documentElement.dataset.nfRescans||'0'"))
    assert after == before, (before, after)
    # Positive control: a real media insertion must still trigger a rescan.
    d.execute_script("var i=document.createElement('img');i.src='data:image/gif;base64,"
                     "R0lGODlhAQABAAAAACw=';document.body.appendChild(i);")
    time.sleep(2.0)
    after2 = int(d.execute_script("return document.documentElement.dataset.nfRescans||'0'"))
    assert after2 > after, (after, after2)


def test_nerd_font_class_wrapper_still_rescans(inputs):
    d = inputs
    time.sleep(2.0)
    before = int(d.execute_script("return document.documentElement.dataset.nfRescans||'0'"))
    d.execute_script("var w=document.createElement('span');w.className='nf nf-fa-home';"
                     "var i=document.createElement('img');i.src='data:image/gif;base64,"
                     "R0lGODlhAQABAAAAACw=';w.appendChild(i);document.body.appendChild(w);")
    time.sleep(2.0)
    after = int(d.execute_script("return document.documentElement.dataset.nfRescans||'0'"))
    assert after > before, (before, after)


def test_palette_enter_immediately_runs_filtered_result(inputs):
    d = inputs
    focus_page(d)
    handles = set(d.window_handles)
    ActionChains(d).key_down(Keys.CONTROL).send_keys("p").key_up(Keys.CONTROL).perform()
    time.sleep(0.8)
    assert palette_open(d)
    inp = ov_find(d, ".nf-palette input")
    inp.send_keys("nixfox-enter-test.invalid/zz")
    inp.send_keys(Keys.ENTER)  # no pause: must act on the filtered result
    time.sleep(2.0)
    new = set(d.window_handles) - handles
    try:
        assert new, "Enter did not open the typed URL in a new tab"
        d.switch_to.window(new.pop())
        assert "nixfox-enter-test" in d.current_url, d.current_url
    finally:
        for h in set(d.window_handles) - handles:
            d.switch_to.window(h)
            d.close()
        d.switch_to.window(sorted(handles)[0] if len(handles) == 1 else list(handles)[0])


# --- sealed vim UI (closed shadow root on #nixfox-vim-root) ---
def test_page_cannot_see_vim_ui_or_command_text(inputs):
    d = inputs
    time.sleep(1.0)
    d.execute_script("""
      window.__spy = [];
      new MutationObserver(function(ms){
        ms.forEach(function(m){
          var t = m.target, added = Array.from(m.addedNodes||[]).map(function(n){return n.textContent||''}).join('|');
          window.__spy.push('mut:'+m.type+':'+m.attributeName+':'+(t.textContent||'').slice(0,300)+':'+added+':'+(m.oldValue||''));
        });
      }).observe(document.documentElement, {subtree:true, childList:true, attributes:true,
        characterData:true, attributeOldValue:true, characterDataOldValue:true});
      ['keydown','keyup','keypress','input','beforeinput','textInput','compositionupdate'].forEach(function(t){
        [window, document].forEach(function(tg){
          [true, false].forEach(function(cap){
            tg.addEventListener(t, function(e){
              window.__spy.push('ev:'+t+':'+e.key+':'+e.data+':'+(e.target && e.target.value)+':'+(e.target && e.target.id));
            }, cap);
          });
        });
      });""")
    d.execute_script("document.activeElement && document.activeElement.blur();"
                     "document.body.tabIndex=-1;document.body.focus();")
    time.sleep(0.3)
    ActionChains(d).send_keys(":").perform()
    assert wait_until(lambda: cmd_is_open(d))
    d.execute_script("window.__spy.length = 0")  # only what happens while the bar is open
    ActionChains(d).send_keys("echo secret123").perform()
    time.sleep(0.5)
    assert vim_js(d, "return arguments[0].getElementById('nf-vim-cmdinput').value") == "echo secret123"
    # completions render inside the shadow, never in the page
    ActionChains(d).send_keys(Keys.ESCAPE).perform()
    time.sleep(0.5)
    assert not cmd_is_open(d)
    spy = d.execute_script("return window.__spy.join('\\n')")
    assert "secret" not in spy and "123" not in spy, spy
    assert not [l for l in spy.split("\n") if l.startswith("ev:")], spy
    state = d.execute_script("""
      var host = document.getElementById('nixfox-vim-root');
      return {
        found: document.querySelectorAll('#nf-vim-statusbar, #nf-vim-mode, #nf-vim-whichkey, [id^=nf-vim]').length,
        hosts: document.querySelectorAll('#nixfox-vim-root').length,
        shadow: String(host.shadowRoot), kids: host.children.length,
        text: host.textContent, inner: host.innerText, html: host.innerHTML,
        body: document.documentElement.outerHTML.indexOf('nf-vim-mode')
      };""")
    assert state["found"] == 0 and state["hosts"] == 1, state
    assert state["shadow"] == "null" and state["kids"] == 0, state
    assert state["text"] == "" and state["inner"] == "" and state["html"] == "", state
    assert state["body"] == -1, state
    ctx = vim_js(d, "return arguments[0].getElementById('nf-vim-context').textContent")
    assert "127.0.0.1" in ctx, ctx  # status text exists, but only inside the shadow


def cmd_is_open(d):
    return vim_js(d, "return !arguments[0].getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')")


def wait_until(fn, timeout=5.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            if fn():
                return True
        except Exception:
            pass
        time.sleep(0.1)
    return False
