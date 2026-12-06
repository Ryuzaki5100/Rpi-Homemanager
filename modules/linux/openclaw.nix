{ config, pkgs, lib, nix-openclaw, ... }:

# OpenClaw gateway, driven entirely by nix-openclaw (first-party Home Manager
# module). Linux-only: the module also supports macOS, but this machine only
# needs the always-on Raspberry Pi gateway.
#
# What is declarative here:
#   - the package (openclaw 2026.11.6 + the WhatsApp runtime plugin)
#   - ~/.openclaw/openclaw.json (Nix-owned; OPENCLAW_NIX_MODE=1 makes it
#     read-only at runtime, so edit this file and rebuild instead)
#   - the workspace bootstrap files (AGENTS/SOUL/TOOLS/IDENTITY/USER.md)
#   - the repo/skills exposure and the systemd user unit `openclaw-gateway`
#
# What stays mutable at runtime (by design):
#   - WhatsApp auth/session state under ~/.openclaw/ (survives rebuilds)
#   - the model API key file referenced below
#   - git working trees / pushed commits
let
  home = config.home.homeDirectory;
  skillDir = ../../skills;

  # Every SKILL.md-bearing directory in the repo becomes an OpenClaw skill.
  # The module copies them into a per-instance runtime dir and adds it to
  # skills.load.extraDirs, so the agent can invoke them itself.
  skillNames = builtins.attrNames (
    lib.filterAttrs
      (name: type: type == "directory" && builtins.pathExists (skillDir + "/${name}/SKILL.md"))
      (builtins.readDir skillDir)
  );
  skills = map (name: {
    inherit name;
    source = toString (skillDir + "/${name}");
  }) skillNames;
