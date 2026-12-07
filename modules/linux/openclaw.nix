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
#   - the Telegram bot token (~/.config/openclaw/telegram-token, a regular
#     0600 file; OpenClaw rejects a symlinked tokenFile)
#   - the model API key file referenced below
#   - automation run history (the job *definitions* are reconciled from Nix)
#
# Adding an ability = dropping a file in ./openclaw/workflows/ (see README there
# and jobs.nix / ops.nix). Each workflow can contribute a forum topic prompt,
# skills, a Telegram command, sandbox binds/packages/secrets and scheduled
# automations; this module folds them all in.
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

  # --- Telegram + workflows --------------------------------------------------
  ids = import ./openclaw/telegram-ids.nix;
  haveOwner = ids.ownerId != null;
  haveGroup = ids.groupId != null;

  workflowDir = ./openclaw/workflows;
  workflows = map (f: import (workflowDir + "/${f}") { inherit home pkgs lib; }) (
    builtins.filter (f: lib.hasSuffix ".nix" f) (builtins.attrNames (builtins.readDir workflowDir))
  );
  wf = attr: lib.concatMap (w: w.${attr} or [ ]) workflows;
  topicId = w: ids.topics.${w.topic or ""} or null;

  # Per-topic config for every workflow whose topic id is known.
  topicConfig = lib.listToAttrs (
    lib.concatMap (
      w:
      lib.optional (topicId w != null) {
        name = toString (topicId w);
        value = lib.filterAttrs (_: v: v != null) {
          requireMention = false;
          systemPrompt = w.systemPrompt or null;
          skills = w.skills or null;
        };
      }
    ) workflows
  );

  secretFiles = lib.foldl' (acc: w: acc // (w.secrets or { })) { } workflows;
  secretsDir = "${home}/.openclaw/sandbox-secrets";

  sandboxImage = pkgs.openclaw-sandbox-image.override {
    extraPackages = wf "sandboxPackages";
  };

  # Declared automations, flattened for scripts/openclaw-automations-sync.py.
  automations = lib.concatMap (
    w:
    map (
      a:
      {
        workflow = w.name;
        session = "isolated";
      }
      // lib.optionalAttrs haveGroup {
        channel = "telegram";
        to = ids.groupId;
      }
      // lib.optionalAttrs (haveGroup && topicId w != null) { threadId = topicId w; }
      // a
    ) (w.automations or [ ])
  ) workflows;
  automationsJson = pkgs.writeText "openclaw-automations.json" (builtins.toJSON automations);
