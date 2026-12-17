"""CRT-behind-content tests: media pixels exact, glass shows the CRT, text tint.

Screenshots are taken in CHROME context so the chrome-painted CRT layers
(scanlines/vignette/tint on #tabbrowser-tabpanels) are part of the image.
"""
import io
import re
import shutil
import time

import pytest
from PIL import Image

from conftest import SOLID

MEDIA = ["img", "vid", "cv", "ifr", "bgimg"]
STATUSBAR = 45  # bottom px of the viewport covered by the vim statusbar


def chrome_shot(d):
    """Return (image, scale, (left, top)) of the content area in the window shot."""
    with d.context(d.CONTEXT_CHROME):
        off = d.execute_script(
            "var b=gBrowser.selectedBrowser.getBoundingClientRect();"
            "return [b.left,b.top,window.innerWidth]")
        im = Image.open(io.BytesIO(d.get_screenshot_as_png())).convert("RGB")
    return im, im.width / off[2], (off[0], off[1])


def rect_of(d, el_id):
    return d.execute_script(
        "var r=document.getElementById(arguments[0]).getBoundingClientRect();"
        "return [r.left,r.top,r.width,r.height]", el_id)


def patch(d, shot, el_id, inset=20, half=None):
    """Pixels in a patch around the element centre, or None if off-screen."""
    im, scale, (ox, oy) = shot
    x, y, w, h = rect_of(d, el_id)
    vh = d.execute_script("return innerHeight") - STATUSBAR
    cx, cy = x + w / 2, y + h / 2
    half = half or min(inset, w / 2 - 4, h / 2 - 4)
    vw = d.execute_script("return innerWidth")
    if cy - half < 0 or cy + half > vh or cx - half < 0 or cx + half > vw:
        return None
    px = []
    for yy in range(int((oy + cy - half) * scale), int((oy + cy + half) * scale), 2):
        for xx in range(int((ox + cx - half) * scale), int((ox + cx + half) * scale), 2):
            px.append(im.getpixel((xx, yy)))
    return px


def deviation(px, want=SOLID):
    return max(max(abs(p[k] - want[k]) for k in range(3)) for p in px)


def tol_for(el_id):
    return 6 if el_id == "vid" else 3


def load_media(page):
    d = page("media2.html")
    if shutil.which("ffmpeg"):
        deadline = time.time() + 8
        while time.time() < deadline:
            if d.execute_script("var v=document.getElementById('vid');return v.readyState>=2&&v.currentTime>0"):
                break
            time.sleep(0.2)
    time.sleep(1.5)  # let page-effects scan + frame marking settle
    return d


@pytest.mark.parametrize("el_id", MEDIA)
def test_media_pixels_exact(nixfox_loaded, page, el_id):
    if el_id == "vid" and not shutil.which("ffmpeg"):
        pytest.skip("no ffmpeg: solid.webm not generated")
    d = load_media(page)
    px = patch(d, chrome_shot(d), el_id)
    assert px, f"{el_id} not on screen"
    assert deviation(px) <= tol_for(el_id), (el_id, px[0], deviation(px))


def test_media_pixels_while_scrolling(nixfox_loaded, page):
    have_video = bool(shutil.which("ffmpeg"))
    d = load_media(page)
    checked = 0
    for step in range(8):
        d.execute_script("window.scrollBy(0, 12)")
        shot = chrome_shot(d)  # immediately: no settle, async scrolling in flight
        for el_id in MEDIA:
            if el_id == "vid" and not have_video:
                continue
            px = patch(d, shot, el_id)
            if px is None:
                continue
            checked += 1
            assert deviation(px) <= tol_for(el_id), (step, el_id, px[0], deviation(px))
    assert checked >= 20, checked


