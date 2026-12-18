"""Popups with text inputs must accept every printable key even on pages whose
own shortcuts preventDefault everything (the lowercase-`r` bug)."""
import time

import pytest
from selenium.webdriver import ActionChains
from selenium.webdriver.common.keys import Keys

from conftest import ov_js, ov_root, vim_js

# j followed by k/l is the jk/jl leave-input chord by design, so keep them apart
TEXT = "abcdefghixjxkxlmnopqrstuvwyzABC0123456789/?.-_ "


def wait(pred, timeout=6.0):
    end = time.time() + timeout
    while time.time() < end:
        try:
            v = pred()
            if v:
                return v
        except Exception:
            pass
        time.sleep(0.1)
    return False


def blur(d):
    d.execute_script("document.activeElement && document.activeElement.blur(); document.body.tabIndex=-1; document.body.focus();")
    time.sleep(0.2)


def open_palette(d):
    ActionChains(d).key_down(Keys.CONTROL).send_keys("p").key_up(Keys.CONTROL).perform()
    assert wait(lambda: ov_js(d, "var p=arguments[0].querySelector('.nf-palette');return !!p && !p.classList.contains('nf-hidden')"))
    return lambda: ov_js(d, "return arguments[0].querySelector('.nf-input').value")


def open_ex(d, cmd):
    ActionChains(d).send_keys(":").perform()
    assert wait(lambda: vim_js(d, "return !arguments[0].getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')"))
    ActionChains(d).send_keys(cmd).pause(0.1).send_keys(Keys.ENTER).perform()


def open_colorscheme(d):
    open_ex(d, "colorscheme")
    assert wait(lambda: ov_js(d, "return !!arguments[0].querySelector('[data-nf-cs-filter]') && arguments[0].activeElement === arguments[0].querySelector('[data-nf-cs-filter]')"))
    return lambda: ov_js(d, "return arguments[0].querySelector('[data-nf-cs-filter]').value")


def open_extensions(d):
    open_ex(d, "extensions")
    assert wait(lambda: ov_js(d, "return arguments[0].activeElement === arguments[0].querySelector('[data-nf-ext-input]')"))
    return lambda: ov_js(d, "return arguments[0].querySelector('[data-nf-ext-input]').value")


def open_cmdbar(d):
    ActionChains(d).send_keys(":").perform()
    assert wait(lambda: vim_js(d, "return !arguments[0].getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')"))
    return lambda: vim_js(d, "return arguments[0].getElementById('nf-vim-cmdinput').value")


def open_picker(d):
    ActionChains(d).key_down(Keys.CONTROL).send_keys("w").key_up(Keys.CONTROL).pause(0.15).send_keys("v").perform()
    assert wait(lambda: vim_js(d, "return !arguments[0].getElementById('nf-vim-cmdwrap').classList.contains('nf-vim-hidden')"))
    return lambda: vim_js(d, "return arguments[0].getElementById('nf-vim-cmdinput').value")


@pytest.mark.parametrize("opener", [open_palette, open_colorscheme, open_extensions, open_cmdbar, open_picker],
                         ids=lambda f: f.__name__)
def test_popup_input_accepts_every_printable_key(nixfox_loaded, driver, site, opener):
    d = driver
    d.get(f"{site}/aggressive.html")
    assert wait(lambda: d.execute_script("return !!document.getElementById('nixfox-vim-root')"))
    blur(d)
    read = opener(d)
    d.execute_script("window.__seen.length = 0")
    ActionChains(d).send_keys(TEXT).perform()
    time.sleep(0.4)
    got = read()
    seen = d.execute_script("return window.__seen")
    ActionChains(d).send_keys(Keys.ESCAPE).perform()
    assert got == TEXT, (got, seen)
    assert seen == [], seen