in
{
  imports = [ nix-openclaw.homeManagerModules.openclaw ];

  # The generated unit appends to /tmp/openclaw/openclaw-gateway.log, which is
  # gone after a reboot; systemd then fails the unit with 209/STDOUT before
  # OpenClaw even starts. Log into the persistent (0700) state dir instead.
  systemd.user.services.openclaw-gateway.Service.StandardOutput =
    lib.mkForce "append:${home}/.openclaw/logs/gateway.log";
  systemd.user.services.openclaw-gateway.Service.StandardError =
    lib.mkForce "append:${home}/.openclaw/logs/gateway.log";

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
      run mkdir -p "${home}/.openclaw/logs"
      run chmod 700 "${home}/.openclaw" "${home}/.openclaw/workspace" "${home}/.openclaw/logs"
      run mkdir -p "${home}/repos"
    '';

  # Workflow secrets: copy each declared file into a private dir that is
  # bind-mounted read-only at /home/sandbox/secrets (exported as env vars by
  # the image's /etc/sandbox-env.sh). Stale entries are removed.
  #
  # Ownership: the sandbox binds are idmapped, so host uid 1000 (the owner) is
  # seen as uid 1000 inside and can read 0400 files. Do NOT chown these through
  # `podman unshare`: that lands on host uid 999, which the sandbox cannot read
  # (this silently broke $FIRECRAWL_API_KEY and the git deploy key).
  home.activation.openclawSandboxSecrets =
    lib.hm.dag.entryAfter [ "openclawStatePermissions" ] ''
      run mkdir -p "${secretsDir}"
      # 755 so sandbox uid 1000 can list it; ~/.openclaw itself stays 0700.
      run chmod 755 "${secretsDir}"
      run find "${secretsDir}" -mindepth 1 -maxdepth 1 -type f -delete
      ${lib.concatStrings (
        lib.mapAttrsToList (name: src: ''
          if [ -r "${src}" ]; then
            run install -m 400 "${src}" "${secretsDir}/${name}"
          else
            warnEcho "openclaw: secret ${name} source ${src} missing; skipped"
          fi
        '') secretFiles
      )}
    '';

  # OpenClaw refuses to bind-mount ~/.ssh (a credential path). Keep a dedicated
  # copy under the private state dir and expose that to the sandbox instead.
  home.activation.openclawGitIdentity =
    lib.hm.dag.entryAfter [ "openclawStatePermissions" ] ''
      run mkdir -p "${home}/.openclaw/git"
      # The mounted path must exist for the sandbox bind, so it is always
      # (re)created. Always rm first: a copy left at the wrong owner (e.g. the
      # host uid written by the retired `podman unshare chown`) stays
      # unreadable inside the sandbox even after a fresh install over it.
      gitKey=""
      for cand in \
        "${home}/.ssh/id_ed25519" \
        "${home}/.ssh/id_ed25519_github" \
        "${home}/.ssh/github_ed25519" \
        "${home}/.ssh/id_ecdsa" \
        "${home}/.ssh/id_rsa"; do
        if [ -r "$cand" ]; then gitKey="$cand"; break; fi
      done
      run rm -f "${home}/.openclaw/git/deploy_key"
      if [ -n "$gitKey" ]; then
        run install -m 400 "$gitKey" "${home}/.openclaw/git/deploy_key"
      else
        warnEcho "openclaw: no readable SSH key in ~/.ssh (checked id_ed25519, id_ed25519_github, github_ed25519, id_ecdsa, id_rsa); sandbox git push will fail"
        run touch "${home}/.openclaw/git/deploy_key"
        run chmod 400 "${home}/.openclaw/git/deploy_key"
      fi
      if [ -r "${home}/.ssh/known_hosts" ]; then
        run install -m 644 "${home}/.ssh/known_hosts" "${home}/.openclaw/git/known_hosts"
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
        image=${sandboxImage}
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

  # Reconcile workflow automations with the gateway's job store after every
  # start and every rebuild (the unit changes whenever the JSON does).
  systemd.user.services.openclaw-automations-sync = {
    Unit = {
      Description = "Sync Nix-declared OpenClaw automations";
      After = [ "openclaw-gateway.service" ];
      Requires = [ "openclaw-gateway.service" ];
      PartOf = [ "openclaw-gateway.service" ];
      X-Restart-Triggers = [ "${automationsJson}" ];
    };
    Service = {
      Type = "oneshot";
      RemainAfterExit = true;
      Restart = "on-failure";
      RestartSec = "60s";
      Environment = [ "OPENCLAW_BIN=${home}/.nix-profile/bin/openclaw" ];
      ExecStart = "${pkgs.python3}/bin/python3 ${../../scripts/openclaw-automations-sync.py} ${automationsJson}";
    };
    Install.WantedBy = [ "openclaw-gateway.service" ];
  };

  programs.openclaw = {
    enable = true;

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
      # Local gateway (loopback:18789). Telegram (long polling, outbound
      # only) is the only ingress; no public listener is opened.
      gateway.mode = "local";

      agents.defaults = {
        model = "opencode-go/deepseek-v4-pro";

        # Models selectable from chat with the native /model command
        # ("/model flash", "/model pro"; "/model" alone shows the current one).
        # The choice is per conversation; /new or /reset returns to the default.
        models = {
          "opencode-go/deepseek-v4-pro".alias = "pro";
          "opencode-go/deepseek-v4.1-flash".alias = "flash";
        };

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
              # Mount the directory, not the individual files: a file bind
              # pins the inode, so a running sandbox keeps seeing the old key
              # after activation replaces it. A directory mount picks up the
              # new files immediately (same as the secrets mount).
              "${home}/.openclaw/git:/home/sandbox/git-identity:ro"
              "${home}/.gitconfig:/home/sandbox/.gitconfig:ro"
              "${secretsDir}:/home/sandbox/secrets:ro"
            ] ++ wf "binds";
            env = {
              GIT_SSH_COMMAND = "ssh -i /home/sandbox/git-identity/deploy_key -o UserKnownHostsFile=/home/sandbox/git-identity/known_hosts -o BatchMode=yes -o StrictHostKeyChecking=yes";
            };
          };
        };
      };

      # Telegram bot (separate identity, so replies notify). Until ownerId is
      # filled in telegram-ids.nix the bot accepts DM pairing requests only
      # (approve with `openclaw pairing approve telegram <CODE>`); afterwards
      # it is allowlist-only. Groups are ignored until groupId is set.
      # Owner-only native commands (/model, /new, /status, ...).
      commands.ownerAllowFrom = lib.optional haveOwner "telegram:${ids.ownerId}";

      channels.telegram = {
        enabled = true;
        tokenFile = "${home}/.config/openclaw/telegram-token";
        dmPolicy = if haveOwner then "allowlist" else "pairing";
        groupPolicy = "allowlist";
        streaming.mode = "progress";
        customCommands = map (w: w.command) (builtins.filter (w: w ? command) workflows);
      }
      // lib.optionalAttrs haveOwner {
        allowFrom = [ ids.ownerId ];
        groupAllowFrom = [ ids.ownerId ];
      }
      // lib.optionalAttrs haveOwner {
        # Any group the bot is added to is admitted, but groupAllowFrom keeps
        # it owner-only. "*" survives Telegram changing the chat id when a
        # group is upgraded (e.g. turning Topics on makes it a -100… supergroup).
        groups = {
          "*".requireMention = false;
        }
        // lib.optionalAttrs haveGroup {
          ${ids.groupId} = {
            requireMention = false;
            topics = topicConfig;
          };
        };
      };
    };
  };
}
