{
  lib,
  stdenv,
  zip,
  srcDir,
  themesJs,
  keymapJs,
  glyphJs,
  startConfigJs,
  fontCss,
  xtermJs,
  xtermAddonFit,
  xtermAddonWebgl,
  addonId ? "nixfox@ryuzaki.dev",
  version ? "0.1.0",
}:
stdenv.mkDerivation {
  pname = "nixfox-extension";
  inherit version;
  dontUnpack = true;
  nativeBuildInputs = [ zip ];
  buildPhase = ''
    runHook preBuild
    mkdir -p build
    cp -r ${srcDir}/. build/
    chmod -R u+w build
    cp ${themesJs} build/shared/themes.js
    cp ${keymapJs} build/shared/keymap.js
    cp ${glyphJs} build/shared/glyph-data.js
    cp ${startConfigJs} build/shared/start-config.js
    cp ${fontCss} build/shared/font.css
    mkdir -p build/vendor/xterm
    tar -xzf ${xtermJs} -C build/vendor/xterm --strip-components=2 \
      package/lib/xterm.js package/css/xterm.css
    tar -xzf ${xtermAddonFit} -C build/vendor/xterm --strip-components=2 \
      package/lib/addon-fit.js
    tar -xzf ${xtermAddonWebgl} -C build/vendor/xterm --strip-components=2 \
      package/lib/addon-webgl.js
    mkdir -p "dist/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}"
    (cd build && zip -qr -X "../dist/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/${addonId}.xpi" .)
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    mkdir -p "$out"
    cp -r dist/share "$out/"
    runHook postInstall
  '';
  passthru = {
    inherit addonId;
    addonVersion = version;
    addonFileName = "${addonId}.xpi";
  };
  meta = {
    description = "NIXFOX retro CRT WebExtension (start page, tab tree, palette, MRU HUD)";
    platforms = lib.platforms.all;
  };
}
