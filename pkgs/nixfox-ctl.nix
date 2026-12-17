{ lib, stdenv, python3, makeWrapper }:
stdenv.mkDerivation {
  pname = "nixfox-ctl";
  version = "0.1.0";
  dontUnpack = true;
  nativeBuildInputs = [ makeWrapper ];
  installPhase = ''
    runHook preInstall
    mkdir -p "$out/bin" "$out/libexec/nixfox"
    cp ${../scripts/nixfox_ctl.py} "$out/libexec/nixfox/nixfox_ctl.py"
    makeWrapper ${python3}/bin/python3 "$out/bin/nixfox-ctl" \
      --add-flags "$out/libexec/nixfox/nixfox_ctl.py"
    makeWrapper ${python3}/bin/python3 "$out/bin/nixfox-native-host" \
      --add-flags "$out/libexec/nixfox/nixfox_ctl.py native"
    runHook postInstall
  '';
  meta = {
    description = "NIXFOX runtime state, CRT knob, PTY terminal host and system-info helper";
    mainProgram = "nixfox-ctl";
    platforms = lib.platforms.all;
  };
}
