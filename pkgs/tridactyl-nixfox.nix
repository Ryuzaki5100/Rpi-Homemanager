{
  lib,
  stdenv,
  fetchurl,
  unzip,
  zip,
  python3,
}:
# Tridactyl from AMO with its `chrome_url_overrides.newtab` removed so the
# NIXFOX WebExtension owns the new-tab page. Tridactyl's content scripts cannot
# run inside another extension's page anyway; the start page implements its own
# palette + MRU shortcuts. Re-signing is not required: ESR runs with
# xpinstall.signatures.required=false in the managed NIXFOX profile.
let
  addonId = "tridactyl.vim@cmcaine.co.uk";
  version = "1.25.2";
in
stdenv.mkDerivation {
  pname = "tridactyl";
  inherit version;

  src = fetchurl {
    name = "tridactyl-${version}.xpi";
    url = "https://addons.mozilla.org/firefox/downloads/file/5404885/tridactyl_vim-1.25.2.xpi";
    hash = "sha256-d6Dc3wtq/hcI+72QxVWOxLk7gcVWgDVMory24+zZa/k=";
  };

  dontUnpack = true;
  nativeBuildInputs = [
    unzip
    zip
    python3
  ];

  buildPhase = ''
    runHook preBuild
    mkdir -p xpi
    unzip -q "$src" -d xpi
    chmod -R u+w xpi
    python3 - <<'PY'
    import json
    p = "xpi/manifest.json"
    with open(p) as f:
        manifest = json.load(f)
    manifest.pop("chrome_url_overrides", None)
    with open(p, "w") as f:
        json.dump(manifest, f, separators=(",", ":"))
    PY
    outxpi="$PWD/dist/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/${addonId}.xpi"
    mkdir -p "$(dirname "$outxpi")"
    (cd xpi && zip -qr -X "$outxpi" .)
    runHook postBuild
  '';

  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    cp -r dist/share "$out/"
    runHook postInstall
  '';

  passthru = {
    inherit addonId version;
    addonVersion = version;
    addonFileName = "${addonId}.xpi";
  };

  meta = {
    description = "Tridactyl — Vim keybindings for Firefox (NIXFOX new-tab patch)";
    platforms = lib.platforms.all;
  };
}
