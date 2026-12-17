{
  config,
  lib,
  pkgs,
  ...
}:

# NIXFOX — a fully Nix-managed, retro-futuristic CRT Firefox ESR.
#
# Layers:
#   * Firefox ESR profile (`nixfox`) with userChrome/userContent, prefs,
#     DuckDuckGo search, policies and pinned AMO extensions.
#   * 7 phosphor palettes in firefox/themes/*.json -> CSS vars, extension
#     themes and runtime switcher data.
#   * firefox/chrome.css + firefox/content.css -> the CRT terminal skin.
#   * The custom NIXFOX WebExtension (start page, neo-tree tab sidebar,
#     command palette, MRU HUD) built from firefox/extension/.
#   * `nixfox-ctl` (pkgs/nixfox-ctl.nix + scripts/nixfox_ctl.py): shared CLI,
#     Firefox native-messaging host and fastfetch-style system-info provider.
#   * `firefox-set-theme` / `firefox-crt` fish functions, writing runtime state
#     under ~/.local/state/firefox/ (Ghostty/glow pattern).
let
  inherit (lib)
    attrNames
    concatMapStringsSep
    concatStringsSep
    filter
    filterAttrs
    hasSuffix
    listToAttrs
    mapAttrs
    mkOption
    optionalAttrs
    removeSuffix
    sort
    types
    ;

  cfg = config.nixfox;

  homeDir = config.home.homeDirectory;
  configDir = "${config.xdg.configHome}/nixfox";
  stateDir = "${homeDir}/.local/state/firefox";

  addonId = "nixfox@ryuzaki.dev";
  profile = "nixfox";

  firefoxSrcDir = ../../firefox;
  themesDir = firefoxSrcDir + "/themes";

  themeFiles = filterAttrs (
    name: type: type == "regular" && hasSuffix ".json" name
  ) (builtins.readDir themesDir);

  themes = listToAttrs (
    map (
      file:
      let
        name = removeSuffix ".json" file;
      in
      {
        inherit name;
        value = builtins.fromJSON (builtins.readFile (themesDir + "/${file}"));
      }
    ) (attrNames themeFiles)
  );

  themeNames = attrNames themes;
  otherThemes = sort (a: b: a < b) (filter (name: name != cfg.defaultTheme) themeNames);
  themeOrder = [ cfg.defaultTheme ] ++ otherThemes;

  defaultTheme = themes.${cfg.defaultTheme};

  # Keep in sync with PRESETS in scripts/nixfox_ctl.py.
  presetValues = {
    dim = {
      scanlines = 20;
      bloom = 20;
      vignette = 30;
      overlay_strength = 16;
    };
    standard = {
      scanlines = 45;
      bloom = 45;
      vignette = 58;
      overlay_strength = 35;
    };
    overdrive = {
      scanlines = 78;
      bloom = 88;
      vignette = 88;
      overlay_strength = 68;
    };
  };

  defaultKnobs = presetValues.${cfg.defaultPreset} // {
    bezel = true;
    power_on = true;
    overlay = true;
    flicker = false;
    curvature = false;
    transparency = true;
    transparency_level = 30;
    preset = cfg.defaultPreset;
  };

  clamp = value: low: high: if value < low then low else if value > high then high else value;
  glassBase =
    if defaultKnobs.transparency then
      clamp (100 - defaultKnobs.transparency_level) 0 100
    else
      100;
  glassStrong = if defaultKnobs.transparency then clamp (glassBase + 15) 0 100 else 100;
  glassWeak = if defaultKnobs.transparency then clamp (glassBase - 25) 0 100 else 100;
pageAlpha =
  if defaultKnobs.transparency then
    clamp (100 - builtins.div defaultKnobs.transparency_level 2) 0 100
  else
    100;
