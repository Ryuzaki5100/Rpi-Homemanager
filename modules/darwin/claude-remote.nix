{ config, pkgs, lib, ... }:

# A Claude Code Remote Control server started at login, so a headless Mac can be
# helped from the phone, plus a fallback that joins a phone hotspot when offline.
let
  cfg = config.services.claudeRemote;
  home = config.home.homeDirectory;

  claude-remote = pkgs.writeShellScriptBin "claude-remote" ''
    CLAUDE=${home}/.nix-profile/bin/claude
    DIR=${lib.escapeShellArg cfg.directory}
    ${builtins.readFile ./claude-remote/claude-remote.sh}
  '';
  log = "${home}/Library/Logs/claude-remote.log";
in
{
  options.services.claudeRemote = {
    enable = lib.mkOption {
      type = lib.types.bool;
      default = true;
      description = "Install claude-remote; it stays inactive until `claude-remote on`.";
    };
    directory = lib.mkOption {
      type = lib.types.str;
      default = "${home}/dotfiles";
      description = "Folder the session works in; Claude Code must already trust it.";
    };
  };

  config = lib.mkIf cfg.enable {
    home.packages = [ claude-remote ];

    launchd.agents.claude-remote = {
      enable = true;
      config = {
        ProgramArguments = [ "${claude-remote}/bin/claude-remote" "run" ];
        RunAtLoad = true;
        # `run` exits 0 when turned off, which leaves it stopped.
        KeepAlive.SuccessfulExit = false;
        ThrottleInterval = 30;
        EnvironmentVariables.PATH = lib.concatStringsSep ":" [
          "${home}/.nix-profile/bin"
          "/nix/var/nix/profiles/default/bin"
          "/usr/bin"
          "/bin"
          "/usr/sbin"
          "/sbin"
        ];
        StandardOutPath = log;
        StandardErrorPath = log;
      };
    };

    launchd.agents.claude-remote-wifi = {
      enable = true;
      config = {
        ProgramArguments = [ "${claude-remote}/bin/claude-remote" "wifi" ];
        RunAtLoad = true;
        StartInterval = 60;
        StandardOutPath = log;
        StandardErrorPath = log;
      };
    };
  };
}
