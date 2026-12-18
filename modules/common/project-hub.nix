{ config, project-hub, ... }:

# `hub`: per-project dashboard (tasks, runs, PRs, media, approvals, metrics)
# that reads the work ledger. Source: ~/projects/project-hub (flake input).
{
  imports = [ project-hub.homeManagerModules.hub ];

  programs.hub = {
    enable = true;
    serve.enable = true;
    projects = [ "${config.home.homeDirectory}/roblox/backrooms-loop-trial" ];
  };
}