pageAlphaStrong = if defaultKnobs.transparency then clamp (pageAlpha + 20) 0 100 else 100;

  defaults = {
    theme = cfg.defaultTheme;
    knobs = defaultKnobs;
  };
  defaultsJson = builtins.toJSON defaults;

  themesJs = pkgs.writeText "nixfox-themes.js" ''
    window.NIXFOX_THEMES = ${builtins.toJSON themes};
    window.NIXFOX_THEME_ORDER = ${builtins.toJSON themeOrder};
    window.NIXFOX_DEFAULTS = ${defaultsJson};
  '';

  colorKeys = [
    "bg"
    "bg_alt"
    "bg_float"
    "fg"
    "fg_bright"
    "fg_dim"
    "fg_muted"
    "accent"
    "accent_alt"
    "warn"
    "error"
    "border"
    "selection_bg"
    "selection_fg"
    "glow"
    "scanline"
    "tint"
  ];

  themeCss = theme: ''
    /* NIXFOX palette: ${theme.name} — generated from firefox/themes/${theme.name}.json */
    :root {
    ${concatMapStringsSep "\n" (
      key: ''  --nf-${lib.replaceStrings [ "_" ] [ "-" ] key}: ${theme.${key}};''
    ) colorKeys}
      --nf-scanlines: ${toString (defaultKnobs.scanlines * 0.01)};
      --nf-bloom: ${toString (defaultKnobs.bloom * 0.01)};
      --nf-vignette: ${toString (defaultKnobs.vignette * 0.01)};
      --nf-overlay-on: ${if defaultKnobs.overlay then "1" else "0"};
      --nf-overlay-strength: ${toString (defaultKnobs.overlay_strength * 0.01)};
      --nf-flicker-on: ${if defaultKnobs.flicker then "1" else "0"};
      --nf-curvature-on: ${if defaultKnobs.curvature then "1" else "0"};
      --nf-bezel-w: ${if defaultKnobs.bezel then "10px" else "0px"};
      --nf-bezel-r: ${if defaultKnobs.bezel then "16px" else "0px"};
      --nf-transparency-on: ${if defaultKnobs.transparency then "1" else "0"};
      --nf-glass-pct: ${toString glassBase}%;
      --nf-glass-pct-strong: ${toString glassStrong}%;
      --nf-glass-pct-weak: ${toString glassWeak}%;
      --nf-page-alpha: ${toString pageAlpha}%;
      --nf-page-alpha-strong: ${toString pageAlphaStrong}%;
    }
  '';

  # Shared keybinding cheat sheet for the command palette (NIXFOX native Vim
  # layer: firefox/extension/shared/vim.js + terminal/terminal.js).
  keymap = [
    {
      key = "j / k / h / l";
      desc = "Smooth scroll down / up / left / right";
    }
    {
      key = "d / u";
      desc = "Smooth scroll half a page down / up";
    }
    {
      key = "gg / G";
      desc = "Jump to top / bottom of page";
    }
    {
      key = "v";
      desc = "Visual mode: select text with hjkl, y copies, Esc exits";
    }
    {
      key = "H / L";
      desc = "History back / forward";
    }
    {
      key = "f / F";
      desc = "Hint links and controls (open / new tab)";
    }
    {
      key = "i / gi";
      desc = "Refocus last edited field at its saved caret (else first input) in insert mode";
    }
    {
      key = "r";
      desc = "Reload current tab";
    }
    {
      key = ":";
      desc = "Open the NIXFOX command bar";
    }
    {
      key = "Space Space / <C-p>";
      desc = "Open the NIXFOX command palette";
    }
    {
      key = "palette input: jk (quick)";
      desc = "Remove typed j → palette NORMAL (query kept, input blurred); status NORMAL / palette-normal";
    }
    {
      key = "palette NORMAL: j/k · arrows/Tab · g/G/Home/End · Enter · Esc · i or /";
      desc = "Move selection / first-last / run action / close / return to query input at saved caret";
    }
    {
      key = "Space e / Space h / gB";
      desc = "Focus/open or hide the NIXFOX tab-tree sidebar";
    }
    {
      key = "Space t";
      desc = "Open an embedded NIXFOX terminal tab";
    }
    {
      key = "Space s / Space v";
      desc = "Split view horizontal (side by side) / vertical (top/bottom)";
    }
    {
      key = "gC";
      desc = "Open the GLASS transparency panel";
    }
    {
      key = "<Tab> / <S-Tab>";
      desc = "Cycle recent tabs — MRU HUD";
    }
    {
      key = "Alt+h / Alt+l";
      desc = "Focus the tab-tree sidebar / focus page content";
    }
    {
      key = "Alt+hjkl / Alt+z / Alt+x / Alt+t";
      desc = "Terminal tab: focus pane / zoom / close pane / new terminal tab";
    }
    {
      key = "Alt+\\ / Alt+-";
      desc = "Terminal tab: split active pane right (side) / down (bottom)";
    }
    {
      key = "jk (insert, quick)";
      desc = "Leave insert mode → normal (keeps the field focused in input-normal mode, 200 ms)";
    }
    {
      key = "input NORMAL: h l w b e 0 ^ $ · x X · i a I A";
      desc = "Move caret inside the focused field, delete chars, return to insert at that caret";
    }
    {
      key = "jl (insert, quick)";
      desc = "Leave insert mode and open the : command bar (fast chord)";
    }
    {
      key = "<Esc>";
      desc = "Leave insert mode / close NIXFOX palette, MRU, GLASS, hints or command bar";
    }
    {
      key = ":terminal / :terminalapp / :ghostty";
      desc = "Open embedded NIXFOX terminal tab / OS terminal / Ghostty";
    }
    {
      key = ":theme / :crt / :open / :tabopen / :search";
      desc = "Theme, CRT knobs, URL, new tab and DuckDuckGo commands";
    }
    {
      key = ":back / :forward";
      desc = "History backward / forward";
    }
    {
      key = ":split / :vsplit / :unsplit";
      desc = "Horizontal / vertical native split view (optional url | terminal | start) / dissolve split";
    }
    {
      key = "Alt+Shift+P";
      desc = "Open/toggle the NIXFOX command palette (browser shortcut; focus enforced in palette input)";
    }
    {
      key = "Alt+Shift+M";
      desc = "Cycle recent tabs (browser shortcut)";
    }
  ];

  keymapJs = pkgs.writeText "nixfox-keymap.js" ''
    window.NIXFOX_KEYMAP = ${builtins.toJSON keymap};
  '';

  # Cloister Black L outline generated at build time from the same recipe as
  # ~/nixvim/plugins/screensaver.nix (font downloaded by Nix; no font data is
  # committed to this repo).
  cloisterBlack = pkgs.fetchurl {
    name = "cloister_black.zip";
    url = "https://dl.dafont.com/dl/?f=cloister_black";
    sha256 = "09dmzycahx3f9xqday0xbigbnzd3g5wzjgy3j0rchn6h7aij96w7";
  };

  glyphJs = pkgs.runCommand "nixfox-gothic-l-glyph.js" {
    nativeBuildInputs = [
      pkgs.unzip
      (pkgs.python3.withPackages (p: [ p.fonttools ]))
    ];
  } ''
    mkdir -p build
    cd build
    unzip -q ${cloisterBlack}
    python3 ${../../scripts/glyph.py} CloisterBlack.ttf L --js > "$out"
  '';

  nixfoxCtl = pkgs.callPackage ../../pkgs/nixfox-ctl.nix { };

  # xterm.js powers the embedded NIXFOX terminal (browser tab with real shell
  # sessions via the nixfox native PTY host). Pinned npm tarballs, copied into
  # the extension package at build time.
  xtermJs = pkgs.fetchurl {
    name = "xterm-5.5.0.tgz";
    url = "https://registry.npmjs.org/@xterm/xterm/-/xterm-5.5.0.tgz";
    hash = "sha256-vZVPpyGHIXAYjMXX6D6I2zyDyaGKTo0kwng9JkkfWdI=";
  };
  xtermAddonFit = pkgs.fetchurl {
    name = "xterm-addon-fit-0.10.0.tgz";
    url = "https://registry.npmjs.org/@xterm/addon-fit/-/addon-fit-0.10.0.tgz";
    hash = "sha256-kXrESXJFPV7tUu3B5QJgx2OYzkjPIpDC5gZxECu6CzM=";
  };

  nixfoxExtension = pkgs.callPackage ../../pkgs/nixfox-extension.nix {
    srcDir = firefoxSrcDir + "/extension";
    inherit themesJs keymapJs glyphJs addonId xtermJs xtermAddonFit;
    version = "0.1.0";
  };

  # Pinned AMO extensions (URL + hash from addons.mozilla.org API).
  addon = pkgs.callPackage ../../pkgs/firefox-addon.nix { };
  addons = {
    ublock-origin = addon {
      pname = "ublock-origin";
      version = "1.77.4";
      addonId = "uBlock0@raymondhill.net";
      url = "https://addons.mozilla.org/firefox/downloads/file/5316374/ublock_origin-1.77.4.xpi";
      hash = "sha256-X/1SuGPVoCpjlCPpAlL3p/iGbFWZ42CXD00fad/Et0o=";
      description = "uBlock Origin content blocker";
    };
    sponsorblock = addon {
      pname = "sponsorblock";
      version = "6.1.7";
      addonId = "sponsorBlocker@ajay.app";
      url = "https://addons.mozilla.org/firefox/downloads/file/4897574/sponsorblock-6.1.7.xpi";
      hash = "sha256-DVDhYyxvFe4VpUPmcOHFcpdGBaXAJiKRbgjgJoA9+D8=";
      description = "SponsorBlock — skip sponsorships on YouTube";
    };
    bitwarden = addon {
      pname = "bitwarden-password-manager";
      version = "2026.11.1";
      addonId = "{446900e4-71c2-419f-a6a7-df9c091e268b}";
      url = "https://addons.mozilla.org/firefox/downloads/file/5382183/bitwarden_password_manager-2026.11.1.xpi";
      hash = "sha256-74v3nw3rAD/0saiIMn5NxRItTm+MwU5JIOgkYmbIFe4=";
      description = "Bitwarden Password Manager";
    };
  };

  # Live chrome theme bridge injected into the Nixpkgs wrapper's AutoConfig
  # (mozilla.cfg). Besides the build-time wrapped app, this lets the URL bar and
  # chrome refresh the moment override.css changes — no Firefox restart needed.
  liveChromeJs = lib.replaceStrings
    [ "@CONFIG_DIR@" "@STATE_DIR@" ]
    [ configDir stateDir ]
    (builtins.readFile ../../firefox/live-chrome-autoconfig.js);

  nativeHostManifest = builtins.toJSON {
    name = "nixfox";
    description = "NIXFOX native helper (state, CRT knobs, terminal PTYs, system info)";
    path = "${nixfoxCtl}/bin/nixfox-native-host";
    type = "stdio";
    allowed_extensions = [ addonId ];
  } + "\n";

  userChromeCss = ''
    /* NIXFOX userChrome.css — generated by modules/common/firefox.nix */
    @import url("file://${configDir}/default-theme.css");
    @import url("file://${configDir}/chrome.css");
    @import url("file://${stateDir}/override.css");
  '';

  userContentCss = ''
    /* NIXFOX userContent.css — generated by modules/common/firefox.nix */
    @import url("file://${configDir}/default-theme.css");
    @import url("file://${configDir}/content.css");
    @import url("file://${stateDir}/override.css");
  '';
