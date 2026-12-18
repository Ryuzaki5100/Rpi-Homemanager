"""Nixfox.app bundle checks (no GUI): names, icon, launcher, activation step."""
import plistlib
import re
import subprocess
import sys
from pathlib import Path

import pytest

pytestmark = pytest.mark.skipif(sys.platform != "darwin", reason="macOS app bundle")

REPO = Path(__file__).resolve().parents[2]
ATTR = ".#homeConfigurations.ryuzaki-aarch64-darwin.activationPackage"


@pytest.fixture(scope="module")
def activation():
    out = subprocess.run(["nix", "build", "--no-link", "--print-out-paths", ATTR],
                         cwd=REPO, capture_output=True, text=True, check=True).stdout.split()[-1]
    return Path(out)


@pytest.fixture(scope="module")
def script(activation):
    return (activation / "activate").read_text()


@pytest.fixture(scope="module")
def app(script):
    m = re.search(r"/nix/store/[a-z0-9]+-nixfox-app/Applications/Nixfox\.app", script)
    assert m, "activation script does not reference Nixfox.app"
    return Path(m.group(0))


def test_info_plist(app):
    d = plistlib.loads((app / "Contents/Info.plist").read_bytes())
    assert d["CFBundleName"] == "Nixfox"
    assert d["CFBundleDisplayName"] == "Nixfox"
    assert d["CFBundleIconFile"] == "nixfox.icns"
    assert "CFBundleIconName" not in d
    assert d["CFBundleExecutable"] == "firefox"


def test_icon_is_icns(app):
    data = (app / "Contents/Resources/nixfox.icns").read_bytes()
    assert data[:4] == b"icns"
    assert int.from_bytes(data[4:8], "big") == len(data)
    assert b"\x89PNG" in data


def test_bundle_is_self_contained(app):
    exe = app / "Contents/MacOS/firefox"
    assert (app / "Contents/MacOS/.firefox-old").is_file()
    assert not (app / "Contents/Info.plist").is_symlink()
    text = exe.read_text()
    assert '"$(cd "$(dirname "$0")" && pwd)/.firefox-old"' in text
    assert "Firefox ESR.app" not in text.split("exec ")[-1]
    # the wrapper still pins the managed profile root
    assert "MOZ_APP_DATA=" in text and ".config/firefox" in text


def test_launcher_runs(app):
    out = subprocess.run([str(app / "Contents/MacOS/firefox"), "--version"],
                         capture_output=True, text=True, check=True).stdout
    assert "Firefox" in out and "esr" in out


def test_activation_installs_and_indexes(script):
    assert "Applications/Nixfox.app" in script
    assert "/bin/cp -R" in script
    assert "mdimport" in script
