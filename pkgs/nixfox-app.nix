{ lib, stdenv, runCommand, python3, firefox }:
# Nixfox.app: the FINAL wrapped Firefox ESR bundle (prefs, policies, extraPrefs,
# MOZ_APP_DATA all baked in) copied out of the store with its own name and icon,
# so Spotlight/Dock/Finder say "Nixfox". Fully dereferenced copy: the bundle must be
# self-contained because Firefox derives its bundle (and so Dock/menu-bar identity)
# from the path of the executable it is exec'd as.
#
# Unsigned, exactly like the upstream nixpkgs bundle (rcodesign cannot sign the
# script launcher either); the arm64 Mach-O files carry their linker ad-hoc signatures.
#
# Profile choice is untouched: the wrapper script still exports MOZ_APP_DATA
# (~/.config/firefox) and profiles.ini there marks `nixfox` as default.
let
  py = python3.withPackages (p: [ p.pillow ]);
in
runCommand "nixfox-app"
  {
    nativeBuildInputs = [ py ];
    src = firefox;
  }
  ''
    set -euo pipefail
    py=${py}/bin/python3
    mkdir -p icon "$out/Applications"
    $py ${../firefox/icon/make_icon.py} icon

    app="$out/Applications/Nixfox.app"
    cp -RL "$src/Applications/Firefox ESR.app" "$app"
    chmod -R u+w "$app"

    $py - "$app" icon/nixfox.icns <<'PY'
    import plistlib, shutil, sys
    app, icns = sys.argv[1:3]
    p = app + "/Contents/Info.plist"
    d = plistlib.load(open(p, "rb"))
    d["CFBundleName"] = "Nixfox"
    d["CFBundleDisplayName"] = "Nixfox"
    d["CFBundleIdentifier"] = "dev.ryuzaki.nixfox"
    d["CFBundleIconFile"] = "nixfox.icns"
    d.pop("CFBundleIconName", None)  # would select the Assets.car Firefox icon
    plistlib.dump(d, open(p, "wb"))
    shutil.copy(icns, app + "/Contents/Resources/nixfox.icns")
    PY

    # The wrapper script execs the store bundle's binary; point it at this bundle.
    exe="$app/Contents/MacOS/firefox"
    $py - "$exe" <<'PY'
    import re, sys
    p = sys.argv[1]
    s = open(p).read()
    s, n = re.subn(r'exec "/nix/store/[^"]*/Contents/MacOS/\.firefox-old"',
                   'exec "$(cd "$(dirname "$0")" && pwd)/.firefox-old"', s)
    assert n == 1
    open(p, "w").write(s)
    PY

    cp icon/icon_512.png $out/nixfox-icon-512.png
  ''
