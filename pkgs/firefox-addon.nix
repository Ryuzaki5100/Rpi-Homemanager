{ lib, stdenv, fetchurl }:
{
  pname,
  version,
  addonId,
  url,
  hash,
  description ? "Firefox add-on packaged for NIXFOX",
}:
stdenv.mkDerivation {
  inherit pname version;
  src = fetchurl {
    inherit url hash;
    name = "${pname}-${version}.xpi";
  };
  dontUnpack = true;
  dontBuild = true;
  installPhase = ''
    runHook preInstall
    mkdir -p "$out/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}"
    cp "$src" "$out/share/mozilla/extensions/{ec8030f7-c20a-464f-9b0e-13a3a9e97384}/${addonId}.xpi"
    runHook postInstall
  '';
  passthru = {
    inherit addonId;
    addonVersion = version;
    addonFileName = "${addonId}.xpi";
  };
  meta = {
    inherit description;
    platforms = lib.platforms.all;
  };
}
