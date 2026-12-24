{ config, pkgs, lib, ... }:

# iPad as the only screen of a headless Mac, over Sidecar. Sidecar closes itself
# when it would be the sole display, so `vdisplay` keeps a virtual monitor alive
# while no physical one is attached, and a periodic agent (re)connects the iPad.
let
  cfg = config.services.ipadDisplay;

  sidecar-launcher = pkgs.stdenvNoCC.mkDerivation {
    pname = "sidecar-launcher";
    version = "1.2";
    src = pkgs.fetchurl {
      url = "https://github.com/Ocasio-J/SidecarLauncher/releases/download/1.2/SidecarLauncher.zip";
      hash = "sha256-/D34Fjn0AKr/m0S6IGUM9W7y9zoDO5J7vjeMs8c7l2Q=";
    };
    nativeBuildInputs = [ pkgs.unzip ];
    sourceRoot = ".";
    # Keep the binary byte-identical so its code signature stays valid.
    dontFixup = true;
    installPhase = "install -Dm755 SidecarLauncher $out/bin/SidecarLauncher";
    meta = {
      homepage = "https://github.com/Ocasio-J/SidecarLauncher";
      license = lib.licenses.mit;
      platforms = lib.platforms.darwin;
    };
  };

  vdisplay = pkgs.runCommandCC "ipad-vdisplay" { } ''
    mkdir -p $out/bin
    $CC -fobjc-arc -O1 -Wall ${./ipad-display/vdisplay.m} \
      -framework AppKit -framework CoreGraphics -o $out/bin/vdisplay
  '';

  ipad-display = pkgs.writeShellScriptBin "ipad-display" ''
    LAUNCHER=${sidecar-launcher}/bin/SidecarLauncher
    VDISPLAY=${vdisplay}/bin/vdisplay
    DEVICE=${lib.escapeShellArg (if cfg.deviceName == null then "" else cfg.deviceName)}
    ${builtins.readFile ./ipad-display/ipad-display.sh}
  '';
in
{
  options.services.ipadDisplay = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Use an iPad as this Mac's screen, also with no monitor attached.";
    };
    deviceName = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Name of the iPad to connect; null uses the first reachable one.";
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ ipad-display ];

    launchd.agents.ipad-vdisplay = {
      enable = true;
      config = {
        ProgramArguments = [ "${vdisplay}/bin/vdisplay" ];
        RunAtLoad = true;
        KeepAlive = true;
        ProcessType = "Interactive";
        StandardErrorPath = "${config.home.homeDirectory}/Library/Logs/ipad-vdisplay.log";
      };
    };

    launchd.agents.ipad-display = {
      enable = true;
      config = {
        ProgramArguments = [ "${ipad-display}/bin/ipad-display" "auto" ];
        RunAtLoad = true;
        StartInterval = 20;
      };
    };
  };
}
