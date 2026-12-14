{
  config,
  lib,
  pkgs,
  job-autopilot,
  ...
}:

# job-autopilot: tailors a resume, drives the application in a real browser,
# asks you for missing facts, and submits only after you approve.
#   - macOS: Zen (Firefox) through geckodriver, visible window, started by hand
#     (`autopilot serve`, UI at http://localhost:8765).
#   - Pi: headless Chromium, systemd user unit, Telegram via the OpenClaw
#     "apply" topic (workflows/apply.nix).
# Runtime secrets (never in the store):
#   ~/.config/job-autopilot/api-token      generated on activation if missing
#   ~/.config/job-autopilot/anthropic-key  your Anthropic API key (Pi; the Mac
#                                          can use `ant auth login` instead)
let
  home = config.home.homeDirectory;
  isDarwin = pkgs.stdenv.hostPlatform.isDarwin;
  ids = import ../linux/openclaw/telegram-ids.nix;
  cfgDir = "${home}/.config/job-autopilot";
in
{
  imports = [ job-autopilot.homeManagerModules.default ];

  services.job-autopilot = {
    enable = true;
    runService = !isDarwin;
    settings = lib.mkMerge [
      {
        engine.api_token_file = "${cfgDir}/api-token";
        paths = {
          # Same path everywhere: the resume skills hard-code ~/job-search/my_resumes.
          my_resumes = "${home}/job-search/my_resumes";
          ledger_py = "${home}/dotfiles/skills/job-grabber/scripts/ledger.py";
          tailor_brief = "${home}/dotfiles/skills/job-grabber/templates/tailor-brief.md";
          compile_script = "${home}/dotfiles/skills/job-grabber/scripts/compile_resume.sh";
        };
      }
      (lib.mkIf isDarwin {
        browser.backend = "zen";
        llm = {
          provider = "anthropic";
          model = "claude-opus-5-5";
        };
        tailor.command = [
          "claude"
          "-p"
          "{prompt}"
          "--permission-mode"
          "acceptEdits"
          "--allowedTools"
          "Read,Write,Edit,Glob,Grep,Bash,Skill"
        ];
      })
      (lib.mkIf (!isDarwin) {
        # Reachable from the OpenClaw sandbox (podman/pasta) and Tailscale;
        # the API token guards it.
        engine.host = "0.0.0.0";
        browser = {
          backend = "chromium";
          headless = true;
        };
        llm = {
          provider = "anthropic";
          model = "claude-opus-5-5";
          api_key_file = "${cfgDir}/anthropic-key";
        };
        tailor.command = [
          "opencode"
          "run"
          "{prompt}"
        ];
        telegram = {
          enabled = ids.groupId != null;
          token_file = "${home}/.config/openclaw/telegram-token";
          chat_id = if ids.groupId != null then ids.groupId else "";
          thread_id = ids.topics.apply or 0;
        };
      })
    ];
  };

  # Generate the API token once (0600); the OpenClaw sandbox gets a copy via
  # the apply workflow's secrets.
  home.activation.jobAutopilotToken = lib.hm.dag.entryBetween [ "openclawSandboxSecrets" ] [ "writeBoundary" ] ''
    run mkdir -p "${cfgDir}"
    if [ ! -s "${cfgDir}/api-token" ]; then
      run sh -c 'umask 077; ${pkgs.openssl}/bin/openssl rand -hex 24 > "${cfgDir}/api-token"'
    fi
    # On the Pi the resume repo lives in ~/repos/job-search (mounted into the
    # OpenClaw sandbox); give the host the ~/job-search path the skills expect.
    if [ ! -e "${home}/job-search" ] && [ -d "${home}/repos/job-search" ]; then
      run ln -s "${home}/repos/job-search" "${home}/job-search"
    fi
  '';
}