in
{
  options.nixfox = {
    defaultTheme = mkOption {
      type = types.enum themeNames;
      default = "retro-orange";
      description = ''
        Build-time default NIXFOX phosphor palette. The runtime override written
        by `firefox-set-theme` (or the command palette) wins over this.
      '';
    };
    defaultPreset = mkOption {
      type = types.enum [
        "dim"
        "standard"
        "overdrive"
      ];
      default = "standard";
      description = ''
        Build-time default CRT intensity preset (`dim`, `standard`,
        `overdrive`). Individual knobs can be overridden at runtime with
        `firefox-crt`.
      '';
    };
  };

  config = {
    programs.firefox = {
      enable = true;

      # Firefox ESR is deliberate: Release refuses unsigned addons, and the
      # NIXFOX WebExtension is our own Nix-built XPI (unsigned local code).
      package = pkgs.firefox-esr.override {
        extraPrefs = liveChromeJs;
        extraAutoConfig = ''pref("general.config.sandbox_enabled", false);'';
      };

      # macOS TCC refuses writes to ~/Library/Application Support/Firefox
      # (both from Home Manager activation and wrapped apps on newer macOS).
      # Keep the managed profile under ~/.config/firefox; HM passes this path
      # to the Firefox wrapper as its application data directory.
      configPath = ".config/firefox";

      policies = {
        DisableTelemetry = true;
        DisableFirefoxStudies = true;
        DisablePocket = true;
        DontCheckDefaultBrowser = true;
        SkipTermsOfUse = true;
        NoDefaultBookmarks = true;
        OverrideFirstRunPage = "";
        OverridePostUpdatePage = "";
        UserMessaging = {
          ExtensionRecommendations = false;
          FeatureRecommendations = false;
          UrlbarInterventions = false;
          SkipOnboarding = true;
          MoreFromMozilla = false;
        };
        FirefoxHome = {
          Search = true;
          TopSites = false;
          SponsoredTopSites = false;
          Highlights = false;
          Pocket = false;
          SponsoredPocket = false;
          Snippets = false;
          SponsoredStories = false;
        };
      };

      profiles.${profile} = {
        id = 0;
        name = "nixfox";
        path = "nixfox";
        isDefault = true;

        userChrome = userChromeCss;
        userContent = userContentCss;

        search = {
          enable = true;
          default = "ddg";
          privateDefault = "ddg";
          force = true;
        };

        settings = {
          # userChrome / userContent + unsigned local NIXFOX extension.
          "toolkit.legacyUserProfileCustomizations.stylesheets" = true;
          "xpinstall.signatures.required" = false;
          "extensions.autoDisableScopes" = 0;

          # Shell / layout.
          "browser.ctrlTab.sortByRecentlyUsed" = true;
          "browser.uidensity" = 1;
          "browser.compactmode.show" = true;
          "browser.aboutConfig.showWarning" = false;
          "browser.tabs.loadInBackground" = true;
          "browser.startup.page" = 1;
          "browser.startup.homepage" = "about:newtab";
          "browser.sessionstore.resume_from_crash" = false;
          "browser.shell.checkDefaultBrowser" = false;
          "browser.shell.skipDefaultBrowserCheckOnFirstRun" = true;
          # Never show the "Open previous tabs?" infobar after an unclean exit.
          "browser.startup.couldRestoreSession.count" = 2;
          "browser.newtabpage.enabled" = true;
          "browser.toolbars.bookmarks.visibility" = "never";
          "sidebar.revamp" = false;
          "sidebar.verticalTabs" = false;
          "sidebar.visibility" = "always-show";
          "sidebar.action" = addonId;
          # Open the NIXFOX tab tree by default. The sidebar's own visibility
          # pref is forced to hide-sidebar when verticalTabs is off, so seed
          # the restored backup state with our panel open instead.
          "sidebar.backupState" = builtins.toJSON {
            command = "nixfox_ryuzaki_dev-sidebar-action";
            panelOpen = true;
            panelWidth = 280;
            bookmarksExpandedFolders = [ ];
            launcherExpanded = false;
            launcherVisible = true;
          };
          "extensions.activeThemeID" = "firefox-compact-dark@mozilla.org";
          "ui.systemUsesDarkTheme" = 1;
          "devtools.theme" = "dark";

          # macOS native window vibrancy + transparent browser canvas for the
          # GLASS transparency mode (driven by --nf-glass-pct CSS variables).
          "widget.macos.titlebar-blend-mode.behind-window" = true;
          "browser.tabs.allow_transparent_browser" = true;

          # Typography.
          "font.name.monospace.x-western" = "JetBrainsMono Nerd Font";
          "font.name.sans-serif.x-western" = "JetBrainsMono Nerd Font";
          "font.name.serif.x-western" = "JetBrainsMono Nerd Font";

          # Light debloat: telemetry, studies, Pocket, sponsored content.
          "toolkit.telemetry.enabled" = false;
          "toolkit.telemetry.unified" = false;
          "toolkit.telemetry.archive.enabled" = false;
          "datareporting.healthreport.uploadEnabled" = false;
          "datareporting.policy.dataSubmissionEnabled" = false;
          "app.shield.optoutstudies.enabled" = false;
          "browser.discovery.enabled" = false;
          "browser.ping-centre.telemetry" = false;
          "browser.urlbar.trending.featureGate" = false;
          "browser.urlbar.suggest.quicksuggest.sponsored" = false;
          "browser.urlbar.suggest.quicksuggest.nonsponsored" = false;
          "extensions.pocket.enabled" = false;
          "browser.newtabpage.activity-stream.showSponsored" = false;
          "browser.newtabpage.activity-stream.showSponsoredTopSites" = false;
          "browser.newtabpage.activity-stream.section.highlights.includePocket" = false;
          "browser.newtabpage.activity-stream.feeds.topsites" = false;
          "browser.newtabpage.activity-stream.default.sites" = "";
        };

        extensions.packages = [
          nixfoxExtension
          addons.ublock-origin
          addons.sponsorblock
          addons.bitwarden
        ];
      };
    };

    home.packages = [
      pkgs.nerd-fonts.jetbrains-mono
      nixfoxCtl
    ];

    xdg.configFile =
      {
        "nixfox/chrome.css".source = ../../firefox/chrome.css;
        "nixfox/content.css".source = ../../firefox/content.css;
        "nixfox/default-theme.css".text = themeCss defaultTheme;
        "nixfox/defaults.json".text = defaultsJson + "\n";
        "nixfox/themes.list".text = concatStringsSep "\n" themeOrder + "\n";
      }
      // listToAttrs (
        map (
          name:
          let
            file = if hasSuffix ".json" name then name else "${name}.json";
          in
          {
            name = "nixfox/themes/${file}";
            value.source = themesDir + "/${file}";
          }
        ) (attrNames themeFiles)
      );

    home.file =
      optionalAttrs pkgs.stdenv.hostPlatform.isDarwin {
        "Library/Application Support/Mozilla/NativeMessagingHosts/nixfox.json".text =
          nativeHostManifest;
      }
      // optionalAttrs (!pkgs.stdenv.hostPlatform.isDarwin) {
        ".mozilla/native-messaging-hosts/nixfox.json".text = nativeHostManifest;
      };

    programs.fish.functions = {
      "firefox-set-theme" = {
        description = "Pick the NIXFOX palette (persisted in ~/.local/state/firefox)";
        body = ''
          set -l ctl ${nixfoxCtl}/bin/nixfox-ctl

          if test "$argv[1]" = "--reset"
              $ctl reset
              return 0
          end

          set -l lines ($ctl list-themes)
          set -l names
          for line in $lines
              set -a names (string split -f1 \t -- "$line")
          end
          if test (count $names) -eq 0
              echo "firefox-set-theme: no themes found" >&2
              return 1
          end

          set -l chosen
          if test (count $argv) -ge 1
              if not contains -- "$argv[1]" $names
                  echo "firefox-set-theme: unknown theme '$argv[1]'" >&2
                  echo "available: $names" >&2
                  return 1
              end
              set chosen "$argv[1]"
          else
              set -l picked (printf '%s\n' $lines | fzf --height 45% --reverse \
                  --delimiter '\t' --with-nth '1,2' --prompt 'NIXFOX theme> ')
              or return 0
              set chosen (string split -f1 \t -- "$picked")
          end

          $ctl theme $chosen
        '';
      };

      "firefox-crt" = {
        description = "Tune NIXFOX CRT effects (scanlines, bloom, vignette, bezel, overlay…)";
        body = ''
          set -l ctl ${nixfoxCtl}/bin/nixfox-ctl
          set -l cmd "$argv[1]"

          switch "$cmd"
              case "get"
                  $ctl get
              case ""
                  $ctl get
                  echo ""
                  echo "usage: firefox-crt <command>"
                  echo "  preset <dim|standard|overdrive>"
                  echo "  set <knob> <value>      scanlines|bloom|vignette|overlay_strength|transparency_level (0-100)"
                  echo "  toggle <knob>           bezel|power_on|overlay|flicker|curvature|transparency"
                  echo "  overlay|flicker|curvature|bezel|power-on|transparency [on|off|0-100]"
                  echo "  reset                   clear runtime override"
              case "preset"
                  $ctl preset $argv[2]
              case "set"
                  $ctl set $argv[2] $argv[3]
              case "toggle"
                  $ctl toggle $argv[2]
              case "reset"
                  $ctl reset
              case "overlay" "flicker" "curvature" "bezel" "power-on"
                  set -l knob (string replace '-' '_' -- "$cmd")
                  if test (count $argv) -ge 2
                      $ctl set $knob $argv[2]
                  else
                      $ctl toggle $knob
                  end
              case "transparency"
                  if test (count $argv) -lt 2
                      $ctl toggle transparency
                  else if string match -qr '^[0-9]+$' -- "$argv[2]"
                      $ctl set transparency on
                      $ctl set transparency_level $argv[2]
                  else
                      $ctl set transparency $argv[2]
                  end
              case "*"
                  echo "firefox-crt: unknown command '$cmd'" >&2
                  echo "run 'firefox-crt' for usage" >&2
                  return 2
          end
        '';
      };
    };
  };
}