def force_glass(d, alpha="0%", text_tint=None):
    js = ("var s=document.documentElement.style;"
          "s.setProperty('--nf-transparency-on','1');"
          "s.setProperty('--nf-page-alpha',arguments[0]);"
          "s.setProperty('--nf-page-alpha-strong','100%');"
          "if(arguments[1]!==null)s.setProperty('--nf-text-tint',String(arguments[1]));")
    # The extension's own state message can land after our override: re-assert
    # until the page body is actually see-through.
    deadline = time.time() + 10
    while time.time() < deadline:
        d.execute_script(js, alpha, text_tint)
        time.sleep(0.5)
        if d.execute_script(
            "return document.documentElement.getAttribute('data-nf-page-glass')==='on'"
            "&&/\\/ 0\\)$|, 0\\)$/.test(getComputedStyle(document.body).backgroundColor)"
        ):
            break
    time.sleep(0.5)


def test_glass_shows_scanlines(nixfox_loaded, page):
    d = page("glass.html")
    force_glass(d)
    # Make the scanline layer unmistakable regardless of theme brightness.
    with d.context(d.CONTEXT_CHROME):
        d.execute_script(
            "var s=document.getElementById('main-window').style;"
            "s.setProperty('--nf-scanlines','1');s.setProperty('--nf-scanline','rgba(0,0,0,1)');"
            "s.setProperty('--nf-bg','#c8c8c8');s.setProperty('--nf-glass-pct','100%');")
    time.sleep(0.6)
    im, scale, (ox, oy) = chrome_shot(d)
    x, y, w, h = rect_of(d, "open")
    gs = [im.getpixel((int((ox + x + w / 2) * scale), int((oy + y + 40 + i) * scale)))[1]
          for i in range(12)]
    assert max(gs) - min(gs) >= 8, gs


def test_letterbox_opaque(nixfox_loaded, page):
    if not shutil.which("ffmpeg"):
        pytest.skip("no ffmpeg: solid.webm not generated")
    d = page("glass.html")
    force_glass(d)
    d.execute_script("document.documentElement.style.setProperty('--nf-page-alpha','0%')")
    time.sleep(0.8)
    assert d.execute_script("return document.getElementById('box').getAttribute('data-nf-media-frame')") == "1"
    assert d.execute_script("return getComputedStyle(document.getElementById('box')).backgroundColor") in (
        "rgb(0, 0, 0)", "color(srgb 0 0 0)")
    im, scale, (ox, oy) = chrome_shot(d)
    x, y, w, h = rect_of(d, "box")
    px = [im.getpixel((int((ox + x + 3 + dx) * scale), int((oy + y + 3 + dy) * scale)))
          for dx in range(0, 4) for dy in range(0, 4)]
    assert deviation(px, (0, 0, 0)) <= 8, px[:3]


def parse_rgb(text):
    nums = [float(n) for n in re.findall(r"-?\d*\.?\d+", text)]
    if text.startswith("color("):
        nums = [n * 255 for n in nums[:3]]
    return nums[:3]


def test_text_tint_knob(nixfox_loaded, page):
    d = page("glass.html")
    force_glass(d, text_tint=0)
    d.execute_script("document.documentElement.style.setProperty('--nf-accent','rgb(255, 176, 0)')")
    color = lambda: parse_rgb(d.execute_script(
        "return getComputedStyle(document.getElementById('txt')).color"))
    accent = parse_rgb(d.execute_script(
        "var e=document.createElement('i');e.style.color='var(--nf-accent)';"
        "document.body.appendChild(e);var c=getComputedStyle(e).color;e.remove();return c"))
    base = color()
    assert all(abs(a - b) <= 2 for a, b in zip(base, [255, 255, 255])), base
    d.execute_script("document.documentElement.style.setProperty('--nf-text-tint','0.6')")
    time.sleep(0.4)
    tinted = color()
    dist = lambda c: sum(abs(a - b) for a, b in zip(c, accent))
    assert dist(tinted) < dist(base) - 30, (base, tinted, accent)
    d.execute_script("document.documentElement.style.setProperty('--nf-text-tint','0')")
    time.sleep(0.4)
    assert all(abs(a - b) <= 2 for a, b in zip(color(), base)), color()
