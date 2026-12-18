{ lib, stdenv, swift }:
# Accessibility-API window tiler (Swift, nixpkgs toolchain). macOS only.
stdenv.mkDerivation {
  pname = "nixfox-tile";
  version = "0.1.0";
  dontUnpack = true;
  nativeBuildInputs = [ swift ];
  buildPhase = ''
    runHook preBuild
    swiftc -O -o nixfox-tile ${../scripts/nixfox-tile.swift} \
      -framework AppKit -framework ApplicationServices
    runHook postBuild
  '';
  installPhase = ''
    runHook preInstall
    install -Dm755 nixfox-tile "$out/bin/nixfox-tile"
    runHook postInstall
  '';
  meta = {
    description = "Tile the NIXFOX window and a Ghostty window via macOS Accessibility";
    mainProgram = "nixfox-tile";
    platforms = lib.platforms.darwin;
  };
}
