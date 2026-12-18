"""`:help` pages: topic opening, the tiling key table, j/k/q navigation, and the
docs/ -> help bundle staying in sync."""
import pathlib
import subprocess
import sys
import time

import pytest
from selenium.common.exceptions import NoSuchWindowException
from selenium.webdriver import ActionChains

from test_start import chrome, ext_async, uuid, wait  # noqa: F401

def _press_q(d):
    try:
        ActionChains(d).send_keys("q").perform()
    except NoSuchWindowException:
        pass  # the key closed the tab under the key-up


ROOT = pathlib.Path(__file__).resolve().parents[2]


def test_help_bundle_in_sync_with_docs():
    res = subprocess.run([sys.executable, "-B", str(ROOT / "scripts" / "nixfox_help_build.py"), "--check"],
                         capture_output=True, text=True)
    assert res.returncode == 0, res.stderr


def _open_help(d, uuid, line):
    d.get(f"moz-extension://{uuid}/start/start.html")
    start_handle = d.current_window_handle
    before = set(d.window_handles)
    res = ext_async(d, "browser.runtime.sendMessage({type:'vimCommand', line:arguments[0]}).then(done)", line)
    assert res and res.get("ok"), res
    new = wait(lambda: set(d.window_handles) - before)
    assert new, "help tab did not open"
    d.switch_to.window(new.pop())
    return start_handle


def test_help_tiling_opens_page_with_key_table_and_nav(driver, uuid):
    d = driver
    d.set_window_size(1280, 800)
    start = _open_help(d, uuid, ":help tiling")
    try:
        assert wait(lambda: d.execute_script("return document.documentElement.getAttribute('data-help-ready')"))
        assert d.execute_script("return document.documentElement.getAttribute('data-help-topic')") == "tiling"
        assert d.execute_script("return document.querySelectorAll('#doc table').length") >= 2
        assert d.execute_script("return document.getElementById('doc').textContent.includes('Alt+Shift+h/j/k/l')")
        assert d.execute_script("return document.querySelectorAll('#doc code').length") > 20
        assert "**" not in d.execute_script("return document.getElementById('doc').textContent")
        assert d.execute_script("return [...document.querySelectorAll('#doc strong')].some(e => e.textContent === 'real browser tab')")
        d.set_window_size(1600, 900)
        assert d.execute_script("return document.getElementById('doc').getBoundingClientRect().width / window.innerWidth") >= 0.9
        assert d.execute_script("""const c=document.querySelector('#doc td:first-child code');
          return c.getBoundingClientRect().height <= parseFloat(getComputedStyle(c).lineHeight) + 2""")
        assert d.execute_script("return getComputedStyle(document.querySelector('#doc td code')).whiteSpace") == "nowrap"
        assert d.execute_script("return !!document.querySelector('#doc script, #doc img, #doc [onclick]')") is False
        assert d.execute_script("const e=document.getElementById('doc');return e.scrollHeight>e.clientHeight")
        top = lambda: d.execute_script("return document.getElementById('doc').scrollTop")
        assert top() == 0
        ActionChains(d).send_keys("j", "j", "j").perform()
        assert wait(lambda: top() > 0)
        y = top()
        ActionChains(d).send_keys("k").perform()
        assert wait(lambda: top() < y)
        ActionChains(d).send_keys("G").perform()
        assert wait(lambda: top() > y)
        ActionChains(d).send_keys("g", "g").perform()
        assert wait(lambda: top() == 0)
        # untrusted key events are ignored
        d.execute_script("document.dispatchEvent(new KeyboardEvent('keydown',{key:'j',bubbles:true}))")
        time.sleep(0.3)
        assert top() == 0
        n = len(d.window_handles)
        _press_q(d)
        assert wait(lambda: len(d.window_handles) == n - 1)
    finally:
        try:
            d.switch_to.window(start)
        except Exception:
            d.switch_to.window(d.window_handles[0])


def test_help_lists_topics_and_rejects_unknown(driver, uuid):
    d = driver
    start = _open_help(d, uuid, ":help")
    try:
        assert wait(lambda: d.execute_script("return document.documentElement.getAttribute('data-help-topic')") == "index")
        assert d.execute_script("return !!document.querySelector('#doc [data-topic=tiling]')")
        d.execute_script("document.querySelector('#doc [data-topic=tiling]').click()")
        time.sleep(0.2)
        # synthetic clicks are ignored; the real key opens the topic
        ActionChains(d).send_keys("1").perform()
        assert wait(lambda: d.execute_script("return document.documentElement.getAttribute('data-help-topic')") == "tiling")
        res = ext_async(d, "browser.runtime.sendMessage({type:'vimCommand', line:':help nosuch'}).then(done)")
        assert res["ok"] is False and "tiling" in res["error"]
        n = len(d.window_handles)
        _press_q(d)
        assert wait(lambda: len(d.window_handles) == n - 1)
    finally:
        try:
            d.switch_to.window(start)
        except Exception:
            d.switch_to.window(d.window_handles[0])