in
{
  imports = [ nix-openclaw.homeManagerModules.openclaw ];

  # Rootless Podman is the sandbox backend; keep it in the Nix profile (not
  # apt) and visible to the user as well as the gateway wrapper.
  home.packages = [ pkgs.podman ];

  # nix-openclaw generates the unit but no [Install] section, so Home Manager
  # never enables it at boot. Enable it explicitly.
  systemd.user.services.openclaw-gateway.Install.WantedBy = [ "default.target" ];

  # OpenClaw refuses a group/world-writable state ancestor (its temp-root
  # safety check). Home Manager's mkdir inherits the user umask (002), so the
  # directory lands at 0775; tighten it on activation and before each start.
  home.activation.openclawStatePermissions =
    lib.hm.dag.entryAfter [ "openclawDirs" ] ''
      run chmod 700 "${home}/.openclaw" "${home}/.openclaw/workspace"
      run mkdir -p "${home}/repos"
    '';

  # OpenClaw refuses to bind-mount ~/.ssh (a credential path). Keep a dedicated
  # copy under the private state dir and expose that to the sandbox instead.
  home.activation.openclawGitIdentity =
    lib.hm.dag.entryAfter [ "openclawStatePermissions" ] ''
      if [ -r "${home}/.ssh/id_ed25519" ]; then
        run mkdir -p "${home}/.openclaw/git"
        run install -m 600 "${home}/.ssh/id_ed25519" "${home}/.openclaw/git/deploy_key"
        if [ -r "${home}/.ssh/known_hosts" ]; then
          run install -m 644 "${home}/.ssh/known_hosts" "${home}/.openclaw/git/known_hosts"
        fi
      fi
    '';

  systemd.user.services.openclaw-gateway.Service.ExecStartPre = [
    "${pkgs.coreutils}/bin/chmod 700 ${home}/.openclaw ${home}/.openclaw/workspace"
  ];

  # Rootless Podman on a non-NixOS host lacks the NixOS-provided container
  # config. Supply the minimum: accept locally loaded images (no registry
  # signature policy) and give short names a default registry.
  xdg.configFile."containers/policy.json".text = builtins.toJSON {
    default = [ { type = "insecureAcceptAnything"; } ];
  };
  xdg.configFile."containers/registries.conf".text = ''
    unqualified-search-registries = ["docker.io"]
  '';

  # Load the Nix-built sandbox image into rootless Podman on first use / after
  # each image change. Keyed by the store path so a rebuild reloads it.
  systemd.user.services.openclaw-sandbox-image = {
    Unit.Description = "Load the OpenClaw sandbox image into Podman";
    Service = {
      Type = "oneshot";
      RemainAfterExit = true;
      ExecStart = "${pkgs.writeShellScript "load-openclaw-sandbox-image" ''
        set -euo pipefail
        image=${pkgs.openclaw-sandbox-image}
        stamp="''${XDG_CACHE_HOME:-$HOME/.cache}/openclaw/sandbox-image.stamp"
        mkdir -p "$(dirname "$stamp")"
        if [ "$(cat "$stamp" 2>/dev/null || true)" != "$image" ]; then
          ${pkgs.podman}/bin/podman load -i "$image"
          printf '%s\n' "$image" > "$stamp"
        fi
      ''}";
    };
    Install.WantedBy = [ "default.target" ];
  };

  systemd.user.services.openclaw-gateway.Unit = {
    Wants = [ "openclaw-sandbox-image.service" ];
    After = [ "openclaw-sandbox-image.service" ];
  };

  programs.openclaw = {
    enable = true;

    # WhatsApp (Baileys) ships as a runtime plugin, so it must be loaded here;
    # the corresponding account is configured under config.channels.whatsapp.
    runtimePlugins = [ "whatsapp" ];

    # Container engine used by the per-agent tool sandbox.
    runtimePackages = [ pkgs.podman ];

    # Values pointing at an existing regular file are read at gateway start.
    environment = {
      OPENCODE_API_KEY = "${home}/.config/openclaw/opencode-key";
      # Cheap win on the Pi: keep routine restarts in-process.
      OPENCLAW_NO_RESPAWN = "1";
    };

    # All repo skills (OpenCode/Claude-style SKILL.md) are exposed to OpenClaw.
    inherit skills;

    workspace.bootstrapFiles = {
      agents = ./openclaw/AGENTS.md;
      soul = ./openclaw/SOUL.md;
      tools = ./openclaw/TOOLS.md;
      identity = ./openclaw/IDENTITY.md;
      user = ./openclaw/USER.md;
    };

    config = {
      # Local gateway (loopback:18789). The WhatsApp channel is the only
      # ingress; no public listener is opened.
      gateway.mode = "local";

      agents.defaults = {
        model = "opencode-go/deepseek-v4-pro";

        # Every tool call (including DMs and groups) runs in a rootless Podman
        # container. The container gets network egress for git/curl and three
        # host mounts: the dotfiles repo, a general repo directory, and the
        # GitHub SSH identity (read-only).
        sandbox = {
          mode = "all";
          backend = "podman";
          scope = "agent";
          workspaceAccess = "rw";
          docker = {
            image = "openclaw-sandbox:nix";
            # Rootless Podman's default network; "slirp4netns" was removed.
            network = "pasta";
            readOnlyRoot = true;
            capDrop = [ "ALL" ];
            tmpfs = [ "/tmp" "/var/tmp" ];
            # The repo/SSH mounts are outside the default workspace root.
            dangerouslyAllowExternalBindSources = true;
            binds = [
              "${home}/dotfiles:/repos/dotfiles:rw"
              "${home}/repos:/repos/projects:rw"
              "${home}/.openclaw/git/deploy_key:/home/sandbox/git-identity/deploy_key:ro"
              "${home}/.openclaw/git/known_hosts:/home/sandbox/git-identity/known_hosts:ro"
              "${home}/.gitconfig:/home/sandbox/.gitconfig:ro"
            ];
            env = {
              GIT_SSH_COMMAND = "ssh -i /home/sandbox/git-identity/deploy_key -o UserKnownHostsFile=/home/sandbox/git-identity/known_hosts -o BatchMode=yes -o StrictHostKeyChecking=yes";
            };
          };
        };
      };

      channels.whatsapp = {
        enabled = true;
        # This account is the owner's own number (dedicated number mode was
        # not used), so self-chat has to be allowed.
        selfChatMode = true;
        dmPolicy = "allowlist";
        allowFrom = [ "+918939551177" ];
        # The "Openclaw" group is the primary conversation surface. Only the
        # owner may drive it; mention is not required so plain messages work.
        groupPolicy = "allowlist";
        groupAllowFrom = [ "+918939551177" ];
        groups."*".requireMention = false;
      };
    };
  };
}
