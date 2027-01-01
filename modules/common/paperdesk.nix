{ config, lib, pkgs, paperdesk, ... }:

# PaperDesk: a small desktop in the terminal, for SSH clients. Start it with
# `desk`, stop it with `desk stop`.
#
# The finished program comes from the project's own binary cache, which GitHub
# fills after every tested change. Nix only uses that cache once the machine
# trusts it: `make paperdesk-cache`, once per machine. `update-paperdesk` gets
# the newest version.
#
# What is changed inside the desktop is kept in
# ~/.config/paperdesk/settings.toml and goes before the settings here.
{
  imports = [ paperdesk.homeManagerModules.default ];

  programs.paperdesk.enable = true;

  # `desk` in fish, whatever else of that name may be on the PATH
  programs.fish.shellAliases.desk = lib.getExe config.programs.paperdesk.package;

  # on the Pi it also lies in ~/paperdesk
  home.file.paperdesk = lib.mkIf pkgs.stdenv.hostPlatform.isLinux {
    source = config.programs.paperdesk.package;
  };
}
