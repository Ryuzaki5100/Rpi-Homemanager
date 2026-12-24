# dotfiles

[![NixOS](https://img.shields.io/badge/NixOS-unstable-blue?logo=nixos&logoColor=white)](https://nixos.org)
[![Home Manager](https://img.shields.io/badge/Home%20Manager-25.11-green?logo=nixos&logoColor=white)](https://github.com/nix-community/home-manager)
[![License](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Arch](https://img.shields.io/badge/arch-aarch64--linux%20%7C%20aarch64--darwin-red)](#)

Personal Home Manager configuration for a terminal-centric workflow, shared across `aarch64-linux` (Raspberry Pi 5) and `aarch64-darwin` (Apple Silicon). `x86_64-linux` is supported structurally by the module tree but is not currently exercised by a machine. This flake manages user-level packages, shell configuration, environment variables, and Obsidian TUI tooling — all without any system-level configuration.

## Table of Contents

- [Architecture](#architecture)
- [Structure](#structure)
- [Modules](#modules)
  - [Platform layers](#platform-layers)
  - [core.nix](#corenix)
  - [env.nix](#envnix)
  - [fish.nix](#fishnix)
  - [opencode.nix](#opencodenix)
  - [claude-code.nix](#claude-codenix)
  - [ai-agents.nix](#ai-agentsnix)
  - [mcp.nix](#mcpnix)
  - [packages.nix](#packagesnix)
  - [gmail-mcp.nix](#gmail-mcpnix)
  - [firecrawl.nix](#firecrawlnix)
  - [immich.nix](#immichnix)
  - [filebrowser.nix](#filebrowsernix)
  - [obsidian.nix](#obsidiannix)
  - [ghostty.nix](#ghosttynix)
  - [firefox.nix](#firefoxnix)
  - [ipad-display.nix](#ipad-displaynix)
  - [claude-remote.nix](#claude-remotenix)
  - [opencode-lmstudio.nix](#opencode-lmstudionix)
  - [roblox.nix](#robloxnix)
  - [glow.nix](#glownix)
  - [epub.nix](#epubnix)
  - [retrocrt.nix](#retrocrtnix)
  - [video-editor.nix](#video-editornix)
  - [learnharness.nix](#learnharnessnix)
- [Skills](#skills)
- [Pro-dev mode](#pro-dev-mode)
- [Custom Packages](#custom-packages)
  - [nixvim-editor](#nixvim-editor)
  - [prodev](#prodev)
  - [dripfetch](#dripfetch)
  - [archify](#archify)
  - [bitchat-cli](#bitchat-cli)
  - [gmail-mcp-auth](#gmail-mcp-auth)
  - [obsitui](#obsitui)
  - [retrocrt](#retrocrt)
  - [learnharness](#learnharness)
  - [lhtui](#lhtui)
- [Quick Start](#quick-start)
  - [macOS Support](#macos-support)
  - [Roblox Studio Setup](#roblox-studio-setup)
  - [Gmail MCP Setup](#gmail-mcp-setup)
  - [Firecrawl Setup](#firecrawl-setup)
  - [Tailscale Setup](#tailscale-setup)
  - [LearnHarness Setup](#learnharness-setup)
  - [Immich Setup](#immich-setup)
  - [Samba Shares](#samba-shares)
- [Usage](#usage)
- [Acknowledgements](#acknowledgements)

## Architecture

```
flake.nix  ──►  home.nix  ──►  modules/default.nix
                      │              │
                      │              ├── common/          # builds on every platform
                      │              ├── linux/           # x86_64-linux + aarch64-linux
                      │              ├── linux-aarch64/   # Raspberry Pi 5 hardware
                      │              └── darwin/          # aarch64-darwin
                      │
                      ├── pkgs/
                      │     ├── archify.nix
                      │     ├── nixvim-editor.nix
                      │     ├── obsitui.nix
                      │     ├── gmail-mcp-auth.nix
                      │     ├── bitchat-cli.nix
                      │     └── retrocrt.nix
                      │
                      └── skills/
                            ├── ai-era-mock-interview/SKILL.md
                            ├── ascii-screensaver/SKILL.md
                            ├── batch-resume-tailor/SKILL.md
                            ├── content-to-diagram/SKILL.md
                            ├── daily-prep-questions/SKILL.md
                            ├── env-art-dossier/SKILL.md
                            ├── glow-theme-creator/SKILL.md
                            ├── hld-problems-generator/SKILL.md
                            ├── job-grabber/SKILL.md
                            ├── job-search-resume-tailor/SKILL.md
                            ├── manga-merger/SKILL.md
                            ├── single-resume-tailor/SKILL.md
                            ├── skill-creator/SKILL.md
                            ├── system-design-tester/SKILL.md
                            ├── system-design-tutor/SKILL.md
                            ├── tui-bubble-tea-creator/SKILL.md
                            ├── update-docs/SKILL.md
                            └── yt-summarizer/SKILL.md
```

| Layer | Description |
|---|---|
| **`flake.nix`** | Entry point. Pins `nixpkgs` (nixos-unstable), `home-manager`, and the upstream `dripfetch` packaging flake. Builds custom packages per system (`packages.<system>` for `x86_64-linux`, `aarch64-linux`, `aarch64-darwin`) and passes them as `extraSpecialArgs` into the module tree. `homeConfigurations.<user>` targets the current host and needs `--impure`; `homeConfigurations.<user>-<system>` gives an explicit, pure-safe target per platform. |
| **`home.nix`** | Thin shim; imports `modules/` and sets shared `nixpkgs.config`. |
| **`modules/default.nix`** | The single platform-selection point. Imports `common/` always, plus the matching platform layer(s) based on `pkgs.stdenv.hostPlatform`. |
| **`modules/common/`** | Modules and packages that build on **every** platform. |
| **`modules/linux/`, `linux-aarch64/`, `darwin/`** | Platform-specific packages and services (see [Platform layers](#platform-layers)). |
| **`pkgs/`** | Custom package derivations exported both as flake outputs and installed in the Home Manager profile. |
| **`skills/`** | OpenCode skill definitions. Each directory holds a router `SKILL.md` plus optional on-demand companions (`GUIDE.md`, `references/`, `scripts/`, `templates/`, `assets/`); the whole directory is deployed via `xdg.configFile` symlinks. |

### Dependencies

| Input | Source |
|---|---|
| `nixpkgs` | `github:NixOS/nixpkgs/nixos-unstable` |
| `home-manager` | `github:nix-community/home-manager` (follows `nixpkgs`) |
| `dripfetch` | `github:a-shygun/dripfetch?dir=packaging/nix` (follows `nixpkgs`; patched locally to exit cleanly on Ctrl+C) |
| `pebble` | `github:pebble-dev/pebble.nix` (supplies the builder expressions; the SDK core, toolchain, QEMU, and Python/Node deps are packaged locally) |
| `learnharness-tui` | `github:Ryuzaki5100/learnharness-tui` (follows `nixpkgs`; the `lhtui` terminal companion) |

### Custom Packages as Flake Outputs

Custom packages are exposed under `packages.<system>` (`x86_64-linux`, `aarch64-linux`, `aarch64-darwin`), making them usable from outside this flake:

```bash
nix run github:Ryuzaki5100/dotfiles#obsitui
nix run github:Ryuzaki5100/dotfiles#nixvim-editor
nix run github:Ryuzaki5100/dotfiles#gmail-mcp-auth
nix run github:Ryuzaki5100/dotfiles#bitchat-cli
nix run github:Ryuzaki5100/dotfiles#archify
nix run github:Ryuzaki5100/dotfiles#retrocrt
nix run github:Ryuzaki5100/dotfiles#dripfetch
nix run github:Ryuzaki5100/dotfiles#learnharness
nix run github:Ryuzaki5100/dotfiles#lhtui
```

## Structure

```
dotfiles/
├── flake.nix              # Flake entry point, inputs, outputs
├── flake.lock             # Locked dependency revisions
├── home.nix               # Top-level Home Manager module
├── ai/                    # Shared agent tooling, rendered for OpenCode and Claude Code
│   ├── roles.nix           # pro-dev / pro-architect / pro-worker* metadata
│   ├── roles/              # Prompt bodies, used verbatim by both tools
│   ├── lib.nix             # Renderers: OpenCode agent md, Claude agent md
│   ├── mcp.nix             # One MCP definition per server, both shapes
│   ├── commands/prodev.md  # /prodev slash command
│   └── templates/          # issue, task, plan, ADR, log
├── modules/
│   ├── default.nix         # Platform aggregator (common + host layer)
│   ├── common/             # Builds on every platform
│   │   ├── ai-agents.nix       # Renders ai/ roles into both tools + OpenCode pro profile
│   │   ├── claude-code.nix     # Claude Code settings, shared skills, pro overlay & hooks
│   │   ├── mcp.nix             # Renders ai/mcp.nix for OpenCode and Claude Code
│   │   ├── core.nix            # User identity, $HOME-driven home dir, state version
│   │   ├── env.nix            # Session environment variables
│   │   ├── epub.nix           # EPUB build tooling (epubcheck, fonts, python, fontconfig)
│   │   ├── filebrowser.nix    # Filebrowser options + package + DB bootstrap
│   │   ├── firecrawl.nix      # Firecrawl MCP server config
│   │   ├── firefox.nix         # NIXFOX: Nix-managed retro CRT Firefox ESR + palette/theming
│   │   ├── fish.nix           # Fish shell config & aliases
│   │   ├── glow.nix           # glow markdown themes & glow-set-theme picker
│   │   ├── gmail-mcp.nix      # Gmail MCP auth packages
│   │   ├── immich.nix         # Immich compose + options (platform-parameterized)
│   │   ├── learnharness.nix    # lhtui, data dir & lh-sync helper
│   │   ├── lh-sync.sh          # Data-repo sync helper (pull/push/cycle/status)
│   │   ├── mangal.nix         # Mangal downloader config
│   │   ├── obsidian.nix       # Obsidian vaults & Basalt config
│   │   ├── opencode.nix       # OpenCode config, MCP settings & skill deployment
│   │   ├── rtk-opencode.ts    # Vendored RTK token-compression plugin (synced, do not edit)
│   │   ├── pebble.nix         # Pebble SDK/tool/QEMU wiring and SDK activation
│   │   ├── retrocrt.nix       # retrocrt CLI (CRT/VHS video styliser)
│   │   ├── video-editor.nix   # Local tooling for agent-driven video editing
│   │   ├── video-editor/      # vedit, transcription, review player, Remotion/physics kit
│   │   └── packages.nix       # Cross-platform package set
│   ├── linux/              # x86_64-linux + aarch64-linux
│   │   ├── filebrowser.nix    # systemd user unit
│   │   ├── learnharness.nix   # LearnHarness server + periodic data sync
│   │   ├── immich.nix         # Enables the /etc/localtime bind-mount
│   │   ├── mounts.nix         # ~/hdd -> /mnt/hdd activation
│   │   └── packages.nix       # Linux-only package set
│   ├── linux-aarch64/      # Raspberry Pi 5 only
│   │   └── immich-hwaccel.nix # V4L2 decoder passthrough + HW transcode
│   └── darwin/             # aarch64-darwin
│       ├── filebrowser.nix    # launchd user agent
│       ├── ghostty.nix        # Ghostty terminal, Nerd Font & ghostty-set-theme picker
│       ├── claude-remote.nix  # Claude Remote Control at login + hotspot fallback
│       ├── claude-remote/     # claude-remote CLI
│       ├── ipad-display.nix   # iPad as the only screen of a headless Mac (Sidecar)
│       ├── ipad-display/      # ipad-display CLI + virtual monitor helper
│       ├── opencode-lmstudio.nix # `opl`: opencode against loadable LM Studio models
│       ├── opl.py             # RAM-aware model/context selection + LM Studio lifecycle
│       ├── roblox.nix         # Roblox/Luau toolchain, Studio MCP wiring, luau-lsp wrapper
│       └── packages.nix       # macOS-only package set
├── firefox/
│   ├── themes/            # NIXFOX phosphor palettes (retro-orange default + 6 more)
│   ├── chrome.css         # CRT terminal skin for Firefox chrome (userChrome)
│   ├── content.css        # CRT scrollbars/selection; media-safe CRT + page glass live in page-effects.*
│   ├── live-chrome-autoconfig.js # AutoConfig bridge: live chrome theme/knob updates
│   ├── extension/         # NIXFOX WebExtension: native Vim layer, start page, tab tree, palette, MRU HUD, terminal
│   ├── nixfox-start.png   # Start page screenshot
│   └── nixfox-palette.png # Command palette screenshot
├── glow/
│   └── themes/            # glamour v2 theme JSONs (retro-orange, gruvbox, nord, tokyo-night, catppuccin-mocha, dracula, blood-red)
├── pkgs/
│   ├── archify.nix        # Archify CLI + bundled authoring contract (upstream GitHub source)
│   ├── firefox-addon.nix  # Pinned AMO XPI packager (uBlock, SponsorBlock, Bitwarden)
│   ├── nixfox-ctl.nix     # NIXFOX runtime state / native-messaging host (PTY terminals) / sysinfo helper
│   ├── nixfox-extension.nix # Builds the NIXFOX XPI with generated themes, keymap, native Vim layer & gothic-l glyph
│   ├── bitchat-cli.nix    # bitchat CLI (PyPI, buildPythonApplication)
│   ├── dripfetch-kbinterrupt.patch # Local patch: Ctrl+C exits dripfetch cleanly
│   ├── gmail-mcp-auth.nix # Wrapper around gmail-mcp-auth.py (python + google-auth-oauthlib)
│   ├── learnharness.nix   # LearnHarness v0.7.0 standalone server, .app and skill payload
│   ├── nixvim-editor.nix  # Thin wrapper around external Nixvim flake
│   ├── obsitui.nix        # Obsidian TUI from source (npm)
│   ├── prodev.nix         # Wrapper for scripts/prodev.sh + ai/templates
│   └── retrocrt.nix       # Wrapper pinning ffmpeg, Pillow and the timestamp font
├── scripts/
│   ├── add-subtitles.sh        # Embed an .srt into a video as a soft subtitle track
│   ├── backup-drive.sh        # Rotating hardlink snapshot backup of a mount
│   ├── build-epubs.sh         # Convert the ~/interview-prep markdown tree into EPUB books
│   ├── gmail-mcp-auth.py      # Headless OAuth helper for Gmail MCP
│   ├── glyph.py               # Flatten a TrueType glyph to an outline (Lua for nixvim, --js for NIXFOX)
│   ├── nixfox_ctl.py          # NIXFOX state, override CSS, sysinfo & native-messaging host
│   ├── init-filebrowser.sh    # One-shot reproducible Filebrowser setup (interactive password)
│   ├── init-home-manager.sh   # Bootstrap Home Manager on a fresh system
│   ├── install-nix.sh         # Install Nix with --daemon on a fresh system
│   ├── init-setup-hdd.sh     # Stop desktop auto-mount of the HDD; udev rule for /mnt/hdd
│   ├── init-setup-samba       # Samba setup (home, hdd, and ssd shares + recycle bin)
│   ├── opencode-gateway.py    # HTTP gateway proxy to opencode serve
│   ├── opencode-serve.sh      # Launch opencode serve and expose on tailnet
│   ├── prodev.sh              # pro-dev CLI: vault, task queue, dispatch, issues, hooks
│   ├── download-vid.sh        # Download 4K video with yt-dlp and ffmpeg
│   ├── epub-preprocess.py     # Preprocess markdown (links, HTML tags, diagram fences) for pandoc
│   ├── retrocrt.py            # CRT/VHS video styliser (curved bezel, scanlines, timestamp)
│   ├── samba-recycle-restore.sh # Restore files from a Samba recycle bin
│   ├── setup-gmail-mcp.sh     # Interactive Gmail MCP setup wizard
│   ├── setup-firecrawl.sh     # Save a Firecrawl API key for the MCP server
│   ├── setup-immich.sh        # Bootstrap Docker daemon and start Immich
│   ├── setup-rpi-usb-gadget.sh # One-command USB-C ethernet gadget (iPad/laptop)
│   ├── setup-tailscale.sh     # Tailscale auth, status check, and systemd enable
│   ├── setup-wayvnc.sh        # Set up WayVNC VNC server for iPad access
│   ├── sync-learnharness-skill.sh # Re-vendor both LearnHarness skills from the built derivation
│   ├── sync-rtk-plugin.sh     # Vendor the upstream RTK OpenCode plugin matching the locked rtk
│   └── sync-to-ssd.sh         # Sync Immich albums to an external drive
└── skills/
    ├── ai-era-mock-interview/ # OpenCode skill: AI-era mock interview on a buggy Java/Maven codebase
    ├── ascii-screensaver/ # OpenCode skill: describe a scene, get an animated braille or truecolor screensaver for nixvim
    ├── backrooms-level-art/ # OpenCode skill: baked Blender materials, renders and look targets
    ├── backrooms-level-bible/ # OpenCode skill: level lore/references -> config/art/<slug>/bible.json
    ├── backrooms-level-feel/ # OpenCode skill: tune procedural generation to the bible's feel bands
    ├── backrooms-new-level/ # OpenCode skill: orchestrate one Backrooms level end to end
    ├── backrooms-prop-studio/ # OpenCode skill: realistic props, PBR textures, Roblox upload
    ├── backrooms-weird-architect/ # OpenCode skill: direct the procedural architecture generator
    ├── batch-resume-tailor/ # OpenCode skill: batch tailor resumes from job posting URLs
    ├── content-to-diagram/ # OpenCode skill: turn content into one Archify HTML diagram
    ├── daily-prep-questions/ # OpenCode skill: daily no-repeat interview-prep set (LC/SD/behavioral/SQL/LLD)
    ├── glow-theme-creator/ # OpenCode skill: build glow themes from a described vibe
    ├── hld-problems-generator/ # OpenCode skill: synthesize HLD practice problems + EPUB
    ├── job-grabber/       # OpenCode skill: verified weekly job-intel run + resume dispatch
    ├── job-search-resume-tailor/ # OpenCode skill: audited, evidence-backed JD→resume tailoring
    ├── learnharness/     # OpenCode skill: read local teaching/practice records and the graph
    ├── learnharness-plugins/ # OpenCode skill: portable LearnHarness plugin-authoring bundle
    ├── manga-merger/      # OpenCode skill: merge manga image folders into a fixed-layout EPUB
    ├── orchestrate/       # Cross-harness 10-80-10 loop: Opus plans/reviews, Sonnet builds, Haiku searches; report/audit modes
    ├── pebble-app/        # OpenCode skill: orchestrate a Pebble watchface/watchapp build
    ├── pebble-core/       # OpenCode skill: shared Pebble platform/docs/sample references
    ├── pebble-sdk-setup/  # OpenCode skill: Nix SDK, QEMU, and environment verification
    ├── pebble-project-scaffold/ # OpenCode skill: Pebble project metadata + skeleton
    ├── pebble-ui-design/  # OpenCode skill: pixel-accurate Pebble layout spec
    ├── pebble-c-dev/      # OpenCode skill: C watchfaces/watchapps
    ├── pebble-alloy-dev/  # OpenCode skill: Alloy (JS) watchfaces/watchapps
    ├── pebble-phone/      # OpenCode skill: PebbleKit JS + Clay
    ├── pebble-build-test/ # OpenCode skill: build, emulator, screenshot QA
    ├── pebble-release/    # OpenCode skill: icons, GIF, store publishing
    ├── single-resume-tailor/ # OpenCode skill: ATS-optimized one-page resume from a JD
    ├── roblox-git-bridge/ # OpenCode skill: attach a Roblox game to a git repo and keep it in sync
    ├── skill-creator/     # OpenCode skill: interactive skill creation wizard (router pattern)
    ├── system-design-tester/ # OpenCode skill: generate timestamped SD test papers
    ├── system-design-tutor/ # OpenCode skill: answer keys, grading, and reasoning for SD tests
    ├── tui-bubble-tea-creator/ # OpenCode skill: generate a Go Bubble Tea TUI from a spec
    ├── update-docs/       # OpenCode skill: auto-update docs from git changes
    ├── work-ledger/       # Cross-harness work ledger: task queue, session resume, handoffs, dispatch, usage
    └── yt-summarizer/     # OpenCode skill: summarize YouTube videos, export to markdown/EPUB
```

## Modules

Modules are grouped into platform layers and selected at build time by [`modules/default.nix`](modules/default.nix), so Home Manager only builds what the host can run. A universally-compatible package is added **once** to `common/packages.nix`; a Linux-only or macOS-only tool goes in the matching layer.

### Platform layers

| Layer | Imported when | Contains |
|---|---|---|
| `common/` | always | Cross-platform packages and config (see the sections below) |
| `linux/` | `pkgs.stdenv.hostPlatform.isLinux` | Linux packages, systemd services, `/mnt/hdd` mounts, Immich localtime mount |
| `linux-aarch64/` | Linux **and** `isAarch64` | Pi 5 hardware: V4L2 decoder passthrough + Immich HW transcode |
| `darwin/` | `pkgs.stdenv.hostPlatform.isDarwin` | macOS packages, the launchd Filebrowser agent, the `opl` LM Studio launcher, and the Roblox/Luau toolchain with Studio MCP wiring |

### core.nix

Sets the user identity and Home Manager state version. The username is resolved dynamically from the `$USER` environment variable (falling back to `ryuzaki` if unset), and the home directory prefers `$HOME` (falling back to `/Users/<user>` on macOS and `/home/<user>` on Linux), so the same flake works across NixOS, Debian, RPi OS, and macOS without editing.

```nix
currentUser = builtins.getEnv "USER";
userName = if currentUser == "" then "ryuzaki" else currentUser;
envHome = builtins.getEnv "HOME";

home.username = userName;
home.homeDirectory =
  if envHome == "" then
    (if pkgs.stdenv.hostPlatform.isDarwin then "/Users/${userName}" else "/home/${userName}")
  else envHome;
home.stateVersion = "25.11";
programs.home-manager.enable = true;
```

### env.nix

Exports session variables:

| Variable | Value |
|---|---|
| `EDITOR` | `nixvim-editor` |
| `RTK_DISABLED` | `1` — RTK token compression is opt-in only; use the `oprtk` fish function to enable it for one session |

### fish.nix

Configures Fish as the login shell.

**Interactive shell initialisation:**
- Sources the Nix daemon profile for environment integration (existence-guarded so it works with the official multi-user install on Linux and macOS)
- Re-exports `EDITOR` for shell sessions
- Binds autosuggestion acceptance to multiple keys: **Ctrl+Space**, **Alt+Space**, **Alt+.**, and **Shift+Tab**

**Aliases:**

| Alias | Command |
|---|---|
| `nixvim` | `nix run github:Ryuzaki5100/nixvim --refresh` |
| `rebuild-home-manager` | `~/dotfiles/scripts/sync-rtk-plugin.sh && home-manager switch --impure --flake ~/dotfiles#(whoami) && exec fish` |
| `update-home-manager` | `cd ~/dotfiles && nix flake update && ./scripts/sync-rtk-plugin.sh && cd -` |
| `search` | `nix search nixpkgs` |
| `clock` | `clock-rs -c bright-black -B -b` |
| `display` | `chafa -f kitty --fit-width` |
| `edot` | `cd ~/dotfiles && nixvim` |
| `dot` | `cd ~/dotfiles` |
| `ga` | `git add .` |
| `yt` | `~/dotfiles/scripts/download-vid.sh` |
| `build-epubs` | `~/dotfiles/scripts/build-epubs.sh` |
| `crt` | `retrocrt` (CRT/VHS video styliser) |
| `sz` | `du -sh ` |
| `opt` | `nix-store --optimise` |
| `collect-garbage` | `nix-collect-garbage` |

**Functions:**

| Function | Description |
|---|---|
| `op` | Shorthand for `opencode`. Passes all arguments through unchanged. |
| `opn` | Explicit normal-mode `opencode` (same as `op`). |
| `opp` | `opencode --standalone` with `XDG_CONFIG_HOME=~/.config/opencode-pro`, i.e. pro-dev mode (`default_agent = "pro-dev"`). `--standalone` matters: a shared background service would keep the config it was started with. |
| `oprtk` | Shorthand for `opencode` with RTK token compression enabled for that session (sets `RTK_DISABLED=0`, overriding the global default of `1`). |
| `ccp` | `prodev claude` — Claude Code TUI in pro-dev mode (pro settings overlay, `--agent pro-dev`). Plain `claude` stays normal. |
| `generate-ssh-key` | Prompts for an email and generates an Ed25519 SSH key (`ssh-keygen -t ed25519 -C "<email>"`) |
| `rebuild-nixos` | Rebuilds the NixOS system from `~/rpi-nixos` via `nixos-rebuild switch --flake`. Gracefully errors if not on NixOS or the flake directory is missing. |
| `update-nixos` | Updates the flake lock for `~/rpi-nixos`. Harmless on non-NixOS hosts. |

`op`, `opn` and `opp` shadow user completion files (`~/.config/fish/completions/op.fish`, `opn.fish`, `opp.fish`) over Fish's embedded `op` completion, which would otherwise invoke the real `op` binary during tab completion. `ccp` has its own wrapper completion.

### opencode.nix

Configures [OpenCode](https://opencode.ai) — an AI coding assistant — via `programs.opencode`.

**Model:** Default model set to `opencode/deepseek-v4-flash-free`.

**MCP server configuration:**
- Servers are defined once in [`ai/mcp.nix`](ai/mcp.nix) and rendered for both tools by [`mcp.nix`](#mcpnix). They live under `mcp.servers.<name>` (OpenCode 2 schema); the older flat `mcp.<name>` form is deprecated, and `programs.opencode.validateFiles.config = true` validates the generated `opencode.json` against the schema shipped in the `opencode` package, so a drifted shape fails the build instead of silently disconnecting a server
- Gmail uses `mcp-google-gmail` with paths to OAuth credentials and token, via `uv run --no-project --with "mcp-google-gmail" --with "mcp>=1.8.0,<2"` (pinned because `mcp-google-gmail` needs the `fastmcp` module removed in `mcp` 2.0.0)
- Firecrawl uses `firecrawl-mcp@3.23.8`, keyed on `~/.config/firecrawl/api-key`
- On macOS, `roblox` runs Roblox Studio's bundled MCP server through the `roblox-studio-mcp` wrapper, with `codemode` and the long startup/catalog/execution timeouts Studio needs

**Agents:** the pro-dev roles (`pro-dev`, `pro-worker`, `pro-worker-lite`) are rendered from [`ai/roles.nix`](ai/roles.nix) by [`ai-agents.nix`](#ai-agentsnix) into `~/.config/opencode/agents/`. They also appear in the `opencode-pro` profile, which is what `opp` launches.

**Skill deployment:**
- Automatically discovers subdirectories under `skills/` and symlinks **every file** inside each into `~/.config/opencode/skills/<name>/`, preserving the relative layout (so a router `SKILL.md` can route to `GUIDE.md`, `references/*.md`, `templates/`, and `scripts/` from its deployed base directory)
- `.DS_Store` and other dotfiles are skipped; `scripts/*.sh` are marked executable
- Because a Flake only sees files tracked by Git, **new skill files must be `git add`ed before `home-manager switch`** (untracked files are invisible to the build)
- This makes locally-developed skills available to OpenCode without manual copying

**RTK token compression:**
- Deploys the vendored upstream plugin (`rtk.ts`) into `~/.config/opencode/plugins/`, where OpenCode auto-loads it
- The plugin rewrites shell commands through `rtk hook opencode` to cut token usage; all rewrite and permission logic lives upstream in rtk
- Disabled by default via `RTK_DISABLED=1` (see [`env.nix`](#envnix)); run `oprtk` instead of `op` to enable it for a single session
- [`scripts/sync-rtk-plugin.sh`](scripts/sync-rtk-plugin.sh) re-vendors `modules/common/rtk-opencode.ts` from the upstream tag matching the `rtk` version in the locked nixpkgs, and is run automatically by `update-home-manager` and `rebuild-home-manager`. It refuses rtk versions below `0.52.0` (the first with OpenCode 2 plugin support)

### claude-code.nix

Wires Anthropic's Claude Code through `programs.claude-code`. The desktop app reads the same `~/.claude/` settings, agents and skills; pro-dev is turned on there per repository with `prodev gui on` (see [Pro-dev mode](#pro-dev-mode)).

Two settings layers, on purpose:

| File | Loaded by | Holds |
|---|---|---|
| `~/.claude/settings.json` | every session | theme, model, `effortLevel`, shared skills, statusline, account-skill sync off |
| `~/.claude/prodev/settings.json` | `ccp`, and repos with `prodev gui on` | `agent = "pro-dev"`, `effortLevel = "medium"`, `PRODEV_MODE=1`, pro permissions, hooks |
| `~/.claude/prodev/worker.settings.json` | headless `work` workers | `pro-worker`, `effortLevel = "medium"`, `acceptEdits`, `PRODEV_WORKER=1`, `guard-bash` hook |
| `~/.claude/prodev/worker-lite.settings.json` | headless `lite` workers | `pro-worker-lite`, `effortLevel = "medium"` |
| `~/.claude/prodev/worker-deep.settings.json` | headless `high`-effort workers | `pro-worker-deep`, `effortLevel = "high"` |

- `settings.json` is installed as a **real 0644 file** by `home.activation.claudeSettings`, not a store symlink. Claude persists `/effort`, `/model` and `/config` by writing an atomic temp file next to it, which fails with `EACCES` inside `/nix/store`; the hook removes a stale symlink and rewrites the file only when its content changed. In-session changes therefore stick until the next `home-manager switch`, which re-imposes the declarative values
- `effortLevel` is the settings key the **main thread** honours; an agent's `effort` frontmatter only governs the subagents it spawns
- `syncClaudeAiSkills = false`: the only personal skills are the Nix-deployed ones from `skills/`
- `statusLine` runs `prodev status --line`, which reads Claude's session JSON and shows agent, model and effort (`[pro] · pro-dev · Opus 5.5 · high · repo · vault:… · workers 0/2`)
- Hooks live in the pro overlays only, so plain `claude` pays no pro-dev startup cost (worker overlays carry just `guard-bash`):
  - `SessionStart` (`startup|resume|clear|compact`) runs `prodev hook session-start`, which injects the vault brief, knowledge map, active plans, leases and issue list as context — this is what survives a compaction
  - `PostCompact` writes a compaction marker into the orchestrator log
  - `PreToolUse(Agent)` runs `prodev hook guard-spawn` and denies the third concurrent worker
  - `PreToolUse(Bash)` runs `prodev hook guard-bash`: destructive commands (hard reset, `git clean -fdx`, recursive force-delete) are blocked for **every** role, `git pull`/`commit`/`push` are allowed for workers (`agent_type` `pro-worker`, `pro-worker-deep` or `pro-worker-lite`, or `PRODEV_WORKER=1` for headless runs), and the orchestrator is denied commit/push so it delegates them
- `home.activation.claudeLegacySettings` moves a pre-existing hand-written `settings.json` to `settings.json.pre-hm` before linking, because activation refuses to clobber a regular file

### ai-agents.nix

Renders the shared role definitions into both tools from one source:

- [`ai/roles.nix`](ai/roles.nix) — role metadata: per-tool model, effort, mode, tool and permission policy
- `ai/roles/*.md` — the prompt bodies, used verbatim by both tools
- [`ai/lib.nix`](ai/lib.nix) — `opencodeAgent` (list-form `permissions`, `model#variant`) and `claudeAgent` (camelCase frontmatter, `tools`, `effort`, `isolation`)

| Role | OpenCode | Claude Code |
|---|---|---|
| `pro-dev` | `deepseek-v4-pro#high` | `opus`, effort `medium`, `Agent(pro-worker*, pro-architect)` allowlist, no write tools |
| `pro-architect` | `deepseek-v4-pro#high` | `opus`, effort `high`, read-only; only for `escalate` and `risk: high` |
| `pro-worker` | `deepseek-v4.1-flash#medium` | `sonnet`, effort `medium`, `isolation: worktree` |
| `pro-worker-deep` | `deepseek-v4.1-flash#high` | `sonnet`, effort `high`, `isolation: worktree` — escalation only |
| `pro-worker-lite` | `deepseek-v4.1-flash#low` | `haiku`, effort `medium` (runs in the main checkout, so it can drive Studio) |

**MCP tools in agent sessions.** Home Manager wires the MCP servers through a generated plugin named `hm`, so Claude Code scopes their tools as `mcp__plugin_hm_<server>__<tool>` — not `mcp__<server>__*`. The role `tools:` allowlists therefore include both the scoped form and the unscoped fallback: Roblox Studio for `pro-dev` and the workers, Firecrawl for the workers only (the orchestrator delegates web research). Gmail is deliberately left out of agent sessions; add `mcp__plugin_hm_gmail__*` to a role if you want it there.

It also generates the **pro profile** at `~/.config/opencode-pro/opencode/` (`default_agent = "pro-dev"`, pro model, same MCP/LSP/skills) and mirrors the agent files there, because OpenCode only discovers agents from its own config directory. `opp` launches it with `opencode --standalone`: a shared background service keeps whatever config it started with, which would silently ignore the profile.

### mcp.nix

One definition per MCP server in [`ai/mcp.nix`](ai/mcp.nix), rendered into both shapes by [`modules/common/mcp.nix`](modules/common/mcp.nix):

- OpenCode: `mcp.servers.<name>`, `type = "local"`, argv, `environment`, plus its extras (`codemode`, object `timeout`)
- Claude Code: `mcpServers.<name>`, `type = "stdio"`, `command`/`args`/`env`
- File-backed secrets differ: OpenCode understands `{file:…}`, Claude Code does not, so Firecrawl gets a runtime wrapper that reads the key before exec
- Roblox Studio's MCP server is shared too, gated on Darwin

### packages.nix

Declarative cross-platform package list installed via `home.packages` from [`modules/common/packages.nix`](modules/common/packages.nix). Grouped by category (Linux-only extras noted in parentheses):

| Category | Packages |
|---|---|
| Editors | `neovim`, `opencode` (`code-server` on Linux) |
| Dev tools | `rtk`, `lazygit`, `tmux`, `zellij`, `fzf`, `jdk`, `maven`, `devenv`, `cmake`, `ninja`, `autoconf`, `automake`, `libtool`, `pkg-config` |
| Containers | `docker`, `docker-compose`, `jq` |
| System info | `fastfetch`, `btop`, `clock-rs`, `dripfetch`, `smartmontools` (`nitch` on Linux) |
| Media & graphics | `chafa`, `timg`, `mpv`, `ffmpeg`, `yt-dlp`, `yazi`, `pandoc`, `dysk`, `nix-search-tv` (`foliate` on Linux) |
| Networking & chat | `browsh`, `nchat`, `bitchat-cli`, `tailscale`, `reddit-tui`, `reddix`, `discordo`, `wiki-tui`, `hackernews-tui`, `youtube-tui`, `smassh`, `mangal` (`bluetuith`, `wifitui` on Linux) |
| Obsidian TUIs | `basalt`, `obsitui`, `glow`, `nixvim-editor` |
| Diagram generation | `archify` (also exports `ARCHIFY_ROOT` for the `content-to-diagram` skill) |
| Documents | TeX Live (`scheme-basic` combined with `enumitem`, `titlesec`, `geometry`, `hyperref`, `ec`, `cm-super`) for resume builds, plus `poppler-utils` (`pdfinfo`, `pdftotext`) for PDF validation |
| Fun | `cmatrix`, `posting`, `asciiquarium` |

Platform-specific packages live in [`modules/linux/packages.nix`](modules/linux/packages.nix) (`code-server`, `nitch`, `bluetuith`, `wifitui`, `exfatprogs`, `foliate`, plus `vial` on `x86_64-linux`) and [`modules/darwin/packages.nix`](modules/darwin/packages.nix). macOS uses `fastfetch` in place of `nitch`, and native Bluetooth/Wi-Fi/exFAT in place of the Linux TUIs. `vial` is gated to `x86_64-linux` because nixpkgs does not build it for `aarch64-linux`. macOS additionally installs Qt 6 base/charts, FFmpeg development outputs, `glslang`, `spirv-tools`, and `zstd` (plus its dev output) for building Eden, and the .NET 10 SDK (with `DOTNET_ROOT`) for switch2mac's shader translator.

> **Note:** `localsend` is commented out because its Flutter dependency (`aapt`) doesn't support `aarch64-linux`. It will be re-enabled once upstream support lands.

> **Note:** `pandoc` doubles as the EPUB converter for the [`yt-summarizer`](#yt-summarizer) skill.

> **Note:** `wifitui` needs your user in the `netdev` group and a polkit rule allowing NetworkManager actions. On Debian systems one command does both, and also installs a wrapper so `sudo wifitui` resolves (the binary lives in `~/.nix-profile/bin`, which is **not** on sudo's `secure_path`):
>
> ```bash
> make wifitui-sudo        # or: sudo bash ~/dotfiles/scripts/setup-wifitui-sudo.sh
> ```
>
> It writes `/usr/local/bin/wifitui` (execs the Nix profile binary) and `/etc/polkit-1/rules.d/10-networkmanager-wifi.rules`. The polkit rule deliberately does **not** require `subject.active`: the stock implicit rule only matches the active local console session, so over SSH `wifitui connect` would otherwise fall back to `auth_admin` and fail. If you prefer the old stricter variant, keep `s.active` in the rule — but then connecting over SSH needs `sudo wifitui`.
>
> Without the wrapper, the manual equivalent is `sudo /home/$USER/.nix-profile/bin/wifitui ...`. The group change needs a log out/in (or reboot).

### gmail-mcp.nix

Installs packages needed for Gmail MCP authentication — `uv` and `gmail-mcp-auth`.

The MCP server configuration itself was moved to [`opencode.nix`](#opencodenix).

**What it does:**
- Installs `uv` (Python package manager)
- Installs `gmail-mcp-auth` — a system-level wrapper around `gmail-mcp-auth.py` that bundles `google-auth-oauthlib`

**Reproducibility:**
| Aspect | Reproducible? | How |
|--------|-------------|-----|
| HM module (`gmail-mcp.nix`) | ✅ In git | Declared in Nix |
| `uv` installation | ✅ Via HM | `home.packages = [ pkgs.uv ]` |
| `gmail-mcp-auth` | ✅ Via HM | Built from `pkgs/gmail-mcp-auth.nix` |

**On a new machine:**
```bash
git clone https://github.com/Ryuzaki5100/dotfiles ~/dotfiles
home-manager switch --impure --flake ~/dotfiles#$(whoami)
# Copy credentials.json to ~/.config/gmail-mcp/credentials.json
bash ~/dotfiles/scripts/setup-gmail-mcp.sh
```

### firecrawl.nix

Configures the [Firecrawl](https://firecrawl.dev) MCP server — web search, scraping, and site crawling for OpenCode — via `programs.opencode.settings.mcp.firecrawl`.

**What it does:**
- Installs `nodejs` (needed to run `npx`)
- Defines a `firecrawl` MCP server (**enabled by default**) running `npx -y firecrawl-mcp@3.23.8`
- Supplies the API key from `~/.config/firecrawl/api-key` via OpenCode's `{file:...}` secret syntax

**Setup on a new machine:**
```bash
home-manager switch --impure --flake ~/dotfiles#$(whoami)   # installs nodejs + MCP config
bash ~/dotfiles/scripts/setup-firecrawl.sh       # saves the API key
```

### immich.nix

Deploys [Immich](https://immich.app) — a self-hosted photo and video management server — as a Docker Compose stack. The compose file and `.env` are generated on **every** platform from [`modules/common/immich.nix`](modules/common/immich.nix); Linux layers flip on host-specific bits.

**What it writes:**
- `~/.config/immich/docker-compose.yml` — Immich server, machine learning, Redis (Valkey), and PostgreSQL services, exposed on port `2283`. Both the server and machine-learning services have Docker healthchecks enabled. `devices:` and the `/etc/localtime` bind-mount are emitted only when enabled by a platform layer.
- `~/.config/immich/.env` — storage locations, `TZ=Asia/Kolkata`, pinned `IMMICH_VERSION=v3`, and `IMMICH_HW_ACCEL_ENABLED` (true only where a decoder is passed through)
- Creates `~/immich/postgres` for database data and scaffolds the library subdirectories (`profile`, `thumbs`, `upload`, `library`, `backups`, `encoded-video`) inside `~/immich/library`

**Options** (`services.immich.*`):

| Option | Default | Set by |
|---|---|---|
| `enable` | `true` | — |
| `mountLocaltime` | `false` | `modules/linux/immich.nix` (`true`) |
| `hardwareAcceleration` | `false` | `modules/linux-aarch64/immich-hwaccel.nix` (`true`) |
| `devices` | `[ ]` | `modules/linux-aarch64/immich-hwaccel.nix` (`/dev/video19`) |

**Storage layout:**
- `~/immich/library` — photo/video uploads; on Linux intended to be a symlink to `/mnt/hdd/immich/library` (see `make immich-link-library`)
- `~/immich/postgres` — database data (must stay on local disk, not a network mount)

**Platform notes:**
- **aarch64-linux (Pi 5):** `/dev/video19` is passed through and `IMMICH_HW_ACCEL_ENABLED=true` for V4L2 HEVC transcoding.
- **aarch64-darwin:** runs on Docker Desktop; no device passthrough or hardware acceleration.
- All services use `restart: "no"` — containers are started/stopped explicitly via the Makefile targets, not auto-restarted on boot.

### filebrowser.nix

Runs [Filebrowser](https://filebrowser.org) — a web-based file manager — as a **user service** so files (e.g. `~/Movies`) can be uploaded/downloaded from another device via a browser.

**Layering:**
- [`modules/common/filebrowser.nix`](modules/common/filebrowser.nix) defines the options, installs the package, and builds the shared DB-bootstrap script.
- [`modules/linux/filebrowser.nix`](modules/linux/filebrowser.nix) declares the `systemd.user.services.filebrowser` unit (`Restart=on-failure`, bootstrap as `ExecStartPre`).
- [`modules/darwin/filebrowser.nix`](modules/darwin/filebrowser.nix) declares a `launchd.agents.filebrowser` agent (`RunAtLoad`, `KeepAlive = { SuccessfulExit = false; }`) that runs the bootstrap before `exec`ing filebrowser.

It serves `--root` (default `~`) on `--address 0.0.0.0:8080`.

**Options** (`services.filebrowser.*`, defined in [`modules/common/filebrowser.nix`](modules/common/filebrowser.nix)):

| Option | Default | Description |
|---|---|---|
| `enable` | `true` | Turn the module on |
| `root` | `~` | Directory Filebrowser serves |
| `port` | `8080` | Listen port |
| `address` | `0.0.0.0` | Listen address |
| `username` | `admin` | Initial admin username |
| `password` | `changeme` (example) | Initial admin password (plaintext; Filebrowser hashes it). Override with your own value — the real password is never stored in this repo. |
| `tusChunkSize` | `2147483648` (2 GiB) | TUS chunk size; workaround for [filebrowser#5987](https://github.com/filebrowser/filebrowser/issues/5987) — Safari freezes after the first chunk with the default 10 MiB, so it's sized above any expected upload |

> **Note:** The database is only re-initialized if it doesn't exist. To apply a change to `tusChunkSize` or the initial `password` on an existing install, delete `~/.config/filebrowser/filebrowser.db` and re-run `home-manager switch` (or use `scripts/init-filebrowser.sh`, which sets both every run).

### obsidian.nix

Sets up the Obsidian vault ecosystem for terminal-based note-taking.

- **Vault discovery** — writes `~/.config/obsidian/obsidian.json` declaring a vault named `personal` at `~/notes`
- **Directory scaffolding** — ensures `~/notes/.keep` exists so the vault path is present on disk
- **Basalt TUI** — writes `~/.config/basalt/config.toml` with:
  - `vim_mode = true`
  - `experimental_editor = true`
  - Custom keybindings:
    - **Ctrl+E** — open current note in Nixvim
    - **Ctrl+Alt+E** — spawn Nixvim in a new terminal window for the current note

### ghostty.nix

Declarative configuration for the [Ghostty](https://ghostty.org) terminal (macOS layer), plus a live theme picker that mirrors the [`glow.nix`](#glownix) override pattern.

- **Config location** — Home Manager writes `~/.config/ghostty/config` (an XDG path Ghostty reads on macOS).
- **Package** — `pkgs.ghostty-bin` (the prebuilt 1.3.1 `.app` from nixpkgs) is installed, so no Homebrew cask is needed. Home Manager copies the bundle into `~/Applications/Home Manager Apps/Ghostty.app` and puts the `ghostty` CLI wrapper on `PATH`. Fish shell integration is enabled (Ghostty exports `$GHOSTTY_RESOURCES_DIR` to spawned shells).
- **Font** — `nerd-fonts.jetbrains-mono` is installed (linked into `~/Library/Fonts/HomeManager/truetype/NerdFonts/JetBrainsMono`) and set as `font-family = "JetBrainsMono Nerd Font"` at `font-size = 20` with `font-thicken = true` for glyph/icon coverage.
- **Pretty defaults** — transparency + blur (`background-opacity = 0.7`, `background-opacity-cells = true`, `background-blur = true`), Display P3 colors, window padding, block cursor, `copy-on-select = clipboard`, `mouse-hide-while-typing`, and `macos-option-as-alt`. `background-opacity-cells` extends the window opacity to app-painted cells, so TUIs that repaint the background (opencode, Neovim, tmux) are see-through for every theme instead of rendering opaque.
- **Split navigation** — `alt+shift+h/j/k/l` move between splits in Vim directions; split creation stays on the Ghostty defaults (`cmd+d`, `cmd+shift+d`).
- **Default theme** — `Catppuccin Mocha`.
- **Runtime theme override** — the config includes `config-file = ?~/.local/state/ghostty/theme.ghostty`. Because Ghostty loads includes *after* the main file, the picker can change the active theme without editing the managed config, and the override survives `home-manager switch`.
- **`ghostty-set-theme`** — a fish function that runs an `fzf` picker over `ghostty +list-themes --plain` (all 460+ built-ins plus any user themes in `~/.config/ghostty/themes`), with a live truecolor swatch preview rendered by the private `_ghostty-theme-preview` helper. Pass a name to set it directly, or `--reset` to fall back to the default.

```bash
ghostty-set-theme                     # fzf picker with live color preview
ghostty-set-theme "TokyoNight Night"  # set directly
ghostty-set-theme --reset             # back to Catppuccin Mocha
```

### firefox.nix

**NIXFOX** — a fully Nix-managed, retro-futuristic CRT Firefox ESR, themed from the same philosophy as [`~/nixvim`](../../nixvim): build-time defaults, a set of phosphor palettes, runtime remembered choices outside the repo, and a palette/command ecosystem around the browser itself.

![NIXFOX start page](firefox/nixfox-start.png)

![NIXFOX command palette](firefox/nixfox-palette.png)

- **Firefox ESR** — `pkgs.firefox-esr` via `programs.firefox`. Release refuses unsigned local add-ons, so ESR is deliberate: it allows the Nix-built unsigned NIXFOX XPI with `xpinstall.signatures.required = false`. On macOS the managed profile lives under `~/.config/firefox` (`configPath`) because TCC blocks `~/Library/Application Support/Firefox`.
- **Profile `nixfox`** — declared in Nix: userChrome/userContent, DuckDuckGo as forced default search, light debloat (telemetry, studies, Pocket, sponsored content off), compact density, JetBrains Mono UI/monospace font, bookmarks toolbar hidden, and policies (`SkipTermsOfUse`, `DontCheckDefaultBrowser`, `DisableTelemetry`, `DisablePocket`, FirefoxHome cleaned up).
- **Pinned extensions** — uBlock Origin, SponsorBlock and Bitwarden (`pkgs/firefox-addon.nix` fetches and hashes each AMO XPI). LibRedirect was deliberately dropped because its default YouTube redirect broke normal YouTube usage. Tridactyl was deliberately replaced by the NIXFOX-native Vim layer: Firefox forbids any content script from running on another extension's `moz-extension://` pages, so Tridactyl could never handle `:`, insert mode or `jk`/`jl` on the NIXFOX start page, sidebar or terminal page.
- **CRT skin** — `firefox/chrome.css` restyles the toolbar, terminal-prompt URL bar, menus, find bar, tooltips, status panel and sidebar; the native horizontal tab strip is hidden, every extension/built-in icon button is hidden from the URL bar for a minimal chrome, and the macOS traffic lights are aligned with the URL bar row. It adds scanlines, phosphor bloom, a vignette, a rounded bezel frame and custom monochrome phosphor icons, plus optional flicker and curvature. `firefox/content.css` keeps theme scrollbars/selection, while `shared/page-effects.js` + `page-effects.css` create the live CRT layers at `document_start` before first paint (no normal-view flash): a `mix-blend-mode: color` accent tint plus uniform vignette/scanlines. The tint is masked by a persistent inline SVG luminance mask whose black media rectangles (img/video/picture/canvas/iframe/svg/role=img/large photo backgrounds, including open shadow DOM such as Reddit's shreddit components) are updated in place each scroll frame; holes honor rounded corners/clipping from the media element and its clipping ancestors, skip hidden media, and ignore oversized ambient background canvases. Media stays sharp and in original colours without polygon `clip-path` triangulation artifacts or rectangular halos around rounded cards; no per-frame `data:` mask URI reloads means the tint layer stays painted consistently while smooth-scrolling (no transparency shift when `j` stops). The glass scanner also skips custom elements that shadow the page-side `style` property (e.g. YouTube template view-model wrappers), so SPA navigation hydrates metadata, recommendations and comments normally. Iframe/DOM scans index the complete body at `DOMContentLoaded` so SPA-lazy sections are glassed too. It reacts instantly when the theme or overlay knobs change.
- **GLASS true transparency** — `firefox/live-chrome-autoconfig.js` uses `ctypes` + the Objective-C runtime to clear the native `NSWindow` background and opaque flag (`setOpaque:NO`, `NSColor.clearColor`), so the real, unblurred windows and desktop behind Firefox show through the semi-transparent CSS surfaces (URL bar, toolbar, bezel, sidebar, start page). The page-glass engine also alpha-mixes every non-media page element's text, backgrounds, borders, outlines and gradients (light DOM and open shadow roots) via live `--nf-page-alpha` / `--nf-page-alpha-strong` variables, so the opacity slider works on webpage content too while photos/videos stay fully opaque. Page glass uses a gentler curve than chrome surfaces: slider `0` = 100% opaque, `70` = 65% opaque (35% see-through), `100` = 50% opaque with text at 70% for readability. Toggle it and drag the percentage slider in the retro **GLASS** panel (palette command, `gC`, or the start page's `[ transparency ]` button), or use `firefox-crt transparency on|off|0-100`.
- **7 phosphor palettes + 367 base16 schemes** — `firefox/themes/*.json` holds the crunchy phosphor palettes (`retro-orange` default; exact Nixvim/glow `#ffb000` on `#0a0a08`, `green-phosphor`, `cyan-tron`, `blood-red`, `ice-blue`, `monochrome-white`, `vaporwave-magenta`) and `firefox/base16-themes.json` imports every base16 colorscheme from Nixvim's `base16-nvim` (`base16-default-dark`, all ateliers/gruvboxes/catppuccins/dracula/nord/ocean/schemer…, 367 total; regenerate with `scripts/gen_base16_themes.py <base16-nvim-plugin-dir>`). Together they are the single source of truth for chrome (CSS vars), the content overlay, the extension UIs, the command palette/bar, the native Vim badge/hints and the terminal.
- **Build-time + runtime theme** — `nixfox.defaultTheme` (default `retro-orange`) and `nixfox.defaultPreset` (`dim` / `standard` / `overdrive`) are Home Manager options. Runtime choices live in `~/.local/state/firefox/{settings.json,override.css}` (Ghostty/glow pattern) and are read through `nixfox-ctl` (`pkgs/nixfox-ctl.nix` + `scripts/nixfox_ctl.py`), which also serves as the Firefox native-messaging host and fastfetch-style system-info provider.
  - `firefox-set-theme [name|--reset]` — fzf palette picker.
  - `firefox-crt …` — `preset dim|standard|overdrive`, `set <knob> <value>`, `toggle <knob>`, `overlay|flicker|curvature|bezel|power-on|transparency [on|off|0-100]`, `reset`. Knobs: scanlines, bloom, vignette, overlay_strength, transparency_level (0-100); bezel, power_on, overlay, flicker, curvature, transparency (on/off).
  - `nixfox-ctl`/`nixfox-native-host` also multiplexes PTY terminal sessions (`termOpen`/`termWrite`/`termResize`/`termClose`) for the browser terminal tab and launches external terminal apps (`openTerminal`: macOS Terminal.app/Ghostty, Linux `$TERMINAL`/default).
  - **Live updates, no restart** — `firefox/live-chrome-autoconfig.js` is injected through the Nixpkgs Firefox wrapper's AutoConfig (`mozilla.cfg`) and mirrors `default-theme.css` + `override.css` into a `<style>` element in every browser window, so URL bar/toolbar/bezel changes (palette, CRT knobs, transparency) apply instantly. The extension background polls the runtime state for fish-CLI changes and broadcasts them; extension pages/sidebar/start page/terminal and the website CRT tint/scanline layers update live too. The same bridge consumes `~/.local/state/firefox/chrome-action` for privileged sidebar/focus actions (`nixfox-ctl action toggle-sidebar|focus-sidebar|hide-sidebar|focus-content`), avoiding the user-gesture restriction on `sidebarAction.toggle()`; it focuses the inner `webext-panels-browser` wrapper when moving control into an extension sidebar.
- **Terminal toggles** — `Alt+x` float, `Alt+b` bottom, `Alt+s` side (each toggles; matched by key code in every mode so Option never types `≈ ∫ ß`) and `Space t` (default terminal). `nixfox.terminal.{backend,position,ratio,command}` picks the default: `ghostty` (Ghostty running `nvim`, tiled beside/under the window by `pkgs/nixfox-tile.nix` / `scripts/nixfox-tile.swift` through macOS Accessibility) or `xterm` (the faster in-browser terminal in a split). Float is always a centered in-browser popup. `Alt+l`/`Alt+j` past the browser edge focuses the tiled Ghostty; `nixfox-ctl focus-browser` brings the browser back (call it from nvim). One-time setup: System Settings → Privacy & Security → Accessibility → allow `nixfox-tile` (re-grant if its store path changes).
- **Tmux-style tiling** — every pane is a real tab; `Ctrl-w v|s|q|o|=|hjkl|HJKL|w` (NIXFOX normal mode), `Alt+hjkl` focus, `Alt+Shift+hjkl` resize, `:vsplit|:split|:only|:layout save|load <name>`. Layouts are not restored after a Firefox restart or session restore (saved layouts reload by name). New panes only accept http(s), `about:blank` and NIXFOX pages.
  - Full tiling guide (keys, ex commands, recipes, troubleshooting): [`docs/nixfox-tiling.md`](docs/nixfox-tiling.md), also in the browser as `:help tiling`.
- **Custom NIXFOX extension** (`firefox/extension/`, built as an XPI by `pkgs/nixfox-extension.nix`) provides:
  - **Start page** (new-tab override): TUI desktop with slim top status bar and centered terminal panel; an animated braille port of Nixvim's **gothic-l** screensaver scene (Cloister Black L outline generated at build time from the same recipe as `~/nixvim`, rendered live in three phosphor tones), a fastfetch-style readout (`user@host`, OS, CPU, memory, battery, uptime, `NIXFOX <version> / <theme>`), live clock/date, palette swatches, and a short skippable CRT power-on animation on every start page. No wordmark/search prompt/quick links/quotes — just the art, clock and system status.
  - **Neo-tree tab sidebar** (`sidebar_action` replacing native tabs): opener-hierarchy tree with box-drawing connectors, collapsible branches, pinned section, container sections, other-windows section, live `/` filter, active/favicon/audio/close indicators, drag reorder, and Vim keys (`j/k`, `g/G`, `Enter`, `x`, `p`, `h/l`, `z`, `/`, `t`).
  - **Command palette** (retro fuzzy overlay): a pinned **TERMINAL** quick-action group at the top (open embedded terminal tab, launch external Terminal.app/default terminal, launch Ghostty), followed by recent tabs MRU, all tabs, search/open URL (DuckDuckGo fallback), bookmarks, history, recently closed tabs, NIXFOX commands & CRT controls (themes, presets, knobs, sidebar, overlay…), and a keybinding cheat sheet generated from the same keymap table as the native Vim layer. Opened by **`Space Space`** or **`<C-p>`** on web pages, the start page, sidebar and terminal page, plus **`Alt+Shift+P`** / the toolbar button (standalone palette fallback on privileged pages). Search for **`colorscheme`** to pick the **Colorscheme picker** GUI entry (also `:colorscheme` / `:theme-picker`). While the palette input is focused the status bar shows `INSERT` / `palette · …`; fast **`jk`** inside it removes the typed `j`, keeps the palette open, blurs the input and enters palette **NORMAL** mode (`NORMAL` / `palette-normal · …`) — `j/k`, arrows or `Tab`/`Shift+Tab` move selection, `g`/`G`/`Home`/`End` jump to first/last, `Enter` runs the selected action, `Esc` closes, and `i` or `/` returns to the query input at the saved caret in INSERT. Clicking the input resumes INSERT, and focus is re-asserted against browser-command or page focus races so typing never leaks into page inputs.
  - **Colorscheme picker GUI** — a separate retro modal palette chooser for all **374 themes** (7 phosphor + 367 base16). The preview card shows palette swatches and a mock statusbar/terminal, while hovering a card or moving with `j/k`, arrows or `Tab` previews the theme live across the page, NIXFOX overlays/status bar, and browser chrome (a temporary `theme-preview.css` bridged by AutoConfig) without changing `settings.json`. `Enter` (or double-click) commits the selected theme, `Esc` cancels and restores the committed palette, `/` filters themes (e.g. `base16 gruvbox`), and `g/G`/`Home`/`End` jump to first/last.
  - **Native NIXFOX Vim layer** (`firefox/extension/shared/vim.js` + `vim.css`): runs on every `http(s)/file` page and on the NIXFOX start page, sidebar and terminal page — no third-party extension needed.
    - **Full-width retro status bar** at the bottom of every surface, styled after `~/nixvim`'s `lualine`/`StatusLine` (`StatusLine` bg accent / fg bg, `StatusLineNC` bg-alt / fg-dim, no separators): mode block (`NORMAL`, `INSERT`, `VISUAL`, `COMMAND`, `HINT`; `TREE` on the sidebar, `TERMINAL` on the terminal page), page/sidebar/terminal context, and live right-hand `theme` / `preset` / `glass %` readout. All colours come from `--nf-*` variables so the bar recolours live with the theme.
    - **Modes**: status bar modes follow real state. Clicking or tabbing into an input/textarea/contenteditable enters INSERT mode; `<Esc>` / `<C-[>` leaves insert mode and closes NIXFOX overlays. Press **`v`** in normal mode for **VISUAL** (DOM text selection): `h/j/k/l`, arrows or `w/b` extend the selection, **`y`** copies it to the clipboard, `Esc`/`v` exits.
    - **Vim inside text fields**: while typing in a search box/input/textarea/contenteditable, **`jk`** (within 200 ms) removes the just-typed `j` and switches to NORMAL while keeping that field focused — the status bar shows `NORMAL` and `input-normal · …`. In input-normal mode **`h/l`**, arrows, **`w/b/e`**, **`0/^/$`** move the caret (textarea `j/k` move by line; single-line `j/k` scroll the page), **`x`**/**`X`** (or Delete/Backspace) delete at/before the caret through the native value setter so framework inputs update, and **`i/a/I/A`** return to INSERT at the current caret (append/start/end). Other normal keys (`:`, Space leader, `f`, `H/L`, …) still work. `<Esc>` from insert saves the field/caret: **`i`** / **`gi`** refocus the last edited field at its saved caret instead of selecting the first input; clicking/tabbing into an input enters INSERT normally.
    - **Fast insert chords** (200 ms window): `jk` as above; `jl` → remove `j`, blur, open the `:` command bar (saving the field/caret). Typing `j` then `k`/`l` more slowly leaves the text untouched.
    - **Normal navigation**: smooth `j/k/h/l` scrolling (220 ms rAF easing, mouse-aware scrollable containers), `d/u` half-page, `gg/G` top/bottom, **`H`/`L`** history back/forward, `f`/`F` hint links/controls (current/new tab), `i`/`gi` focus first input, `r` reload, `<Tab>`/`<Shift+Tab>` MRU HUD with `Enter`/`Esc`.
    - **Leader keys**: `Space Space` palette · `Space t` terminal tab · `Space e`/`Space h`/`gB` smart sidebar focus/toggle · `gC` GLASS panel · `gT` terminal · `Alt+h` focus sidebar, `Alt+l` focus page content.
    - **`:` command bar** on web pages, start page, sidebar and terminal page (terminal: `Ctrl+Shift+;` or `[ : ]` button; page/sidebar/start just `:`). Commands with fuzzy completion: `:terminal`, `:terminalapp`, `:ghostty`, `:palette`, `:sidebar`, `:glass`, `:split [url|terminal|start]`, `:vsplit [...]`, `:unsplit`, `:colorscheme` (alias `:theme-picker`), `:theme <name>`, `:crt preset|set|toggle|transparency|reset`, `:open <url>`, `:tabopen <url>`, `:search <q>`, `:reload`, `:back`, `:forward`, `:tabclose`, `:mru`, `:reset`, `:help`.
    - **Splits** go through the tiling engine (docs/nixfox-tiling.md): `:split [url|terminal|start]` stacks and `:vsplit` puts the new pane beside the ACTIVE page; `:unsplit`/`:only` return to one pane; the palette SPLIT group and the terminal toggles (xterm fallback) use the same code.
    - **No flicker on load**: web pages rely on the active runtime `override.css` variables from first paint and `page-effects.css/js` build the CRT layers at `document_start` (no build-time orange fallback); extension pages hydrate the last theme synchronously from the background's localStorage cache (`shared/boot.js`) and stay masked until the real state arrives, so no retro-orange or normal-view flash before CRT.
  - **Sidebar focus & shortcuts**: **`Space e` / `Space h` / `gB`** focus the tab-tree sidebar when content is focused (showing it if hidden) or hide it and return focus to the page when the sidebar is focused; **`Alt+h`** focuses the sidebar, **`Alt+l`** returns to page content; `Esc` in the sidebar returns to the page. The sidebar handles `j/k/g/G/Enter/x/p/h/l/z///t/:` itself; `:` opens the command bar in the sidebar, `Space Space` opens the palette on the active page, `Space t` opens the terminal. Sidebar focus is real: AutoConfig focuses the inner `webext-panels-browser` wrapper browser before the tree receives `focus-tree`; `Enter` on a tab activates it and hands keyboard control back to the page.
  - **Recent-tab FLIFO cycling on `Tab`**: `<Tab>`/`<Shift+Tab>` open a retro MRU HUD overlay and walk the recent-tab stack; `Enter` commits, `Esc` cancels, clicking a row jumps to it. Works in normal mode and leaves Tab untouched in inputs.
  - **GLASS transparency panel**: retro floating panel (title, toggle, percentage slider 0–100%, quick presets, live preview) — opened from the palette, `:glass`, `gC` on web pages, or the start page `[ transparency ]` button / `g c` sequence. Mouse drags and clicks work; changes save to state and apply to chrome live.
  - **Embedded terminal** (`terminal/terminal.html`): xterm.js rendering real fish/zsh/bash PTY shells spawned by the `nixfox` native host (`termOpen`/`termWrite`/`termResize`/`termClose`). `:terminal`, `Space t`, the palette's first quick action or the start page `[ terminal ]` button opens a terminal browser tab (`Alt+t` inside terminal spawns another). tmux-style layout: `Alt+\` splits the active pane right (side), `Alt+-` splits down (bottom), `Alt+hjkl` moves focus between panes, `Alt+x` closes the pane (closing the last one closes its tab), `Alt+z` zooms/unzooms, `Alt+t` new terminal tab. Each pane keeps its own live shell and palette. External launchers on the native host: `:terminalapp` opens Terminal.app on macOS (or `$TERMINAL`/default terminal on Linux), `:ghostty` opens Ghostty on macOS/Linux; both also appear in the pinned palette TERMINAL group and work via `Alt+Shift+P`/`[ : ]`.
- **First-run polish** — the sidebar open state is seeded via `sidebar.backupState`; the NIXFOX background closes SponsorBlock's onboarding tab once, and redirects the very first window's `about:newtab` to the start page if the extension loads after the initial tab.

```bash
firefox-set-theme                    # fzf picker over the 7 palettes (applies live)
firefox-set-theme cyan-tron          # apply directly, no restart needed
firefox-set-theme --reset            # back to build-time default
firefox-crt                          # show current state + usage
firefox-crt preset overdrive         # dim / standard / overdrive
firefox-crt set scanlines 70         # 0-100 (also bloom, vignette, overlay_strength, transparency_level)
firefox-crt toggle flicker           # bezel, power_on, overlay, flicker, curvature, transparency
firefox-crt transparency 40          # enable glass mode at 40% see-through (or on/off)
firefox-crt overlay off              # alias for the boolean knobs
firefox-crt reset                    # clear runtime override
```

**Dev loop & smoke tests** (never touches `~/.config/firefox` or your running Firefox; `scripts/nixfox-dev.sh`):

```bash
make nixfox-dev   # build from the working tree, relaunch a separate -no-remote Firefox on ~/.cache/nixfox-dev/profile (PID tracked; rerun to reload)
make nixfox-dev-stop   # stop only that dev instance
make nixfox-test  # fresh temp profile + headless geckodriver/selenium/pytest in firefox/tests (extension loaded, jk/jl, hints, media, ...)
```

Tests for known-broken behaviour are `xfail(strict=True)` with a `phase N` reason, so the suite passes now and goes red (XPASS) when a phase fixes it.

### ipad-display.nix

Uses an iPad as the screen of a Mac with no monitor attached, over Sidecar (macOS layer).

Sidecar closes itself about 30 ms after connecting when it would be the only display. Two launchd agents work around that:

- **`ipad-vdisplay`** creates a virtual monitor whenever no physical one is attached and mirrors it to the iPad. If Sidecar still drops right after connecting, it makes the iPad the main screen instead. The virtual monitor goes away when a real one is plugged in.
- **`ipad-display`** connects the iPad at login and retries every 20 seconds.

**1. Set up** (installs the helper, SidecarLauncher, the command and both agents; needs a flake checkout in `~/dotfiles`):

```bash
make ipad-display-setup
```

It stays inactive until it is turned on, so other Macs using this repository are unaffected.

**2. Turn it on or off** (survives restarts):

| Command | Make target | Effect |
|---|---|---|
| `ipad-display on` | `make ipad-display-on` | Turn the setup on and connect the iPad |
| `ipad-display off` | `make ipad-display-off` | Turn the setup off and disconnect |
| `ipad-display toggle` | `make ipad-display-toggle` | Switch between the two |
| `ipad-display status` | `make ipad-display-status` | Show the current state |

`ipad-display session` only connects or disconnects the iPad and leaves the setup on (a disconnect lasts until the next restart). Bind it to a key by running `~/.nix-profile/bin/ipad-display session` from a Shortcuts "Run Shell Script" action.

Turning the iPad off is refused while it is the only screen; add `--force` to the `ipad-display` command to do it anyway.

**Options** (`services.ipadDisplay.*`): `enable` (default `true`; `false` uninstalls it) and `deviceName` (default `null`: the first reachable iPad).

**Headless start:** with FileVault on, nothing runs until the password is typed, so keep a USB keyboard attached. Wi-Fi and Bluetooth must be on, but no network is needed. The helper uses the private `CGVirtualDisplay` classes, which a macOS update can break; an HDMI dummy plug is the fallback. Log: `~/Library/Logs/ipad-vdisplay.log`.

### claude-remote.nix

Starts a Claude Code [Remote Control](https://code.claude.com/docs/en/remote-control) server at login, so a headless Mac can be helped from the Claude mobile app (macOS layer). Installed by every switch, inactive until turned on.

**1. Set up** (installs it, asks for the hotspot name and Claude's one-time permission, then turns it on):

```bash
make claude-remote-setup
```

**2. Turn it on or off** (survives restarts):

```bash
make claude-remote-on      # also -off, -toggle, -status
claude-remote hotspot NAME # change the fallback hotspot; it must already be saved on the Mac
```

- The session works in `~/dotfiles` (`services.claudeRemote.directory`) and asks on the phone before it changes anything.
- Every minute, if there is no network at all, the Mac joins the hotspot. The name is kept in `~/.local/state/claude-remote/`, not in this repository.
- Like everything else, it only runs once the FileVault password has been typed. Log: `~/Library/Logs/claude-remote.log`.

### opencode-lmstudio.nix

macOS-only launcher (`opl`) that opens [opencode](#opencodenix) against [LM Studio](https://lmstudio.ai)'s headless local server, exposing **only** models that are present on disk and can actually run on this machine.

- **Deployment** — lives in the `darwin/` layer, so the `opl` command, the pinned Python interpreter, and [`opl.py`](modules/darwin/opl.py) never exist on Linux hosts. Deployed with `pkgs.writers.writePython3Bin` (stdlib only) and added to `home.packages`.
- **Server** — starts `lms server start` on demand (headless, default port `1234`) and reuses an already-running server. Before selecting models it runs `lms unload --all`, freeing the full RAM budget; this also unloads models held by Bionic.
- **Inventory** — reads `lms ls --json --llm`, keeping LLMs with non-zero size. A model is dropped when `lms load <key> --estimate-only` exits non-zero (missing/incomplete files) or cannot fit the budget; every skipped model is reported with the reason.
- **Context sizing** — picks the largest power-of-two context (`8192` … model max) that fits the RAM budget: `0.85 × physical RAM − 2 GiB − any models loaded after the initial unload`. GGUF models use LM Studio's own estimate at each candidate; MLX/flat estimates derive KV-cache bytes from the model's `config.json` (`text_config`).
- **opencode config** — injected through `OPENCODE_CONFIG_CONTENT` (no edits to the managed `opencode.json`): `enabled_providers = ["lmstudio"]`, a default model, and a `lmstudio` provider displayed as **Local LLM** with a whitelist of the selected models and their per-model context limits. opencode is launched with `--standalone`; without its own private server the background service ignores `OPENCODE_CONFIG_CONTENT`, so `/model` never sees the local provider.
- **Lifecycle** — opencode JIT-loads a model on the first request after the model is chosen with `/model` → **Local LLM**. The launcher snapshots loaded instances after the initial unload and, when opencode exits (including `SIGINT`/`SIGTERM`/`SIGHUP`), unloads the instances it created.

```bash
opl                    # unload all models, then open opencode
opl -m lmstudio/qwen/qwen3.8-27b
opl --print-config     # show the generated config + chosen contexts (no unload)
opl --verbose          # explain model/context selection
opl --no-server        # do not auto-start LM Studio
```

Inside opencode, type `/model` and choose **Local LLM** to switch between the loadable local models. Selecting a model and sending a prompt triggers LM Studio's JIT load.

Tunables: `--ram-fraction` (default `0.85`), `--reserve-gib` (default `2`), `--max-context` (default `262144`).

### roblox.nix

macOS-only Roblox/Luau development layer. Roblox Studio itself is deliberately **not** packaged: it installs and updates through Roblox's own installer, and its MCP server ships inside the `.app`. Everything on our side of that boundary is pinned by nixpkgs.

- **Toolchain** — `rojo` (filesystem ↔ DataModel), `selene` (lint), `stylua` (format), `luau-lsp`, `luau`, and `lune`. `wally` is intentionally absent because nixpkgs marks it `badPlatforms` on `aarch64-darwin`; pin its prebuilt release in a project's `devenv.nix` if a game ever needs packages.
- **Studio MCP** — registers `mcp.servers.roblox` so OpenCode can read the game tree, edit scripts, run Luau, and drive playtests against an open Studio session. Tool enumeration is slower than a typical MCP server, hence explicit `timeout` values (`startup 60s`, `catalog 120s`, `execution 300s`).
- **`roblox-studio-mcp`** — a wrapper installed by nix that locates Studio's bundled `StudioMCP` on macOS (or `%LOCALAPPDATA%\Roblox\mcp.bat` on Windows) and execs it, failing loudly when Studio is missing. Projects commit `.opencode/opencode.json` and `.mcp.json` that reference this name, so no absolute `.app` path ever lands in a repository.
- **`luau-lsp-roblox`** — the language server OpenCode drives for `.luau`/`.lua`. It passes `--sourcemap=sourcemap.json` and `--definitions=globalTypes.d.luau` only when those files exist, because handing luau-lsp a missing path makes it fail at startup. Registered through `programs.opencode.settings.lsp`.
- **Enabling it** — once in Studio: Assistant → `…` → Manage MCP Servers → *Enable Studio as MCP server*. The green indicator means a client connected. Studio scans `~/Documents/Roblox/Plugins` only at startup, so refresh the Rojo plugin by quitting Studio fully before reopening.

### glow.nix

Declarative theming for the [`glow`](https://github.com/charmbracelet/glow) terminal markdown renderer. Every `glow/themes/*.json` (a glamour v2 `ansi.StyleConfig`) is deployed to `~/.config/glow/themes/<name>.json`, so the theme set is defined entirely by files in the repo.

- **Default theme** — `~/.config/glow/glow.yml` sets `style` to the `retro-orange` theme, derived from the Nixvim `retro-orange` colorscheme palette.
- **Runtime override** — `GLOW_CONFIG_HOME` points at `~/.local/state/glow`, which glow reads *before* `~/.config/glow`, so the picker can change the active theme without editing the managed config.
- **`glow-set-theme`** — a fish function that shows an `fzf` picker over `~/.config/glow/themes.list` (regenerated at rebuild, so newly added themes appear automatically). Pass a name to set it directly, or `--reset` to return to the default.

```bash
glow-set-theme            # fzf picker
glow-set-theme gruvbox    # set directly
glow-set-theme --reset    # back to retro-orange
```

Bundled themes: `retro-orange`, `gruvbox`, `nord`, `tokyo-night`, `catppuccin-mocha`, `dracula`, `blood-red`.

### epub.nix

Declares the tooling used by [`scripts/build-epubs.sh`](scripts/build-epubs.sh) to turn the `~/interview-prep` markdown tree into EPUB books. Everything is pulled from the Home Manager profile — nothing is installed or downloaded at build time:

| Package | Purpose |
|---|---|
| `epubcheck` | EPUB 3 validation; each built book is checked and the script fails if any is invalid |
| `dejavu_fonts` | Provides `DejaVu Sans Mono`, embedded and used for code blocks and ASCII/box-drawing diagrams |
| `fontconfig` | Provides `fc-match`, used by `build-epubs.sh` to locate the font on both Linux and macOS |
| `python3` | Runs the [`epub-preprocess.py`](scripts/epub-preprocess.py) sanitizer |

`pandoc` (the actual converter) already lives in [`packages.nix`](#packagesnix).

### video-editor.nix

Offline tooling an agent needs to turn raw footage into an edited video. `ffmpeg` comes from `packages.nix`.

| Command | Purpose |
|---|---|
| `video-transcribe clip.mp4 [-o dir] [-l en] [-t 1] [--prompt "names"]` | Local Whisper: writes `clip.words.json` (per-word times), `clip.srt` and `clip.transcript.txt`. `-t` picks the audio track when the mic is recorded separately |
| `video-python` | Python with OpenCV, PySceneDetect, librosa, NumPy, Pillow and soundfile |
| `auto-editor` | Cuts silence; `--export resolve` writes a timeline for DaVinci Resolve |
| `whisper-cli`, `sox`, `mediainfo` | Raw building blocks |
| `vedit` | Edit-plan engine: scan, sync, animation clips, cached renders, review sheets, a notes player, `profile`/`learn`/`taste` (separate taste profiles in `video-style/`, each learning from its own approved edits; logs and media there are git-ignored) and `selftest` (run before accepting a tool update) |

The Whisper model is pinned in the Nix store: large-v3-turbo (1.6 GB) on macOS, small (490 MB) on Linux. `VIDEO_WHISPER_MODEL`, `VIDEO_VAD_MODEL` and `VIDEO_FONTS_DIR` (Montserrat, for captions) are exported.

The editing judgement (stages, and which animation engine a moment deserves, if any) is in [`skills/video-editor`](skills/video-editor/SKILL.md). Animation sources are pinned in the module: [pixelfx](https://github.com/patch-gg/pixelfx), [video-shotcraft](https://github.com/Vincentwei1021/video-shotcraft), [lemo-opuscar](https://github.com/lemomo-ai/lemo-opuscar) and [remocn](https://github.com/Remocn/remocn) by commit, Manim and librosa from nixpkgs, and Remotion, react-three-fiber and react-three-rapier through `video-editor/motion/package-lock.json` (installed into `~/.cache/video-editor` on first use).

### retrocrt.nix

Installs [`retrocrt`](scripts/retrocrt.py) — a video styliser that wraps a clip in a thick curved CRT bezel, gently degrades the picture, and stamps it with a camcorder-style date, wall clock, and video timecode. Anything ffmpeg can read is a valid input (mp4, mkv, mov, webm, ts, …).

`pkgs/retrocrt.nix` pins everything the script needs so it behaves the same on macOS and Linux:

| Component | Why it is pinned |
|---|---|
| `ffmpeg` | All pixel work: scaling, bloom, scanlines, grain, displacement wobble, glitch, lens curvature, vignette, drawtext, encode |
| `python3Packages.pillow` | Renders and caches the bezel, scanline, and rolling-band assets |
| `dejavu_fonts` (`DejaVuSansMono-Bold`) | Timestamp / timecode font, exported as `RETROCRT_FONT` |

Assets are cached in `${XDG_CACHE_HOME:-~/.cache}/retrocrt/` and regenerated only when their parameters change.

#### Quick start

```bash
crt clip.mp4                            # classic, parallel (default), -> clip-retro.mp4
crt clip.mp4 -o out.mp4 --preset vhs    # heavy VHS look
crt clip.mp4 --preset subtle            # barely-there retro
crt clip.mp4 --jobs 1                   # single process, old behaviour
crt clip.mp4 --preview 20               # first 20s only -> clip-preview.mp4
crt clip.mp4 -o out.mp4 --fast          # VideoToolbox (macOS, lower quality)
```

Quote filenames that contain spaces, `:` or `｜`:

```bash
crt "Best Bits of Season 4： Volume 1 ｜ Rick and Morty ｜ adult swim.mp4"
```

#### Presets

| Preset | Pixelation | Scanlines | Grain | Bloom | Chroma bleed | Glitch | Timestamp |
|---|---|---|---|---|---|---|---|
| `subtle` | mild | faint | light | soft | 1 px | rare | off |
| `classic` | visible | strong | medium | medium | 2 px | moderate | date + clock + timecode |
| `vhs` | heavy | strong | heavy | strong | 4 px | frequent + rolling band | date + clock + timecode + blinking `REC` |

`--intensity N` scales every effect at once (`0` = almost clean, `1` = preset default, `2` = doubled). Individual effects can be turned off with `--no-scanlines`, `--no-bezel`, or `--no-timestamp`.

#### Bezel

The screen opening is a rounded rectangle by default (gentle corners, straight edges) drawn over slightly over-scanned video, giving a rectangular CRT housing rather than an oval tube. Set `--bezel-radius 0` to use a superellipse controlled by `--bezel-curve` instead.

| Flag | Default | What it does |
|---|---|---|
| `--bezel-style plastic\|wood\|metal` | `plastic` | Body material and default colour |
| `--bezel-thickness F` | `0.045` | Frame thickness as a fraction of output height (`0.02` thin, `0.10` chunky) |
| `--bezel-radius F` | `0.05` | Corner radius as a fraction of the window. `0.03` subtle, `0.10` soft TV, `0` switches to the superellipse |
| `--bezel-curve N` | `6.0` | Superellipse exponent when `--bezel-radius 0`: `2` = ellipse, `4` = rounded TV, `8+` = squarer |
| `--bezel-color '#rrggbb'` | style-based | Override the plastic/wood/metal colour |
| `--no-highlight` | off | Remove the inner rim highlight |
| `--height PX` | source + bezel | Fixed output canvas height (e.g. `1080`); width follows the source aspect |
| `--no-bezel` | off | Keep all effects but skip the frame and canvas padding |

#### Timestamp and timecode

`classic` and `vhs` draw three things in the bundled mono font:

- **Date** — top-left, e.g. `JUN 01 1994` (`--stamp-date`).
- **Wall clock** — top-left, ticks from `--stamp-start` (default `1994-06-01 23:58:00`).
- **Video timecode** — bottom-right `HH:MM:SS`, always starts at `00:00:00` and follows the clip's own PTS.

`vhs` adds a blinking red `● REC` next to the date and a 1 px RGB ghost. Use `--no-timestamp` to hide all of it, or `--stamp-date 'DEC 25 1987'` / `--stamp-start '1987-12-25 18:00:00'` for a different era.

#### File size

Grain, scanlines and wobble are high-frequency noise, so x264 has to spend far more bits on them than on the clean source. At the default CRF 22 a grainy 1080p clip is typically **2–3× the source size**, and CRF 18 can be 4×. The canvas is also ~15% larger than the source frame by default.

Levers, in order of impact:

| Option | Effect |
|---|---|
| `--maxrate 1400k` | Caps the video bitrate; usually lands near the source size (~10–20% bigger). Best single knob for size |
| `--crf 24` / `--crf 26` | Lower quality, smaller file; grain hides most of it |
| `--height 1080` | Removes the extra canvas pixels (~20–25% smaller) |
| `--intensity 0.7` or `--preset subtle` | Less grain/scanlines → much better compression |

Example roughly matching a 1.4 Mbit/s source:

```bash
crt episode.mp4 --maxrate 1400k
```

#### Audio

Audio is transcoded to **AAC 192 kbit/s** by default so the result plays everywhere, including QuickTime and Apple Books. This matters for sources whose audio is Opus or Vorbis (common in MP4/WebM), which ffmpeg can mux but Apple players cannot decode. Use `--copy-audio` to keep the original stream untouched, or `--audio-age` to muffle it (`highpass` + `lowpass`) and add a short echo, which pairs well with `vhs`.

#### Output, batch mode and progress

- Single input without `-o` → `<name>-retro.mp4` next to the source (`<name>-preview.mp4` with `--preview`).
- Single input with `-o file.mp4` → exact path.
- Multiple inputs with `-o dir/` → `dir/<name>-retro.mp4` for each; without `-o` they land beside each source.
- Encoding writes H.264 `yuv420p` with `+faststart` (CRF 22, AAC audio). `--crf` changes quality; `--maxrate 1400k` caps the bitrate if file size matters. `--fast` switches to macOS VideoToolbox.
- The encode goes to a sibling `<name>.part.mp4` first and is renamed only after ffmpeg finalizes the container. If the run is interrupted (Ctrl+C, SIGTERM, closed terminal, crash), the partial file is deleted, so you never get a `moov atom not found` MP4 under the real name.
- An existing output is never replaced unless you pass `--overwrite`.
- Progress is shown when stderr is a terminal: a live bar per segment plus a total line, or one bar for `--jobs 1`. Hidden automatically when piped; `--no-progress` disables it.

#### Parallel encoding (`--jobs`)

`--jobs` (default `auto`) splits a single video into frame-aligned segments, encodes them concurrently, then concatenates the result and muxes one audio pass:

| Value | Behaviour |
|---|---|
| `auto` (default) | `round(cores / 3)`, clamped to `2..6` — 4 jobs on a 12-thread Mac; 2 on an 8-thread one |
| `N` | exactly N segments / concurrent files |
| `1` | old single-process path (no splitting) |

With several inputs, `--jobs` instead runs up to N files concurrently (each with its own ffmpeg process).

Details:

- Effects are time-aware across joins: each segment's PTS is offset before filtering and reset afterwards, so glitch/wobble/rolling-band timing, the wall clock, and the video timecode stay continuous.
- Segments are cut by frame count, not approximate seconds, so joins are clean (±1 frame in practice, invisible under the CRT treatment).
- Audio is encoded once for the whole clip and muxed at the end, avoiding AAC gaps at boundaries.
- Work happens in `.retrocrt-<random>/` beside the output; it is removed on success, failure, or interrupt. Temp disk usage is about one extra copy of the output.
- Each segment gets its own live progress bar (percent, elapsed/total, per-segment speed); a total line appears when the run completes.

**Measured** on a 12-thread Apple Silicon Mac, 1080p `vhs`: ~65s single-process → ~34s with 4 jobs for a 60s clip (~1.9×). The single process already uses ~6 cores, so 4–6 jobs is the practical ceiling without reducing quality or using `--fast`. Each segment gets `cores / jobs` encoder and filter threads, so all bars advance together instead of one racing ahead. The environment variables `RETROCRT_SEG_THREADS` and `RETROCRT_SEG_FILTER_THREADS` override those values for tuning.

The first few seconds show all bars at 0% while x264 warms up; after that they advance in lockstep.

#### Preview mode (`--preview`)

`--preview SECONDS` encodes only the first N seconds and writes `<name>-preview.mp4` (unless `-o` is given). Timestamps still start at zero, so a preview matches the final output exactly. Combine with `--jobs` as usual.

```text
  [#################-------------]  57.3%  11:32/20:08    1.42x
```

#### Recipes

```bash
# Clean-ish retro for an anime episode, 1080p
crt episode.mkv -o episode-retro.mp4 --preset classic --height 1080

# Fast look-dev: 20s preview in ~10s instead of rendering the whole episode
crt episode.mkv --preview 20 --preset vhs

# Tune the parallel split explicitly
crt episode.mkv --jobs 4

# Full VHS pastiche with reproducible glitches and degraded audio
crt holiday.mp4 --preset vhs --audio-age --seed 1994

# Old camcorder date, thin metal frame, no scanlines
crt wedding.mp4 --stamp-date 'AUG 14 1993' --bezel-style metal \
    --bezel-thickness 0.04 --no-scanlines

# Batch a season folder, keeping each file beside its source
crt Season\ 04/*.mkv --preset subtle --seed 7

# Preview the filtergraph without encoding
crt clip.mp4 --dump-filter
```

#### Performance

The wobble/displacement, bloom, grain and lens stages run per pixel and dominate CPU time; a 1080p `vhs` encode needs roughly 6 s of CPU per second of video. `--jobs auto` already turns that into ~2× wall-clock speedup on a 12-thread machine. For long episodes:

1. `--jobs 4` (or `auto`) is the measured sweet spot; more jobs oversubscribe and get slower.
2. `--fast` (VideoToolbox) offloads x264 and is the next biggest win, at some quality cost.
3. `--preset subtle --intensity 0.6` skips the heaviest grain/bloom.
4. `--height 720` roughly halves the pixel work.
5. Bezel and scanline PNGs are cached, so repeat runs start immediately.
6. `--preview 20` checks a preset in seconds.

#### Troubleshooting

| Symptom | Fix |
|---|---|
| Looks too clean | Raise `--intensity` (e.g. `1.4`) or move to a stronger preset |
| Glitches too frequent/rare | `--intensity` scales them; `--seed` only changes the pattern, not the rate |
| Too slow on a long clip | `--jobs auto` is on by default; try `--fast`, `--height 720`, or lower `--intensity` |
| Parallel run slower than expected | Try `--jobs 4`; 8+ jobs oversubscribe a 12-thread machine. Very short clips also pay process-startup overhead, so `--jobs 1` can win. |
| Timestamp missing | `--preset subtle` has none; use `classic`/`vhs` or check `--font` |
| Text clipped by the frame | Use the default bezel or reduce `--bezel-thickness`; very thick frames shrink the safe area |
| Bezel looks too oval | Default is a rounded rectangle (`--bezel-radius 0.05`); use a smaller radius (e.g. `0.03`) or `--bezel-radius 0 --bezel-curve 8` for squarer corners |
| Output is much larger than the source | Grain/scanlines dominate bitrate. Use `--maxrate 1400k`, `--crf 24`, `--height 1080`, or a lighter `--intensity` |
| Output is bigger than needed | Pass `--height 1080` (or lower); the canvas otherwise matches source height |
| QuickTime/Finder says the MP4 “could not be opened” | Update and re-run; older builds could leave a truncated file after an interrupt. The current version writes atomically and transcodes audio to AAC. Use `--overwrite` to replace the old broken file. |
| `moov atom not found` when probing | The file was never finalized; delete it and re-run (the temp-file write prevents this now) |
| Audio silent/unplayable in Apple apps | The source is likely Opus/Vorbis; the default AAC transcode fixes it (`--copy-audio` opts out) |
| Warnings about colourspace conversion | Harmless; the encode log is now quiet by default (`-loglevel error`) |

### learnharness.nix

[LearnHarness](https://learnharness.ai) — an agent harness for learning — built from the upstream `v0.7.0` tag, plus its terminal companion and a git-based sync layer. The Nix build produces the **Next.js standalone server**; the Electron shell is deliberately not built. On macOS a minimal `LearnHarness.app` starts that server and opens the browser.

- **Build** — [`pkgs/learnharness.nix`](#learnharness) uses `buildNpmPackage`. `next/font/google` is replaced with the same OFL families served from `public/fonts`, so the build is offline. The four core plugins and the authoring skill come from their own pinned npm caches (`fetchNpmDeps`).
- **Data** — `LH_DATA_DIR` points at `~/learning/learnharness-data`, a private git repository (`github:Ryuzaki5100/learnharness-data`) holding `chats/`, `graph/`, `study/`, `jobs/`, plugins and settings. Provider keys stay outside it in the app profile (`auth.json`), so the repository can be shared between machines safely.
- **Sync** — `lh-sync` (`modules/common/lh-sync.sh`, installed as a `writeShellApplication`) is the single implementation used by the app bundle, the Linux service and the TUI. `init` clones, `pull` fast-forwards, `push` commits, `cycle` pushes while the server is idle, `status` prints one line. Nothing auto-merges: if the remote moved while local additions are unresolved, the pull is refused and the affected paths are reported.
- **macOS** — install the official signed release from [learnharness.ai](https://learnharness.ai). The app owns its Electron shell and updates; Home Manager only links its data directory, `~/Library/Application Support/LearnHarness/data`, to `~/learning/learnharness-data` so it reads and writes the synced record. Provider keys stay in that profile, outside the repository.
- **Linux (including Raspberry Pi 5)** — `systemd.user.services.learnharness` runs the same server (`ExecStartPre = lh-sync pull`), and `learnharness-sync.timer` runs `lh-sync cycle` every five minutes, skipping while a turn is running. Teaching happens in a browser (locally or over the tailnet); `lhtui` browses records and runs opencode study sessions whose transcripts are saved under `study/`.
- **Skills** — the learning-data skill and the generated plugin-authoring bundle are vendored into `skills/` and redeployed by [`opencode.nix`](#opencodenix); `scripts/sync-learnharness-skill.sh` re-vendors both from the built derivation and refuses on a version mismatch.

### openclaw.nix

[OpenClaw](https://openclaw.ai) — a self-hosted AI assistant gateway — via the first-party `nix-openclaw` Home Manager module. Package, config, workspace bootstrap files and the `openclaw-gateway` systemd user unit are Nix-owned; only runtime state (bot token, sessions, automation history, sandbox stamps) lives outside the store.

- **Input** — `flake.nix` adds `github:openclaw/nix-openclaw`. Its prebuilt Node/pnpm binaries only cover x86_64-linux and aarch64-darwin, so on the Pi the flake scopes a Node 24.22 override to the OpenClaw package set and patches `pnpm-12.nix`'s platform table with `@pnpm/exe.linux-arm64`. The override is *not* applied globally: doing so rebuilt unrelated derivations (e.g. `webkitgtk` via `foliate`).
- **Model** — `opencode-go/deepseek-v4-pro`. The key is read at gateway start from `~/.config/openclaw/opencode-key` (mode 0600), populated from the stored `OpenCode Go` credential (`opencode auth export`).
- **Telegram** — the agent is a separate Telegram bot (created with @BotFather, no phone number), so its replies arrive as notifications from their own sender. `channels.telegram.tokenFile` reads `~/.config/openclaw/telegram-token` (a regular 0600 file; symlinks are rejected). Routing ids live in [`modules/linux/openclaw/telegram-ids.nix`](modules/linux/openclaw/telegram-ids.nix): with `ownerId = null` the bot only accepts DM pairing requests (`./scripts/openclaw-telegram.sh --pairing` / `--approve <CODE>`); once set, DMs and group senders are allowlisted to that id. `groupId` is the private forum supergroup **Openclaw** (Topics on, bot added as admin, BotFather `/setprivacy` disabled); `topics` maps workflow topic keys to thread ids. `./scripts/openclaw-telegram.sh --ids` pulls all three from the gateway log. WhatsApp was dropped: self-chat on the owner's number could not notify or be told apart from the owner.
- **Workflows** — each file in [`modules/linux/openclaw/workflows/`](modules/linux/openclaw/workflows/) is one ability. It can declare a forum `topic` with its own `systemPrompt` and `skills`, a Telegram `command`, sandbox `binds`, `sandboxPackages` (added to the Nix image) and `secrets` (copied to `~/.openclaw/sandbox-secrets/` and exported as env vars in the sandbox), plus `automations`. OpenClaw stores automations in SQLite, so `openclaw-automations-sync.service` reconciles them after every gateway start/rebuild via [`scripts/openclaw-automations-sync.py`](scripts/openclaw-automations-sync.py): jobs are named `nix:<name>`, recreated when their spec hash changes and removed when undeclared; jobs made from chat are untouched. Shipped: `ops` (`/status`, daily 08:00 check) and `jobs` (`/jobs`, Sunday 09:00 IST job-grabber sweep; `my_resumes` cloned at `~/repos/job-search/my_resumes` and mounted at `/home/sandbox/job-search`; Firecrawl key and the resume TeX set in the sandbox).
- **Logs** — the gateway logs to `~/.openclaw/logs/gateway.log`. The upstream unit wrote to `/tmp/openclaw/…`, which disappears on reboot and made systemd fail the unit with `209/STDOUT`.
- **Sandbox** — tool calls run in rootless Podman (`agents.defaults.sandbox`): read-only root, network `pasta` (git/curl need egress), workspace rw at `/workspace`, and three host mounts: `~/dotfiles` → `/repos/dotfiles` (rw), `~/repos` → `/repos/projects` (rw), and the GitHub SSH key/known-hosts/gitconfig (ro). The image is built by Nix ([`pkgs/openclaw-sandbox-image.nix`](pkgs/openclaw-sandbox-image.nix)) with `git`, `git-lfs`, `gh`, `openssh`, `curl`, `jq`, `python3`, and `ripgrep`; no Docker Hub or apt image is involved. The bot can therefore edit repos, commit, and `git push` over SSH.
- **Skills** — every `skills/*/SKILL.md` is passed to `programs.openclaw.skills`, so the gateway exposes all 36 repo skills through `skills.load.extraDirs`; `openclaw skills list` shows them.
- **Scripts** — [`scripts/openclaw-setup.sh`](scripts/openclaw-setup.sh) (switch + setuid helpers + linger + image + job-search clone + Telegram next steps), `openclaw-service.sh` (start/stop/restart/status/logs), `openclaw-status.sh` (units + Telegram + automations + sandbox + skills), and `openclaw-telegram.sh` (ids, pairing, send to a topic). Make targets: `make openclaw-setup`, `openclaw-status`, `openclaw-telegram ARGS=...`, `openclaw-sync`, `openclaw-logs`.
- **Nix-only rootless** — `podman` comes from Nix. Rootless containers still need `newuidmap`/`newgidmap` with the setuid bit, which the Nix store cannot carry, so [`scripts/setup-openclaw-userns.sh`](scripts/setup-openclaw-userns.sh) copies the Nix-built `shadow` helpers to `/usr/local/bin` with `sudo install -m 4755` once. `enable-linger` (on PATH via [`modules/linux/packages.nix`](modules/linux/packages.nix), source [`scripts/enable-linger.sh`](scripts/enable-linger.sh); idempotent, `--status`/`--disable`, optional user arg) runs `sudo loginctl enable-linger` once per machine so user units start at boot without a login; Home Manager cannot set this root-owned flag itself. Those are the only privileged steps; no apt packages are used.
- **Security note** — the sandbox now has network egress and a read-only view of the GitHub SSH key; prompt-injected content could use it. Keep the allowlist at one number, review pushes, and avoid force-pushes. The repo mounts are limited to `~/dotfiles` and `~/repos`.
- **Verification** — `./scripts/openclaw-status.sh`, `openclaw sandbox explain`, `openclaw skills list`, and an agent turn that runs `cd /repos/dotfiles && git status && ssh -T git@github.com` inside the sandbox.

## Skills

OpenCode skills are stored in `skills/` and auto-deployed to `~/.config/opencode/skills/<name>/` by the [`opencode.nix`](#opencodenix) module — every file in a skill directory is symlinked recursively, so a lean router `SKILL.md` can route to on-demand companions (`GUIDE.md`, `references/*.md`, `templates/`, `scripts/`) without bloating the always-loaded context.

The same tree is deployed to `~/.claude/skills/` by [`claude-code.nix`](#claude-codenix). `SKILL.md` is the agentskills.io format both tools implement, so nothing is duplicated: run `/update-docs`, `/orchestrate`, … in Claude Code, or ask for the skill by name in OpenCode. Because OpenCode turns commands rather than skills into slash commands, `/orchestrate` also has a thin OpenCode command wrapper (`skills/orchestrate/commands/orchestrate.md`, deployed by `modules/common/orchestrate.nix`) that loads the global `orchestrate` skill.

`/orchestrate` (adapted from fable-for-cheap) also ships its worker tiers as user-level Claude Code agents in `skills/orchestrate/agents/`, deployed by `orchestrate.nix`: `loop-scout` (Haiku, read-only search/read), `loop-chore` (Haiku, exact-spec chores), `loop-builder` (Sonnet, the code tier), `loop-expert` (Opus, diagnosis only) and `loop-reviewer` (Opus, read-only review). They are only used by the loop. `skills/orchestrate/agents/Explore.md` also replaces the built-in `Explore` agent in every session with a Haiku one (read-only Bash for git/`gh`, WebFetch), so bulk reads, git history and big-repo lookups never run on the session model; the global `CLAUDE.md` is untouched. `/orchestrate report [--days N|--all]` prints spend per model from local transcripts (`scripts/spend.js`), and `/orchestrate audit` checks the setup for wasted spend without changing anything.

### Naming convention

| Pattern | Kind | Examples |
|---|---|---|
| `work-*` skill, `/work-*` command | Cross-repo **session/workflow infrastructure** (harness-agnostic, attaches to any repo) | skill `work-ledger`; commands `/work-next`, `/work-wrap`, `/work-later`, `/work-queue`, `/work-interrupt`, `/work-usage`, `/work-attach` |
| `<project>-*` | Project/domain skill | `backrooms-*`, `pebble-*` |
| bare noun | One-off tool | `skill-creator`, `update-docs`, `content-to-diagram` |

`skills/work-ledger/commands/*.md` are deployed as `/work-*` slash commands to both harnesses by `modules/common/work-ledger.nix`; `skills/orchestrate/commands/orchestrate.md` is deployed to OpenCode only by `modules/common/orchestrate.nix` (Claude Code exposes the `orchestrate` skill directly as `/orchestrate`). The status line in `claude-code.nix` wraps `prodev status --line` and appends `work status-line` when the current repo has a ledger.

### work-ledger

Repo-tracked task queue, session continuity and cross-harness handoffs. State lives on the orphan branch `work/state` (control worktree outside the checkout), driven by `skills/work-ledger/scripts/work.mjs` — zero-dependency Node, vendored into each repo as `tools/work/work.mjs` by `scripts/attach.mjs`.

- **Daily session:** `/work-next` starts/resumes the top task; `/work-wrap` checkpoints and ends it. Interrupts use `/work-interrupt <thing>` (current task is paused with a resume block); `/work-later <thing>` adds backlog; `/work-queue` shows state; `/work-usage [today|24h|7d|all]` shows Claude Code and OpenCode Go usage side by side.
- **One skill, thin commands:** the protocol (state machine, capture rules, gates, merge/PR policy) lives in `SKILL.md` + `references/`; commands only expand to short prompts that call the CLI, so they work in both harnesses and cost no context until invoked.
- **Multi-model handoffs:** briefs name tiers (`scout`, `chore`, `code`, `review`, `critic`, `diagnose`, `plan`); `ledger.json` routes each tier to models each harness actually has (OpenCode Go DeepSeek for scout/chore/code; Claude Code Anthropic for review/critic/diagnose). `handoff` queues work for another harness; `dispatch` runs a step in the background via `opencode run` (or `claude -p`) and records its usage (`opencode session export` / Claude JSON result).
- **Hooks:** Claude Code `SessionStart` + `Stop` hooks and an OpenCode V2 plugin inject the brief and warn on uncheckpointed work; `.claude/settings.json`, `.opencode/plugins/work-ledger.ts` and commands are installed per repo by `attach.mjs` (idempotent, `--dry-run` first).
- **Attach to any repo:** `node ~/dotfiles/skills/work-ledger/scripts/attach.mjs --repo <path> --dry-run`. It vendors the CLI, copies the skill to `.claude/skills/work-ledger/` (both harnesses read it), installs commands/plugin/hooks and creates `work/state`. Tests: `node --test ~/dotfiles/skills/work-ledger/scripts/tests/work.test.mjs`.

## Pro-dev mode

An optional working mode where a planner/orchestrator delegates to at most two workers. Off by default and explicit per launch:

| Launch | Tool | Mode |
|---|---|---|
| `ccp` | Claude Code TUI | pro-dev: `opus`, effort medium, orchestrator prompt, vault hooks |
| `prodev gui on`, then a new session | Claude desktop app | the same pro-dev overlay, for that repository only |
| `claude` | Claude Code TUI | normal: no pro-dev code path at all |
| `opp` | OpenCode | pro-dev: second config profile, `default_agent = pro-dev`, `deepseek-v4-pro#high` |
| `op` / `opn` | OpenCode | normal |

### Desktop app

The app takes no `--settings`/`--agent` flags, so `prodev gui on` merges the `ccp` overlay into the repository's gitignored `.claude/settings.local.json`.

1. `home-manager switch`
2. In the repository: `prodev init` (once), set `check=` in `.prodev`, then `prodev gui on`
3. Start a **new** session on that folder with Opus selected and the worktree option off
4. `prodev gui off` restores the previous settings (permissions you approved meanwhile are kept)

### The vault

Each project names its own vault; there is no global default.

```ini
# <repo>/.prodev  (committed)
vault=.prodev-vault
slots=2
check=make test   # must pass on every worker branch

# <repo>/.prodev.local  (gitignored)
vault=/Volumes/ssd/vaults/<project>
```

- Relative paths resolve from the **main checkout root** (`git rev-parse --git-common-dir`), so workers in `.prodev-worktrees/*` still find it
- `prodev init` writes the pointer, adds the ignore entries, scaffolds `00-brief/ 10-knowledge/ 20-plans/ 40-tasks/ 50-log/ 90-decisions/` and git-inits the vault
- `prodev context` prints the task queue, leases and open plans first, then the brief, knowledge map, issues and last log, capped at 5000 characters
- Knowledge notes (`10-knowledge/`, `90-decisions/`) carry `summary`, `files`, `tags` and `verified: <sha>` frontmatter. `prodev kb search` returns at most 8 one-line hits, `kb check` lists notes whose files changed since `verified`, and `dispatch` adds up to 5 matching notes to a worker's prompt. Keep notes to non-obvious facts: [context files that restate the repository can raise cost without improving results](https://arxiv.org/abs/2602.11988)

### The loop

1. `prodev task new --title "…" --tier work|lite --files a.ts,b.ts` — the `files:` list keeps two workers apart; an empty list makes a read-only investigation. `--effort high` starts on the deep tier, `--risk high` requires an architect review, `--push` lets the worker push its branch
2. `prodev plan new <id> --body-file -`, then `prodev issue new --type feature --title "…" --task <id>` — no task is dispatched without an issue
3. `prodev dispatch [--tool opencode|claude] [--slots 2]` — one worktree (`.prodev-worktrees/`) and branch `prodev/<id>` per task, with the model pinned (Sonnet or Haiku). The default tool is `claude` inside Claude Code and `opencode` elsewhere; OpenCode workers run outside the Claude quota. A branch is `ok` only with a report, a commit and a passing `check=`
4. A failed `work` task is retried once on `pro-worker-deep`; a second failure reports `escalate`, which goes to `pro-architect`, then `prodev task requeue <id>`. `lite` tasks and CLI or auth errors are never retried
5. `prodev merge <id>`, then close the issue and `prodev task done <id>`. A `risk: high` task also needs `prodev task review <id> --verdict pass` on the current commit. `--push` is only for an explicit user request

**Token use.** The orchestrator stays at `medium` effort. Escalation is driven by failures and the task's risk, not by raising the session. Dispatch prints only the outcome, diff stat and a capped report; each worker log records `models used` and `usage`.

### Safety rails

- `pro-dev` has no write tools (OpenCode: `edit ** deny`; Claude: no `Write`/`Edit`, plus an `Agent(...)` allowlist of the workers and `pro-architect` so it cannot spawn anything else)
- `prodev hook guard-spawn` denies the third concurrent worker; `prodev hook guard-bash` blocks destructive commands and force-push for everyone, lets workers commit/push, and keeps commit/push away from the orchestrator
- Push is deliberately **not** a settings-level deny: Claude settings apply to the whole session (workers included) and cannot be scoped by agent type, so role policy lives in the hook, which sees `agent_type`
- `prodev merge <id>` refuses a blocked task, a missing worker report, a missing
  branch or a dirty tree, aborts on conflict, and records the merge commit; add
  `--push` only when the user explicitly asks to push
- Commands are matched only at a command position, so a log message or commit body that merely mentions `rm -rf` is not blocked
- `prodev doctor` checks the pointer, the vault, `gh auth`, and both CLIs

### GitHub auth

`prodev issue` shells out to `gh`, so the CLI must be authenticated separately — the token is never part of this repository:

```fish
gh auth login --hostname github.com --git-protocol ssh --scopes repo,read:org,gist
```

`gh` keeps the token in the macOS keychain (or `~/.config/gh/hosts.yml`, `0600`). If a background or non-GUI process cannot reach the keychain, re-run the login with `--insecure-storage` to keep it file-based; `prodev doctor` reports `ok gh auth` or prints the exact command to run.

### learnharness

Reads the local learning record — teaching and practice sessions, learner answers, confidence, thinking, practice submissions, propositions and reasoning chains — through the bundled read-only Python readers. Vendored from the app derivation with a short "Local setup (dotfiles)" section that points at `LH_DATA_DIR`; the same path is used by [`lhtui`](#lhtui) and the server. It never writes to the record.

### learnharness-plugins

The app's generated portable plugin-authoring bundle: `SKILL.md`, contracts, example plugin sources, portable SDK types and the local installer. Produced by the app's own `build-plugin-authoring` script, so relative links resolve without a checkout.

### skill-creator

Interactive wizard for creating new OpenCode skills. It gathers the name, description, and behavior, picks a file topology (`single`, `router+guide`, or `router+references`), then writes a context-efficient `SKILL.md` router with a **Files & routing** table plus any on-demand `GUIDE.md`/`references/`/`scripts/`/`templates/` companions, and validates the result. The full pattern (templates, budget rules, worked example) lives in the skill's `GUIDE.md`.

### Pebble suite

`pebble-app` is the orchestrator for a 10-skill suite that builds Pebble watchfaces and watchapps end to end: classify the request, scaffold metadata, design a pixel-accurate layout, implement in C or Alloy, add PebbleKit JS/Clay phone code, build and verify on the emery emulator, then generate release assets. The Pebble SDK core, ARM/Moddable toolchain, QEMU, Python and Node environments are all Nix-packaged; `pebble sdk install` is not used. Supporting skills are `pebble-core`, `pebble-sdk-setup`, `pebble-project-scaffold`, `pebble-ui-design`, `pebble-c-dev`, `pebble-alloy-dev`, `pebble-phone`, `pebble-build-test`, and `pebble-release`.

### Backrooms suite

`backrooms-new-level` runs one Backrooms level from start to finish, in order, with a gate and a review for the user at each stage: lore pack, Level Bible, generation feel, then baked materials and renders, with props and architecture as optional deeper steps.

| Skill | Role |
|---|---|
| `backrooms-level-bible` | Turns a Wikidot page, references and lore into the level contract `config/art/<slug>/bible.json` — feel bands, materials, lighting, objects, scenarios, camera shots |
| `backrooms-level-feel` | Tunes procedural generation until each `feel.*` metric sits inside the bible's band (stupidity vs. liminality), flags first, level config last |
| `backrooms-level-art` | Bakes PBR materials and renders a Cycles look target of the game's own generated geometry into `build/art/<slug>/` |
| `backrooms-prop-studio` | Models props by script in Blender, builds procedural PBR materials, bakes, critiques against references, and uploads to Roblox with the user's consent |
| `backrooms-weird-architect` | Acts as the architect and directs coding sub-agents that write the generator: regular architecture plus uncanny spaces (sunken courts, mezzanines, stairs to nowhere, rooms in rooms), with weirdness growing by distance |

Shared project facts (root, vault, branch rules, evidence classes) live in `backrooms-level-bible/project.md`; the Blender guardrails are in `backrooms-level-art/blender-rules.md`.

### ascii-screensaver

Turns a written description of an image or scene into an animated scene for the [nixvim](https://github.com/Ryuzaki5100/nixvim) idle screensaver. It first picks the medium: **braille** dots in the active colorscheme's tones for stylised, line-art or iconic subjects, or **truecolor pixels** (two per cell, own palette) for anything that should look real. It writes a scene spec (subject silhouette, depth layers, light, tone map, motion, loop period), then a procedural Lua scene in `~/nixvim/plugins/ide-lua/lua/retro/scenes/<name>.lua` that scales to any terminal size. `scripts/bake.lua` renders frames headless through nixvim's real retro canvas (`nvim --headless -l`), as text or as a PNG (`--png`, via `scripts/preview_png.py`), so the agent looks at its own output at 80×24, 120×36 and 200×55 against a 7-point acceptance list and iterates; `--bench` checks it holds 15 fps on a Raspberry Pi 5. The same script bakes a fixed-size JSON scene on request. `references/techniques.md` collects the drawing recipes: shading ramps, silhouettes and occlusion, perspective floors, flicker, water, particles, fog, VHS overlays and glyph art. Preview a scene in nixvim with `:Screensaver <path>`; no rebuild needed.

### content-to-diagram

Turns pasted text, a Markdown file, notes, a README, an article, a transcript, a PDF, or any other readable document into a validated, interactive [Archify](https://github.com/tt-a1i/archify) HTML diagram. It always asks which of Archify's ten diagram types to use, then reads the relevant schema and example from the installed package. The clean pipeline keeps all intermediates in a disposable `$TMPDIR` workspace, runs `validate` → `render` → `check`, and moves only the finished `<slug>.html` into the requested directory — no candidate JSON, `.archify/` folder, delivery receipt, or browser-check sidecar is left beside it.

### manga-merger

Merges a directory of per-chapter/volume image folders into one Apple Books-compatible fixed-layout EPUB in the current working directory. It discovers pages with natural numeric ordering (`Ch.0001.1` < `Ch.0001.2` < `Ch.0002`; `2.jpg` < `10.jpg`), builds chapters from folder names, letterboxes every page onto one shared canvas so Apple Books does not clip them, and validates the ZIP/mimetype/spine/image count before reporting. The bundled `scripts/build_epub.py` is Python 3 stdlib only — no Calibre, Pillow, or ImageMagick needed.

### tui-bubble-tea-creator

Builds a complete Go TUI (Bubble Tea + Bubbles + Lip Gloss) from a specification — supplied as a path to a markdown spec or inline in the prompt. The router `SKILL.md` inlines the non-negotiable Elm-architecture rules and drives a staged, stop-and-verify build (skeleton + devenv/flake/justfile → navigation → data → features → polish), while the full playbook (vim keymap, pending-key buffer, layout/resize, testing, packaging, CI) is read on demand from its `GUIDE.md`.

### ai-era-mock-interview

Runs an AI-era mock interview inside a fresh working directory: the agent plays **both interviewer and Copilot**, scaffolding a buggy Java/Maven `codebase/` from a curated or generated scenario plus a symptom-driven `TICKET.md`. Candidate prompts are sent with `>ai:` (routed to the Copilot and logged to `prompt-log.md`), nudges with `>hint:` (each costs points), and plain messages go to the interviewer. It interleaves system-design and theory follow-ups drawn from `~/system-design/`, then grades prompt quality (5 dimensions), the resulting code diff, and the design discussion into `evaluation.md`, appending one line to `~/interview-sim/history.jsonl`.

Curated scenarios live under `skills/ai-era-mock-interview/scenarios/` (N+1 query, IDOR, deadlock on transfer, fixed-window rate limiter) with hidden `solution.md`/`rubric.md`; the bug-class taxonomy and difficulty mapping are in `taxonomy.md`. Requires `jdk` + `maven` (see [packages.nix](#packagesnix)); `scripts/run-tests.sh` falls back to a `javac`/`java` harness when Maven is unavailable. A candidate-facing walkthrough ships as the skill's `GUIDE.md`.

### glow-theme-creator

Turns a described vibe (e.g. "warm retro CRT amber") into a new glamour v2 theme JSON in `glow/themes/` — deriving a palette and matching code-block syntax colors, validating with `jq`, previewing with `glow -s`, and instructing you to rebuild so `glow-set-theme` lists it.

### daily-prep-questions

Runs `skills/daily-prep-questions/scripts/generate-daily.py` to emit 8 deterministic, no-repeat interview-prep questions per day — 3 LeetCode, 2 system design, 1 behavioral, 1 SQL, and 1 LLD — drawn from curated JSON banks in `data/`. Progress is tracked in `progress.json` (pointer-based, so a bank only repeats after a full cycle); `--reset` restarts the cycle and `--show` replays a saved day. The skill also prompts the solve/tracking workflow (LC tracker CSV, SD sketches, STAR answers, SQL `EXPLAIN ANALYZE`, LLD class diagrams).

### hld-problems-generator

Generates system-design practice problems by synthesizing the `~/system-design` reference library. After asking for a problem source (existing / novel / hybrid) and difficulty (junior → senior-architect), it creates a timestamped `practice-problem-<ts>/` folder in the CWD with an AI-interviewer-ready `question.md`, an architect-level `answer.md` (estimation, component deep dives, tradeoff and failure tables, scaling evolution), and EPUB versions of both via `pandoc`.

### system-design-tester

Generates a system-design test paper from selected `~/system-design` topics and writes timestamp-matched `questions-<timestamp>.md` and `.epub` files at the repository root. It supports topic-drill and cumulative modes, configurable difficulty/count/type mix/time limit, and records studied topics and scores in a repo-root `.sd-tester/ledger.json`. Questions embed a `SOURCE-MAP` linking each item back to its source heading; answers are produced separately by `system-design-tutor`.

### system-design-tutor

Companion to `system-design-tester`. Reads a `questions-<timestamp>.md` paper (matched by the shared timestamp token), writes `answers-<timestamp>.md` and `.epub` with model answers, key points, rubrics, common mistakes, and source citations, grades a submitted attempt against the rubric, and explains the reasoning behind any question from the underlying source markdown.

### roblox-git-bridge

Attaches a Roblox Studio game to a GitHub repository and keeps four surfaces in agreement: `src/` (scripts), a tracked local `.rbxlx` (geometry), the live Studio session (disposable runtime), and `origin/main` (history). The router `SKILL.md` inlines the non-negotiables — files are the source of truth for scripts, the local place for geometry, cautious syncback by default, and a hard halt when both sides diverged. `GUIDE.md` holds the ordered playbook (preflight → attach the remote → map with Rojo → pin the toolchain in `devenv.nix` → build and open the local place → CI), and five references cover repository attachment, Rojo mapping, the Studio sync handshake and divergence table, Actions/Open Cloud publishing, and the gotchas log.

`scripts/bootstrap.sh` scaffolds a repository idempotently (`--dry-run` prints the plan, existing files are never overwritten) from `templates/` (`roblox.json`, `default.project.json`, `devenv.nix`, `ci.yml`, `AGENTS.md`), and `scripts/repo/` carries the working helpers (`studio-open`, `studio-mcp`, `status`, `sync`, `preflight`, `publish`). The gotchas reference is the part worth reading first: it records ten failures — Studio only scanning plugins at startup, devenv 2.x's inert `enterTest`, the port clash, `open -a` not loading a place, Rojo silently overwriting Studio edits, `save_place` writing to disk only for local places, local places having no `placeId`, `wally` on Apple Silicon, Studio's own console noise, and flakes ignoring untracked files — each with the evidence that identifies it.

### update-docs

Analyzes git changes (working tree diff + recent commits) to find and update stale documentation. Operates conservatively — only touching sections affected by real changes, never rewriting unrelated content.

### yt-summarizer

Generates a well-structured summary of a YouTube video from its transcript (fetched via `youtube-transcript-api`, with a fallback to page metadata when captions are unavailable).

After producing the summary, the skill asks how you'd like it delivered:

| Output | Behavior |
|---|---|
| **Print only** | Summary is output in the chat; no file is written |
| **Markdown** | Saves the summary to `~/yt-summaries/<video-title>.md` |
| **EPUB** | Converts the summary with `pandoc` (already in `home.packages`) into an `.epub` with a table of contents — the summary's section headings become chapters, organized to mirror the video's content flow |

### batch-resume-tailor

Given a list of job posting URLs (Naukri, LinkedIn, company career pages, etc.), fetches each job description — either by the agent itself (`curl` through the `r.jina.ai` rendering proxy) or via the Firecrawl MCP server — and tailors one resume per role. Produces date-stamped `.tex` files in `~/my_resumes/<company>/` (e.g. `cisco_software_engineer_11-08-2026.tex`) and stores each fetched job description in `~/my_resumes/job_descriptions/`. Before regenerating a resume for a company+role that already has one, it summarizes the similarity and asks whether to keep or replace the existing file.

### single-resume-tailor

Given a single job description, curates a polished, ATS-optimized LaTeX resume from `~/my_resumes/knowledge_base.md` that fills exactly one page: keyword-mirrored bullets, a Professional Summary, a dedicated Skills block, document-wide unique action verbs, and an ATS-safe single-column layout. Saves it to `~/my_resumes/<company>/<company>_<role>.tex`.

### job-search-resume-tailor

The audited counterpart to `single-resume-tailor`. Given one job description, it classifies and prioritises the requirements, builds a candidate-to-JD **evidence matrix** with a fit verdict, and rewrites only what the evidence in `~/job-search/my_resumes/knowledge_base.md` can defend — internship vs full-time tenure, project vs production claims, and accurate technology coverage are preserved throughout. It then generates a single-column, ATS-safe LaTeX resume, compiles it, and validates page count, page size, and text extraction before writing `<company>/<company>_<role>.tex` plus the mirrored `pdfs/<company>/<company>_<role>.pdf`.

Companion references hold the per-domain keyword strategy, the evidence-and-validation rules, and the hard boundary against claiming production RAG, vector databases, or model training. `job-grabber` dispatches this skill for any verified role scoring 80+.

### job-grabber

A weekly job-search run that treats *verification* as the unit of value rather than pages scraped. The router `SKILL.md` carries the non-negotiable rules (never fabricate, discovery is not verification, never research the same posting twice, respect access controls, never claim a channel you did not use, report discovery and direct-access coverage separately); `GUIDE.md` holds the candidate profile, targeting tiers, experience gates, scoring rubric, and publication checklist.

Discovery runs cheapest-first: public ATS board APIs (Greenhouse, Lever, Ashby, SmartRecruiters) and official career portals, then search-engine indexing, then alert emails from `job-intel/inbox/`, then direct portal browsing, then secondary sources. Every shortlisted role is re-opened at the employer's own requisition before it enters the report. `references/portals.md` records the tested access method per portal — notably that LinkedIn's guest surface works over a plain HTTP fetch and Naukri's pages render through Firecrawl, both without logging in — and that a tool refusing a domain is not a portal being inaccessible.

State lives in `~/job-search/my_resumes/job-intel/` and is the memory: `ledger.json` (every posting ever seen, deduplicated on requisition ID then normalised URL, with a 14-day re-verification TTL), `sources.json` (per-run source coverage and rolling channel performance), `skills-gap.json` (recurring unmet requirements), plus `runs/<date>-weekly-report.md`, `fits/<company>_<role>/{jd.md,fit.md}`, and the alert inbox. `scripts/ledger.py` does the lookup/upsert/close/coverage/skills-gap bookkeeping; `scripts/compile_resume.sh` compiles a tailored `.tex` and enforces the mirrored `pdfs/` output, one-page A4 check, and intermediate cleanup.

## Custom Packages

### nixvim-editor

A lightweight `writeShellScriptBin` wrapper that delegates to the user's [Nixvim](https://github.com/Ryuzaki5100/nixvim) flake. Every invocation fetches the latest build (`--refresh`), ensuring the editor is always up to date without manual intervention.

```
nix run github:Ryuzaki5100/nixvim --refresh -- "$@"
```

Used as the system `EDITOR` and referenced by Basalt keybindings for opening notes.

### prodev

`pkgs/prodev.nix` wraps [`scripts/prodev.sh`](scripts/prodev.sh) with the tools it shells out to (`git`, `gh`, `jq`, GNU sed/awk, coreutils) and a store copy of `ai/templates/`. One CLI for the human, the orchestrator and the workers:

| Command | Purpose |
|---|---|
| `init` / `vault link` | write `.prodev`, scaffold and git-init the vault |
| `status [--line]` | vault, task counts, live leases (also the Claude statusline) |
| `context` | rehydration pack after a fresh session or a compaction |
| `gui on\|off\|status` | pro-dev for desktop-app sessions in this repository |
| `task new\|claim\|done\|review\|requeue` | queue with leases; one note per task; `--push` marks it pushable |
| `plan new` | write `20-plans/<id>.md` for the read-only orchestrator |
| `kb search\|show\|add\|check` | searchable knowledge notes with staleness flags |
| `dispatch` | claim up to 2 disjoint tasks, worktree per task, verify, retry once, tee logs |
| `merge` | merge `prodev/<id>` after a verified report; refuses dirty/blocked/no-report, aborts on conflict, `--push` on request |
| `issue new\|close\|check` | the issue-first workflow, from `ai/templates/issue.md` |
| `log` | append an orchestrator/worker log note |
| `claude` | preflight + `exec claude` with the pro overlay (used by `ccp`) |
| `hook session-start\|post-compact\|guard-spawn\|guard-bash` | Claude Code hooks |
| `doctor` | pointer, vault, `gh auth`, tooling |

### dripfetch

Installs [dripfetch](https://github.com/a-shygun/dripfetch) from the upstream `packaging/nix` flake input. The package is overridden with [`pkgs/dripfetch-kbinterrupt.patch`](pkgs/dripfetch-kbinterrupt.patch) so `Ctrl+C` exits cleanly instead of dumping a `KeyboardInterrupt` traceback from its `run()` loop. It is part of the common package set and is also exposed under `packages.<system>`.

### archify

Packages [Archify](https://github.com/tt-a1i/archify) — a zero-runtime-dependency Node CLI that renders validated, interactive HTML diagrams — from a pinned upstream GitHub source.

| Attribute | Value |
|---|---|
| Source | `github:tt-a1i/archify` at `v3.2.0` (commit `208acba8d412335185b2056fedf54b3405df43fb`) |
| Build | `fetchFromGitHub` + `makeWrapper` (no npm install; the CLI has no runtime npm dependencies) |
| Runtime | Node.js from nixpkgs |
| Bundled data | `SKILL.md`, schemas, examples, renderers, and locales under `$out/share/archify` |

The wrapper exports `ARCHIFY_ROOT` so the [`content-to-diagram`](#content-to-diagram) skill can read Archify's own authoring contract, and sets `ARCHIFY_UPDATE_CHECK_DISABLED=1` because versions are managed by Nix. The skill's clean pipeline uses `validate`, `render`, and `check` and leaves only the final HTML.

### bitchat-cli

Builds [bitchat-cli](https://github.com/dearabhin/bitchat-cli) — serverless peer-to-peer chat over a Bluetooth LE mesh, wire-compatible with the bitchat app — from the PyPI source tarball using `buildPythonApplication`. Provides both the `bitchat-cli` and `bitchat` commands.

| Attribute | Value |
|---|---|
| Source | `files.pythonhosted.org` (sdist) |
| Build | `buildPythonApplication` (`pyproject`/setuptools) |
| Runtime deps | `bleak`, `cryptography`, `prompt-toolkit` |
| License | GPL-3.0-or-later |

### gmail-mcp-auth

A `writeShellScriptBin` wrapper that bundles `gmail-mcp-auth.py` with a Python environment containing `google-auth-oauthlib`. Provides a system-level `gmail-mcp-auth` command for headless OAuth2 authorization with Gmail.

| Attribute | Value |
|---|---|
| Source | `scripts/gmail-mcp-auth.py` |
| Runtime | Python 3 with `google-auth-oauthlib` |

### obsitui

Builds [obsitui](https://github.com/atr0t0s/obsitui) — a terminal UI for browsing and editing Obsidian vaults — from source using `buildNpmPackage`. This avoids depending on a pre-built npm release and keeps the toolchain fully within Nix.

| Attribute | Value |
|---|---|
| Source | `github:atr0t0s/obsitui` (main) |
| Build | `buildNpmPackage` |
| License | MIT |

### retrocrt

Bundles [`scripts/retrocrt.py`](scripts/retrocrt.py) with a Python environment containing Pillow, plus a pinned `ffmpeg` and the `DejaVu Sans Mono` timestamp font. The script itself is std-lib Python; ffmpeg performs the actual video processing.

| Attribute | Value |
|---|---|
| Source | `scripts/retrocrt.py` |
| Runtime | Python 3 with `pillow`, pinned `ffmpeg`, `dejavu_fonts` |
| Cache | `${XDG_CACHE_HOME:-~/.cache}/retrocrt/` |
| Output | H.264 (`yuv420p`, `+faststart`), audio copied or aged with `--audio-age` |

### learnharness

The app derivation described in [`learnharness.nix`](#learnharnessnix):

```bash
nix build github:Ryuzaki5100/dotfiles#learnharness
./result/bin/learnharness          # server on 127.0.0.1:4747
```

```bash
nix run github:Ryuzaki5100/dotfiles#lhtui -- --data-dir ~/learning/learnharness-data
```

### lhtui

The Go/Bubble Tea terminal companion from the `learnharness-tui` flake input: sessions, transcripts, graph search and opencode study sessions. Keybindings and design notes live in that repository's README.

## Quick Start

### Prerequisites

- Nix with flakes enabled (`nix-command` and `flakes` experimental features)
- Home Manager installed

> **On a truly fresh system without Nix**, run `bash ~/dotfiles/scripts/install-nix.sh` first.
> It installs the official multi-user (`--daemon`) Nix package manager on both Linux
> and macOS, then log out and back in before proceeding.

### Installation

**On an existing Home Manager setup:**

```bash
# Clone the repository
git clone https://github.com/Ryuzaki5100/dotfiles ~/dotfiles

# Build and activate the Home Manager configuration
home-manager switch --impure --flake ~/dotfiles#$(whoami)
```

**On a fresh system (bootstraps flakes + Home Manager + Fish login shell):**

```bash
git clone https://github.com/Ryuzaki5100/dotfiles ~/dotfiles
bash ~/dotfiles/scripts/init-home-manager.sh
```

> **Why `--impure`?** The flake reads the host platform and username
> (`builtins.currentSystem` / `builtins.getEnv`) so the same command targets Linux
> or macOS correctly. Under pure evaluation it falls back to `aarch64-linux`.

**Pure-mode alternative.** Each supported platform is also exposed as an explicit attribute, which needs no impure evaluation:

```bash
home-manager switch --flake ~/dotfiles#$(whoami)-aarch64-darwin
home-manager switch --flake ~/dotfiles#$(whoami)-aarch64-linux
```

> **If you see `platform mismatch`:** a bare `home-manager switch --flake .` evaluates
> purely, so `builtins.currentSystem` is unavailable and the `<user>` alias falls back to
> `aarch64-linux`. On a Darwin host that surfaces as `error: Cannot build … Reason:
> platform mismatch / Required system: 'aarch64-linux' / Current system:
> 'aarch64-darwin'`. The flake now warns with this explanation whenever the fallback is
> taken — switch to `--impure` or to an explicit `#<user>-<system>` attribute rather than
> retrying the bare command.

### Updating dependencies

```bash
cd ~/dotfiles && nix flake update && home-manager switch --impure --flake .#$(whoami)
```

Both commands are aliased as `rebuild-home-manager` and `update-home-manager` for convenience.

### macOS Support

The configuration is layered so Home Manager builds only the modules the host can run — see [Platform layers](#platform-layers). On Apple Silicon:

1. **Install Nix** (official multi-user installer):
   ```bash
   bash ~/dotfiles/scripts/install-nix.sh
   ```
2. **Apply the configuration and set Fish as the login shell:**
   ```bash
   bash ~/dotfiles/scripts/init-home-manager.sh
   ```
   Or manually:
   ```bash
   home-manager switch --impure --flake ~/dotfiles#$(whoami)
   echo "$(command -v fish)" | sudo tee -a /etc/shells
   chsh -s "$(command -v fish)"
   ```

**What works on macOS:** all `common/` modules — `neovim`, `opencode` (+ skills and MCP servers), `glow`, `obsidian`/`basalt`, `epub` tooling, `mangal`, the resume/interview skills, plus `docker` (Docker Desktop), `tailscale` (CLI + `tailscaled` as a launchd system daemon), `fastfetch`, media/dev tools, and Filebrowser via a **launchd** agent.

**Platform differences:**

| Feature | Linux | macOS |
|---|---|---|
| Filebrowser service | `systemd` user unit | `launchd` agent |
| Immich | Docker + `/etc/localtime`; Pi 5 gets `/dev/video19` + HW transcode | Docker Desktop; no device passthrough/HW accel |
| Tailscale | `tailscaled` + systemd unit (via `scripts/setup-tailscale.sh`) | Nix `tailscaled` as a launchd system daemon, runs before login (via `scripts/setup-tailscale.sh`); no GUI app |
| `nitch`, `code-server`, `foliate`, `bluetuith`, `wifitui`, `exfatprogs` | installed | not built (use `fastfetch`, native Bluetooth/Wi-Fi/exFAT) |
| HDD `/mnt/hdd`, Samba shares, drive backups, RPi USB-gadget, WayVNC | available (`make rpi-usb-gadget`, `make immich-*`, scripts) | **Linux-only** — scripts/targets exit with a clear message |

### Raspberry Pi USB-C ethernet gadget

`scripts/setup-rpi-usb-gadget.sh` turns the Pi into a CDC-ECM USB ethernet adapter so an iPad or laptop can be tethered over the USB-C port. On a fresh Raspberry Pi OS Trixie image it is a single command:

```bash
make rpi-usb-gadget        # or: sudo bash ~/dotfiles/scripts/setup-rpi-usb-gadget.sh
```

It uses Trixie's built-in [`rpi-usb-gadget`](https://github.com/raspberrypi/rpi-usb-gadget) package (installing it if absent) and removes any leftover manual `g_ether`/`modules-load=dwc2,g_ether`/`ethernet-usb0` configuration so only one stack owns `usb0`. The package is verified **before** any existing config is deleted, and a failed `apt` aborts instead of silently falling back to the legacy stack.

#### For next time

```bash
make rpi-usb-gadget-dry-run     # see every change first
make rpi-usb-gadget             # apply (refuses on Pi 5 without PSU_MAX_CURRENT)
make rpi-usb-gadget-verify      # after reboot; SKIP, not FAIL, when idle
make rpi-usb-gadget-diagnose    # paste this block if anything misbehaves
make rpi-usb-gadget-restore     # undo + restore config.txt/cmdline.txt from .bak
```


#### Pi 5 + iPad: the power-delivery requirement

On a Pi 5 the USB-C port is the only device-capable port **and** the only power input. When an iPad powers the board, the bootloader's USB-PD request makes iPadOS shut down the USB 2.0 data lines — `usb0` stays `NO-CARRIER`, the iPad shows no Ethernet adapter, and VBUS can drop mid-write and corrupt the SD card. The fix is to skip PD negotiation entirely:

```bash
sudo rpi-eeprom-config > /tmp/bootconf.txt
grep -q '^PSU_MAX_CURRENT=' /tmp/bootconf.txt \
  && sudo sed -i 's/^PSU_MAX_CURRENT=.*/PSU_MAX_CURRENT=3000/' /tmp/bootconf.txt \
  || echo 'PSU_MAX_CURRENT=3000' | sudo tee -a /tmp/bootconf.txt
sudo rpi-eeprom-config --apply /tmp/bootconf.txt && sudo reboot
```

The script refuses to enable gadget mode on a Pi 5 without it; pass `--psu-max-current 3000` to have it written for you (a reboot is still required). See Raspberry Pi's [USB PD on Pi 5](https://pip-assets.raspberrypi.com/categories/685-app-notes-guides-whitepapers/documents/RP-009856-WP-1-USB%20Power%20delivery%20on%20Raspberry%20Pi%205.pdf) app note and [raspberrypi/linux#6569](https://github.com/raspberrypi/linux/issues/6569). Still expect the iPad to cap the Pi at 5 V/~1.5 A: keep it headless, and note that recent M-series iPads/Macs can refuse to enumerate the gadget even with the EEPROM fix (a PD-powered hub in between is the documented workaround).

#### Self-heal, and why it is conservative

A dwc2 peripheral OUT endpoint can wedge ([`rpi-usb-gadget#27`](https://github.com/raspberrypi/rpi-usb-gadget/issues/27)): host→device packets stop arriving while device→host keeps working, and the host falls back to `169.254.x.x`. `usb-gadget-selfheal.service` only reloads `g_ether` when the link is unhealthy on **every** axis — no IPv4 address on `usb0`, no neighbour entry, no `rx_packets` movement for 6 consecutive polls — and never while an SSH session is riding on `usb0`. It reloads at most once per host attach. (The previous version keyed off the DHCP lease file, which only exists in shared mode, so it `rmmod`'d the gadget every 45 s in client/ICS mode.) Stable MAC pinning is opt-in via `--pin-macs`.

#### Lifecycle

The iPad receives an address in `10.12.194.0/28` with the Pi at `10.12.194.1`. `config.txt`/`cmdline.txt` are backed up to `*.rpi-usb-gadget.bak` before anything is changed — if the board does not come back, mount the boot partition elsewhere and copy them back.

| Target | What it does |
|---|---|
| `make rpi-usb-gadget` | Configure the package-based stack (installs it if needed) |
| `make rpi-usb-gadget-dry-run` | Print every file/profile/unit that would change |
| `make rpi-usb-gadget-status` | Board, EEPROM, UDC, `usb0`, neighbour, services |
| `make rpi-usb-gadget-verify` | Post-reboot health check with pass/fail/skip lines |
| `make rpi-usb-gadget-diagnose` | Full dump: boot config, modules, `usb0`, dmesg, failed units |
| `make rpi-usb-gadget-legacy` | Old known-good stack: bare `dtoverlay=dwc2`, `ethernet-usb0` at `10.42.0.1/24` |
| `make rpi-usb-gadget-restore` | Undo everything and restore the boot files from backup |

`journalctl -u usb-gadget-selfheal -f` shows watchdog decisions and `sudo tcpdump -i usb0 -n -e port 67 or port 68` verifies the DHCP exchange.

#### Working state (reference)

A healthy Pi 5 + iPad link looks like this — if a future run does not, start at the table below:

```
$ make rpi-usb-gadget-status
  bootloader:   2026/09/25 15:59:09
  PSU_MAX_CURRENT: applied=3000 pending=
  max_current:  3000 (mA reported by firmware)
  throttled:    throttled=0x0 -> none
  UDC:          configured
usb0             UP             10.12.194.1/28
  NM profile:   USB Gadget (shared)
  ics watcher:  enabled=yes active=yes
  self-heal:    enabled=yes active=yes

$ ip neigh show dev usb0
10.12.194.14 lladdr ... REACHABLE
```

There is **no DHCP lease file** in this setup even though DHCP works (this NetworkManager version keeps leases elsewhere). Do not chase the missing file — `ip neigh` and the `usb0` IPv4 address are the real health signals, and `usb-gadget-selfheal` uses those, not the lease file.

#### Troubleshooting

| Symptom | Check | Cause / fix |
|---|---|---|
| Whole Pi gone after plugging the iPad (no Wi-Fi, no SSH) | `vcgencmd bootloader_config \| grep PSU_MAX_CURRENT` after recovery | Missing EEPROM PD fix — the bootloader requested PD, iPadOS cut the data lines/VBUS. Set `PSU_MAX_CURRENT=3000` (`--psu-max-current 3000`). Recover boot files from `*.rpi-usb-gadget.bak` |
| `/sys/class/udc` empty | `ls /sys/class/udc` | Overlay not active — reboot; check `dtoverlay=dwc2,dr_mode=peripheral` is under an `[all]` section |
| `UDC: not attached`, iPad shows no Ethernet | `cat /sys/class/udc/*/state`, try another cable | No host on the port: charging-only cable, or the host port is not a USB data port |
| `UDC: configured` but `usb0` stays down | `nmcli device show usb0`, `usb-gadget-status` | NetworkManager profile/driver issue — `rpi-usb-gadget on -f`, or `--restore` then re-run |
| `usb0` up, iPad has no Ethernet adapter | `vcgencmd get_throttled`, `dmesg \| grep dwc2` | Apple host refused enumeration (M-series PD quirk) or under-voltage — insert a PD-powered hub |
| `throttled` shows `0x10000`/`0x1` | `vcgencmd get_throttled` | iPad cannot supply enough current — power via PoE+/GPIO and keep USB-C for data (data-only cable), or use a powered hub |
| Gadget re-enumerates on every boot | compare `ip link show usb0` MAC each boot | Random gadget MACs; run setup with `--pin-macs` |
| iPad link dies under load | `journalctl -u usb-gadget-selfheal -f` | Watchdog reloads `g_ether` at most once per attach; repeat wedges point at power first |

`make rpi-usb-gadget-diagnose` prints everything above in one block — paste that when asking for help.

### Roblox Studio Setup

The macOS layer wires [Roblox Studio](https://create.roblox.com/docs/studio/mcp) into OpenCode so an agent can explore the DataModel, edit scripts, execute Luau, and run playtests. Studio is installed from Roblox, not from this flake.

1. **Install Roblox Studio** and sign in.
2. **Enable the MCP server** — Assistant → `…` → Manage MCP Servers → *Enable Studio as MCP server*. Check the green indicator once a client connects.
3. **Install the Rojo plugin** inside the game repository: `rojo plugin install`. Studio only scans plugins at startup, so quit with `Cmd+Q` and reopen.
4. **Verify** — `opencode mcp list` shows `✓ roblox`, and the agent can call `list_roblox_studios`.

A project carries its own pins and bridge scripts; the local `roblox-git-bridge` skill scaffolds them (`roblox.json`, `default.project.json`, `devenv.nix`, `scripts/*.sh`). Operational rules that are easy to get wrong:

| Rule | Why |
|---|---|
| Edit **scripts in files**, never in Studio | Rojo overwrites Studio-side script edits silently — it has no conflict detection |
| Keep the **local `.rbxlx`** canonical, the cloud place a publish target | MCP `save_place` writes to disk only for local places; a cloud place saves a cloud version git never sees |
| Launch Studio with `studio-open` (the binary), not `open -a` | `open -a RobloxStudio <file>` spawns a protocol-handler process that never loads the place ("Place is not open") |
| One Rojo server | `rojo serve` and `devenv up` both want port 34872; the second one dies |
| Match sessions by `placeId` or `file`, never by window title | A local place has no `placeId`, and two windows can share a name |

Deeper material lives with the work itself: the game repository's `docs/RUNBOOK.md` (cold start, daily loop, sync gesture, troubleshooting) and the skill's `references/gotchas.md`, which records each failure together with the evidence that identifies it.

### Gmail MCP Setup

Two paths: **automated** (recommended) or **manual** (understanding).

#### Automated (script)

```bash
# After home-manager switch --impure --flake ~/dotfiles
bash ~/dotfiles/scripts/setup-gmail-mcp.sh
```

The script will:
1. Verify `uv` and `gmail-mcp-auth` are installed
2. Create `~/.config/gmail-mcp/`
3. If `credentials.json` is missing, prompt you to set it up
4. If `token.json` is missing **or expired**, run the OAuth flow (prints URL → you authorize → paste redirect URL)
5. Verify the MCP server is connected

> **Note:** The MCP server is enabled by default. If you've disabled it, set
> `programs.opencode.settings.mcp.servers.gmail.disabled = false`
> in your flake configuration and run `home-manager switch`.

#### Manual (step-by-step)

<details>
<summary>Click to expand</summary>

##### 1. Google Cloud Console (one-time)

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project (top dropdown → New Project)
3. **Enable Gmail API:**
   - APIs & Services → Library → search "Gmail API" → Enable
4. **Configure OAuth consent screen:**
   - APIs & Services → OAuth consent screen
   - User Type: **External** (required for personal @gmail.com accounts)
   - App name: `gmail-mcp` (or anything)
   - Support email: your email
   - Developer contact: your email
   - Scopes: add `.../auth/gmail.modify` (or skip — the auth flow requests it)
   - Test users: add your Gmail address
   - Save (no need to publish)
5. **Create OAuth credentials:**
   - APIs & Services → Credentials → Create Credentials → OAuth client ID
   - Application type: **Desktop app**
   - Name: `gmail-mcp`
   - Click Create → Download JSON
6. Place the downloaded file at:
   ```bash
   mv ~/Downloads/credentials.json ~/.config/gmail-mcp/credentials.json
   ```

##### 2. Run the HM module

```bash
home-manager switch --impure --flake ~/dotfiles#$(whoami)
```

This installs `uv` and `gmail-mcp-auth`, and writes the MCP config to `~/.config/opencode/opencode.json`.

##### 3. OAuth authorization

On a machine **with a browser**, this is one command:

```bash
uv run --no-project --with "mcp-google-gmail" --with "mcp>=1.8.0,<2" mcp-google-gmail auth
```

On a **headless SSH** machine, use the helper script:

```bash
# Step A: Generate auth URL
gmail-mcp-auth
```

This prints a URL. Open it in your local browser, sign in, click Continue, and grant Gmail permissions.
The browser will redirect to a broken `http://localhost/?code=...` page.

```bash
# Step B: Paste the redirect URL to exchange for a token
gmail-mcp-auth 'http://localhost/?code=4/0A...'
```

`token.json` is saved to `~/.config/gmail-mcp/token.json`.

##### 4. Verify

```bash
opencode mcp list
```

Should show `● ✓ gmail connected`.

##### 5. Use it

Ask OpenCode:
- *"Show my unread emails from today"*
- *"Search for emails about invoices from last week"*
- *"Send an email to me saying the PR is ready"*
- *"Find the email from john@example.com about the project update"*

</details>

### Firecrawl Setup

[`scripts/setup-firecrawl.sh`](scripts/setup-firecrawl.sh) saves your Firecrawl API key for the MCP server configured by [`firecrawl.nix`](#firecrawlnix):

```bash
# After home-manager switch --impure --flake ~/dotfiles
bash ~/dotfiles/scripts/setup-firecrawl.sh
```

The script will:
1. Create `~/.config/firecrawl/`
2. If `~/.config/firecrawl/api-key` already exists, prompt whether to overwrite it
3. Prompt for a key (`fc-...`, whitespace-trimmed) and save it to `~/.config/firecrawl/api-key` with `chmod 600`
4. Check the OpenCode config contains the Firecrawl MCP entry

Get your key from <https://www.firecrawl.dev/app/api-keys>. Restart OpenCode after setup so the MCP server picks up the key.

### Headless Mac Server (macOS)

Turns a Mac (mini) into a home server that is reachable over SSH from an iPad (or anything on the tailnet). Idempotent, so re-run it on a new machine or after changes:

```bash
make -C ~/dotfiles mac-server          # apply
make -C ~/dotfiles mac-server-status   # check only
```

It sets `pmset autorestart 0 sleep 0 disksleep 0 womp 1` (the Mac stays off after a power cut until you press the button; `--auto-power-on` sets `autorestart 1` instead), fixes the Mac's LAN address, turns on Remote Login (SSH), turns Screen Sharing off (and clears any legacy VNC password), installs Tailscale as a launchd system daemon (via `setup-tailscale.sh`, below), then prints the steps that can't be scripted. Addresses and subnets are detected at run time.

Fixed LAN address: the network service on the default route (e.g. Wi-Fi) is switched to "Using DHCP with manual address" with the address the router gave it, so the FileVault unlock target never moves and no router admin access is needed. Router and DNS stay automatic. Options:

```bash
bash ~/dotfiles/scripts/setup-mac-server.sh --ip=192.168.88.200   # pin a different address (refused if it answers ping)
bash ~/dotfiles/scripts/setup-mac-server.sh --no-pin-ip           # skip this step
bash ~/dotfiles/scripts/setup-mac-server.sh --unpin-ip            # back to plain DHCP
```

A router reservation for the same address is still a good extra if you can log in to the router, since it stops DHCP handing that address to another device.

Manual steps:

1. Limit Remote Login to your user (System Settings → General → Sharing → ⓘ → Only these users).
2. Remove any leftover Tailscale app VPN entry (System Settings → VPN); `mac-server-status` flags it.
3. Disable key expiry for the Mac in the Tailscale admin console.
4. On the Pi: `make -C ~/dotfiles pi-subnet-router`, then approve the route (see below).
5. iPad: Tailscale and an SSH app (Termius, Blink).
6. Test: restart the Mac (or power it on after an outage), SSH-unlock FileVault from the iPad on mobile data (`ssh <user>@<mac-LAN-IP>`), then SSH to the Mac's Tailscale name.

Why no Screen Sharing: macOS's built-in VNC server speaks Apple's RFB 3.889 variant. Third-party viewers (e.g. RealVNC Viewer) either fail the protocol check or, with the legacy VNC password, get a blank virtual login session instead of the desktop. So this setup is SSH-only; use Apple Screen Sharing from another Mac or a client with Apple auth if a GUI is ever needed.

### Tailscale Setup

One-time setup to authenticate and enable Tailscale for auto-start on boot:

```bash
# After home-manager switch --impure --flake ~/dotfiles
bash ~/dotfiles/scripts/setup-tailscale.sh
```

The script will:
1. Start the `tailscaled` daemon (if not already running)
2. Run `tailscale up` — prints an auth URL to open in your browser
3. Verify the connection via `tailscale status`
4. Create and enable a systemd `tailscaled.service` unit for auto-start on boot
5. Write a `sudoers.d` file ensuring Nix binaries are on `secure_path` for sudo commands

> **macOS:** the script copies the Nix `tailscaled` to `/usr/local/bin/tailscaled` (outside `/nix`, which may not be mounted yet at boot), writes `/Library/LaunchDaemons/com.tailscale.tailscaled.plist` (state in `/Library/Tailscale`) and loads it with `launchctl bootstrap`, so Tailscale comes up at boot before anyone logs in (for headless/server use). It then runs `tailscale up` if not already connected. No systemd unit or `sudoers` file is created.
>
> - The Tailscale GUI apps (standalone or App Store) only run after login and conflict with this daemon. The script refuses to continue while `/Applications/Tailscale.app` exists: log out and quit the app, delete it (`brew uninstall --cask tailscale-app` if brew installed it, otherwise move it to the Trash), remove any leftover Tailscale entry in System Settings → VPN, empty the Trash and reboot first.
> - The installed copy does not follow Nix updates. After a Tailscale bump and `home-manager switch`, re-run the script; it reinstalls the daemon when the versions differ.
> - Disable key expiry for the machine in the admin console. To remove the daemon: `sudo launchctl bootout system/com.tailscale.tailscaled && sudo rm /Library/LaunchDaemons/com.tailscale.tailscaled.plist /usr/local/bin/tailscaled`.
> - With FileVault on, nothing (Tailscale included) runs until the disk is unlocked after a power-on. To unlock remotely, use a subnet router (below).

#### Subnet router (Pi): unlock a FileVault Mac from anywhere

After any boot the Mac stops at the FileVault unlock screen, where it has only its LAN IP and no Tailscale. An always-on Linux box on the same LAN (the Pi) can advertise the home subnet so tailnet devices reach that LAN IP:

```bash
# on the Pi; enables IP forwarding and advertises its LAN, detected at run time
make -C ~/dotfiles pi-subnet-router
# same as: bash ~/dotfiles/scripts/setup-tailscale.sh --subnet-router
# explicit routes instead: TS_ADVERTISE_ROUTES=<cidr>[,<cidr>] bash ~/dotfiles/scripts/setup-tailscale.sh
```

Then approve the route in the admin console (Pi → Edit route settings) and disable key expiry on the Pi. Give the Mac a DHCP reservation so its LAN IP is fixed.

Unlock flow when away: iPad with Tailscale on → `ssh <user>@<mac-LAN-IP>` → enter the password at the FileVault prompt → once macOS is up, SSH to the Mac's Tailscale name. Requires Remote Login on the Mac.

### LearnHarness Setup

```bash
# 1. Clone the private data repository (once per machine)
lh-sync init

# 2. Teach in the app (keys stay machine-local)
#    macOS: install the official signed release from learnharness.ai
#    Linux: the packaged server runs as the learnharness user service

# 3. Browse the same record, or study from the terminal
lhtui
```

On Linux the server is a user service:

```bash
systemctl --user status learnharness
systemctl --user list-timers learnharness-sync.timer
journalctl --user -u learnharness -f
```

To reach it from another machine over the tailnet, put the tailnet hostname in `LH_ALLOWED_HOSTS` for the service and proxy it deliberately:

```bash
tailscale serve --bg 4747
```

Sync rules live in [`lh-sync`](#learnharnessnix): a pull is refused only when the remote has new commits **and** the working tree has unresolved local changes; otherwise local work is committed and pushed. Resolve conflicts by hand — `lh-sync` never merges for you.

### Immich Setup

Immich runs as a Docker Compose stack configured by the [`immich.nix`](#immichnix) module. The compose file, `.env`, and directory scaffolding are created automatically on `home-manager switch`.

**Prerequisites:** Docker daemon and CLI (installed via Home Manager — see [packages.nix](#packagesnix)). On Linux an HDD mounted at `/mnt/hdd` stores photos; on macOS use Docker Desktop with the default `~/immich/library` location.

**First-time setup (Linux):**

```bash
# Link ~/immich/library -> /mnt/hdd/immich/library, start the daemon, pull, and start
make -C ~/dotfiles immich-setup
```

On a Debian system where the Docker daemon is not yet running, use the bootstrap script instead (it also works on macOS, starting Docker Desktop):

```bash
bash ~/dotfiles/scripts/setup-immich.sh
```

> **macOS:** the HDD/Samba/backup make targets are Linux-only and exit with a message. Start the stack with `bash scripts/setup-immich.sh` (or `make -C ~/dotfiles immich-start`); the compose file omits device passthrough and hardware acceleration.

Then open `http://<ip>:2283` to complete first-run setup.

**Managing the stack** (all commands via `make -C ~/dotfiles`):

| Command | Description |
|---|---|
| `immich-hdd-status` | Show whether `/mnt/hdd` is mounted and list USB disk info |
| `immich-hdd-mount` | Mount `/mnt/hdd` read-write (by UUID); moves auto-mounted drives, recovers stale and read-only mounts, and fails loudly if the mount is not rw |
| `immich-hdd-unmount` | Safely unmount `/mnt/hdd` |
| `immich-start` | Start containers (auto-mounts `/mnt/hdd`) |
| `immich-stop` | Stop containers (daemon stays running) |
| `immich-shutdown` | Stop containers and the Docker daemon |
| `immich-restart` | Restart containers |
| `immich-status` | Show container status |
| `immich-update` | Pull latest images and restart |
| `immich-backup` / `immich-restore` | Dump/restore the database to/from `~/immich/backups/` |
| `immich-sync DEST=DIR` | Sync all albums to an external drive, organized by album name |
| `immich-ip` | Print the Immich access URL |
| `immich-hdd-undo` / `immich-ssd-undo` | Restore all files deleted from the HDD/SSD Samba share recycle bins |
| `immich-hdd-backup` / `immich-ssd-backup` | Rotating snapshot backup of `/mnt/hdd` → `/mnt/ssd/backups/hdd` (and vice-versa) |

Run `make -C ~/dotfiles help` for the full list of targets.

> **Troubleshooting random unmounts:** The HDD is a USB drive (`My Passport`, UUID `7B6D-F242`, exFAT) mounted via `/etc/fstab` with `nofail`. When it drops off the USB bus (check with `sudo dmesg | grep -i usb`), the kernel may leave a **stale mount** at `/mnt/hdd` pointing to a dead device node — `ls /mnt/hdd/` then reports `Input/output error` even though `mountpoint` says mounted. `make immich-hdd-mount` detects this (the mount source no longer matches the live USB device) and remounts. Repeated `USB disconnect` lines in `dmesg` usually indicate a flaky cable, an under-powered USB port, or the enclosure's power management — try a different port/cable and a powered hub.

> **Troubleshooting "already mounted or mount point busy":** If `make immich-hdd-mount` fails with `mount: /dev/sda1 already mounted or mount point busy` plus `sda1: Can't mount, would change RO state`, the drive was auto-mounted elsewhere by the desktop session (udisks2/gvfs, usually under `/media/<user>/My Passport`) — often read-only after I/O errors. Run the one-time bootstrap to stop that auto-mount: `bash ~/dotfiles/scripts/init-setup-hdd.sh`, then re-plug the drive and run `make immich-hdd-mount` again. The target now also detects the other mountpoint and moves the drive to `/mnt/hdd`, and remounts a read-only `/mnt/hdd` rw *in place* without churning the mountpoint.

> **Auto-mounting on re-insert:** The udev rule installed by [`scripts/init-setup-hdd.sh`](scripts/init-setup-hdd.sh) also runs `systemctl --no-block restart mnt-hdd.mount` whenever the drive appears, so it re-mounts at `/mnt/hdd` (rw, owned by `ryuzaki`) on its own after an unplug/replug or USB drop — no manual step needed, and it's reachable over sftp. If a stale mount ever survives an abrupt unplug, the `restart` clears it. `make immich-hdd-mount` still works as a manual fallback.

### Filebrowser Setup

[`scripts/init-filebrowser.sh`](scripts/init-filebrowser.sh) is the one-shot, reproducible way to bring up Filebrowser. It is idempotent and safe to re-run, and works on both platforms:

```bash
bash ~/dotfiles/scripts/init-filebrowser.sh
```

It will:
1. Apply the Home Manager flake (installing `filebrowser` + the **systemd** unit on Linux or the **launchd** agent on macOS)
2. **Prompt interactively for the admin password** (hidden input, confirmed, min 8 chars) — unless `FILEBROWSER_PASSWORD` is already set in the environment
3. Ensure the Bolt DB exists, set the minimum password length to 8 and the TUS chunk size (default 2 GiB, override with `FILEBROWSER_TUS_CHUNK_SIZE`), then create-or-update the admin user
4. Start the service (on Linux it also enables **linger** via `sudo loginctl enable-linger` so the user service starts at boot without a login session)
5. Print the local and network access URLs

Access from another device: `http://<host-ip>:8080`.

**Environment overrides:** `FILEBROWSER_PASSWORD`, `FILEBROWSER_USERNAME` (default `admin`), `FILEBROWSER_TUS_CHUNK_SIZE` (default `2147483648`).

> **Note on boot persistence:** Home Manager fully manages the user-level unit (install, enable, restart on switch). The one thing it *cannot* do is enable **linger** — that's a root-level operation (`/var/lib/systemd/linger`), which is why the script performs it with `sudo`. Without linger, the service only starts once a desktop login session exists.

### Samba Shares

> **Linux-only.** macOS shares files through System Settings → General → Sharing; `scripts/init-setup-samba` exits with a message there.

[`scripts/init-setup-samba`](scripts/init-setup-samba) configures three Samba shares: the user's home share plus `hdd` (`/mnt/hdd`) and `ssd` (`/mnt/ssd`), accessible from the iPad via `smb://<ip>/hdd` and `smb://<ip>/ssd`. All shares use the `recycle` VFS module with `keeptree`, so deleted files land in a `.recycle` bin (`.recycle/<user>` for the home share) instead of being permanently removed. The `fruit`/`streams_xattr` modules for macOS/iPadOS compatibility (`ea support = yes`, `fruit:aapl = yes`) are only enabled where the backing filesystem supports extended attributes (the home share always; the `hdd`/`ssd` shares only on xattr-capable filesystems such as ext4 — skipped on exFAT/FAT32, where they'd break Apple-client directory listing).

**Restoring deleted files:**

```bash
make -C ~/dotfiles immich-hdd-undo   # restore files from /mnt/hdd/.recycle
make -C ~/dotfiles immich-ssd-undo   # restore files from /mnt/ssd/.recycle
```

These call [`scripts/samba-recycle-restore.sh`](scripts/samba-recycle-restore.sh), which snapshots the recycle bin to `<share>/.recycle-backups/<timestamp>` (so the undo itself is reversible), then moves every deleted item back to its original location. Items whose original path still exists are kept in the recycle bin.

**Rotating snapshot backups** (mirror each drive to the other, with hardlink deduplication and pruning of old snapshots via `KEEP=5` by default):

```bash
make -C ~/dotfiles immich-hdd-backup   # /mnt/hdd -> /mnt/ssd/backups/hdd
make -C ~/dotfiles immich-ssd-backup   # /mnt/ssd -> /mnt/hdd/backups/ssd
```

Both call [`scripts/backup-drive.sh`](scripts/backup-drive.sh), which creates `YYYYMMDD-HHMMSS` snapshots and keeps the newest `KEEP` (default 5).

### Exposing OpenCode on the Tailnet

Two companion scripts make OpenCode accessible on the tailnet:

- **`scripts/opencode-serve.sh`** — Starts `opencode serve` on all interfaces and exposes it via `tailscale serve`, making the OpenCode API available to other devices on your tailnet.
- **`scripts/opencode-gateway.py`** — A lightweight HTTP gateway that accepts prompts via `GET`/`POST` and proxies them to the `opencode serve` API. Supports query params, JSON body, form-encoded, and raw text payloads.

```bash
# Start the serve + tailscale tunnel
bash ~/dotfiles/scripts/opencode-serve.sh

# Query via the gateway (runs on port 8080 by default)
curl -d 'Summarize the last 3 git commits' http://localhost:8080
```

### Interview-Prep EPUB Builds

[`scripts/build-epubs.sh`](scripts/build-epubs.sh) (aliased `build-epubs`) converts the `~/interview-prep` markdown tree into EPUB books. It uses only profile tools (declared in [`epub.nix`](#epubnix) plus `pandoc`), never modifies the source tree, and validates every book before finishing:

```bash
build-epubs                       # ~/interview-prep -> ~/interview-prep-epub
build-epubs SRC OUT               # explicit source and output directories
```

It produces one EPUB per directory that directly contains markdown (mirroring the tree) and one master `interview-prep.epub` containing every file. A generated `epub.css` embeds `DejaVu Sans Mono` for code and box-drawing diagrams; [`scripts/epub-preprocess.py`](scripts/epub-preprocess.py) sanitizes each file first (flattening raw HTML Q&A blocks, rewriting internal links to anchors, relabeling mermaid/box-drawing fences) so `epubcheck` passes. Overridable via `SRC`, `OUT`, `AUTHOR`, and `LANG_CODE` environment variables.

## Usage

| Command | Description |
|---|---|
| `rebuild-home-manager` | Apply the current configuration (auto-detects username) |
| `update-home-manager` | Update flake lockfile and apply |
| `nixvim` | Launch the Nixvim editor |
| `search <query>` | Search for packages in nixpkgs |
| `clock` | Show a live clock in the terminal |
| `display <image>` | Render an image in the terminal via kitty protocol |
| `dot` | `cd ~/dotfiles` |
| `edot` | Open dotfiles in Nixvim |
| `ga` | `git add .` |
| `yt` | Download a 4K video via `download-vid.sh` |
| `build-epubs` | Build EPUB books from the ~/interview-prep markdown tree |
| `crt` | Stylise a video with a CRT/VHS look (`retrocrt`) |
| `ghostty-set-theme` | Pick a Ghostty theme via fzf (live preview); `--reset` for the default |
| `generate-ssh-key` | Generate an Ed25519 SSH key for a given email |
| `bash ~/dotfiles/scripts/install-nix.sh` | Install the official multi-user Nix on Linux and macOS (`--daemon`) |
| `bash ~/dotfiles/scripts/init-home-manager.sh` | Apply the flake and set Fish as the login shell (no reboot on macOS) |
| `bash ~/dotfiles/scripts/download-vid.sh` | Download a 4K video from a URL using yt-dlp + ffmpeg |
| `bash ~/dotfiles/scripts/setup-tailscale.sh` | Authenticate Tailscale (systemd unit on Linux, launchd system daemon on macOS); `--subnet-router` on Linux also advertises the detected LAN |
| `bash ~/dotfiles/scripts/setup-mac-server.sh` | Headless Mac server: stays off after outage (`--auto-power-on` to change), no sleep, fixed LAN IP, SSH only (Screen Sharing off), Tailscale daemon; `--status` to check |
| `bash ~/dotfiles/scripts/opencode-serve.sh` | Expose OpenCode on the tailnet |
| `make -C ~/dotfiles immich-setup` | First-time Immich setup (start daemon, link library, pull, start) — *Linux* |
| `bash ~/dotfiles/scripts/setup-immich.sh` | Bootstrap the Docker daemon and start Immich (Debian/macOS) |
| `bash ~/dotfiles/scripts/setup-firecrawl.sh` | Save a Firecrawl API key for the MCP server (`~/.config/firecrawl/api-key`) |
| `bash ~/dotfiles/scripts/init-filebrowser.sh` | One-shot reproducible Filebrowser setup (systemd on Linux / launchd on macOS) |
| `bash ~/dotfiles/scripts/add-subtitles.sh VIDEO srt` | Embed an `.srt` into a video as a soft subtitle track (`mov_text`) |
| `bash ~/dotfiles/scripts/init-setup-hdd.sh` | Stop desktop auto-mount of the Immich HDD + auto-mount it at `/mnt/hdd` on re-insert (one-time) — *Linux* |
| `make -C ~/dotfiles immich-sync DEST=DIR` | Sync Immich albums to an external drive |
| `make -C ~/dotfiles immich-hdd-mount` | Mount `/mnt/hdd` rw (moves auto-mounted drives, recovers stale/read-only mounts) — *Linux* |
| `make -C ~/dotfiles immich-hdd-undo` / `immich-ssd-undo` | Restore Samba recycle-bin deletes on `/mnt/hdd` / `/mnt/ssd` — *Linux* |
| `make -C ~/dotfiles immich-hdd-backup` / `immich-ssd-backup` | Rotating snapshot backup of `/mnt/hdd` ↔ `/mnt/ssd` — *Linux* |
| `home-manager expire-generations 30d` | Garbage collect old Home Manager generations |

> **Linux-only:** the HDD-mount, Samba recycle-bin, and drive-backup targets/scripts above exit with an explanatory message on macOS (no `/mnt/hdd`, no Samba server).

## Acknowledgements

- [Home Manager](https://github.com/nix-community/home-manager) — Managing the user environment declaratively
- [Nixvim](https://github.com/nix-community/nixvim) — Neovim distribution configured in Nix
- [Obsitui](https://github.com/atr0t0s/obsitui) — Terminal UI for Obsidian vaults
- [Basalt](https://github.com/atr0t0s/basalt) — Obsidian TUI with vim keybindings
