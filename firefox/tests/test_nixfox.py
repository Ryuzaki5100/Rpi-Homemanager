import time

import pytest
from PIL import Image
import io
from selenium.webdriver import ActionChains
from selenium.webdriver.common.by import By
from selenium.webdriver.common.keys import Keys

from conftest import SOLID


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
    return d.execute_script("var m=document.getElementById('nf-vim-mode');return m&&m.textContent")


def chord(d, el, a, b, gap=0.05):
    el.click()
    ActionChains(d).send_keys(a).pause(gap).send_keys(b).perform()


def test_extension_loaded(nixfox_loaded, driver):
    assert driver.execute_script("return !!document.getElementById('nf-vim-statusbar')")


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
    assert inputs.execute_script(
        "return !document.getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')")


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
    return d.execute_script(
        "var p=document.querySelector('#nixfox-overlay-root .nf-palette');"
        "return !!p && !p.classList.contains('nf-hidden')")


def test_ctrl_p_opens_palette_control(inputs):
    """Control for the Cmd+P test: Ctrl+P is NIXFOX's palette key and must work."""
    focus_page(inputs)
    ActionChains(inputs).key_down(Keys.CONTROL).send_keys("p").key_up(Keys.CONTROL).perform()
    time.sleep(0.4)
    assert palette_open(inputs)


@pytest.mark.xfail(strict=True, reason="phase 3: NIXFOX hijacks Cmd+P (browser print) to open its palette")
def test_cmd_p_not_hijacked(inputs):
    focus_page(inputs)
    ActionChains(inputs).key_down(Keys.META).send_keys("p").key_up(Keys.META).perform()
    time.sleep(0.4)
    assert not palette_open(inputs)


def hint_count(d):
    return d.execute_script(
        "var h=document.getElementById('nf-vim-hints');"
        "return h?h.querySelectorAll('*').length:0")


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
    return d.execute_script("""
      var el = (function(){ %s })();
      if (!el) return false;
      var r = el.getBoundingClientRect();
      var hs = document.querySelectorAll('#nf-vim-hints > *');
      for (var h of hs) {
        var b = h.getBoundingClientRect();
        if (b.right >= r.left - 12 && b.left <= r.right + 12 &&
            b.bottom >= r.top - 12 && b.top <= r.bottom + 12) return true;
      }
      return false;""" % selector_js)


def test_hints_appear_for_plain_link(hints):
    assert hint_count(hints) >= 1
    assert hint_labels_over(hints, "return document.getElementById('plain')")


@pytest.mark.xfail(strict=True, reason="phase 4: hints do not reach open shadow roots")
def test_hints_cover_shadow_button(hints):
    assert hint_labels_over(
        hints, "return document.getElementById('host').shadowRoot.getElementById('shadowbtn')")


@pytest.mark.xfail(strict=True, reason="phase 4: hints do not reach same-origin iframes")
def test_hints_cover_iframe_link(hints):
    assert hint_labels_over(
        hints,
        "var f=document.getElementById('frame');var r=f.contentDocument.getElementById('framelink')"
        ".getBoundingClientRect();var fr=f.getBoundingClientRect();"
        "return {getBoundingClientRect:()=>({left:fr.left+r.left,right:fr.left+r.right,"
        "top:fr.top+r.top,bottom:fr.top+r.bottom})}")


@pytest.mark.xfail(strict=True, reason="phase 4: hints ignore addEventListener/cursor:pointer divs")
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


@pytest.mark.xfail(strict=True, reason="phase 5: CRT tint still alters img colours")
def test_media_img_untouched(nixfox_loaded, page):
    d = page("media.html")
    time.sleep(1.5)
    assert close(pixel(d, "img")), pixel(d, "img")


def test_media_video_untouched(nixfox_loaded, page):
    d = page("media.html")
    time.sleep(2)
    assert close(pixel(d, "vid"), tol=30), pixel(d, "vid")


@pytest.mark.skip(reason="Space e drives the AutoConfig chrome bridge / sidebar, which is not observable headless; passes vacuously")
def test_space_e_keeps_focus(inputs):
    inputs.find_element(By.TAG_NAME, "body").click()
    inputs.execute_script("var b=document.createElement('button');b.id='fb';b.textContent='x';"
                          "document.body.appendChild(b);b.focus();")
    ActionChains(inputs).send_keys(" ").pause(0.05).send_keys("e").perform()
    time.sleep(0.5)
    assert inputs.execute_script("return document.activeElement&&document.activeElement.id") == "fb"
