{
  config,
  lib,
  pkgs,
  ...
}:

# Zed, set up to feel like the nixvim IDE (github:Ryuzaki5100/nixvim):
#   * vim mode, <space> leader, and the same custom bindings (jk / kj / jl,
#     H / L, <Tab> buffer cycling, <leader>f* finder, <leader>c* LSP, F-key DAP);
#   * the language servers and formatters nixvim bundles, supplied from
#     nixpkgs, so Zed does not download its own copies;
#   * the retro-orange colorscheme, ported to a Zed theme, with the same
#     see-through + blur look Ghostty has (modules/darwin/ghostty.nix);
#   * OpenCode as the agent (nixvim's opencode.nvim) and the shared MCP servers
#     from ai/mcp.nix.
#
# Settings and keymaps stay mutable (the Home Manager default): Zed keeps your
# UI changes, and `home-manager switch` merges these values back on top.
let
  inherit (lib) getExe getExe';

  # --- Retro Orange --------------------------------------------------------
  # Palette from nixvim/plugins/system-colorscheme/colors/retro-orange.vim.
  c = {
    bg = "#0a0a08"; # Normal bg
    bgSide = "#12100c"; # NormalSB / Pmenu / TabLineFill
    bgFloat = "#1a1612"; # NormalFloat / CursorLine
    visual = "#2a1f00"; # Visual
    fg = "#ffb000"; # Normal fg / Identifier
    str = "#ffbb00"; # String / Number / Function / StatusLine bg
    bright = "#ffcc00"; # Operator / Search / headings
    accent = "#ffaa00"; # Directory / MatchParen / Info
    special = "#ff9900"; # Special / Tag
    keyword = "#ff8800"; # Statement / Keyword / Error
    type = "#cc9900"; # Type / Structure / GitSignsAdd
    warn = "#ffd700"; # WarningMsg
    todo = "#ffdd00"; # Todo / DiffText
    muted = "#996600"; # CursorLineNr / TabLine
    dim = "#805500"; # Comment / LineNr / WinSeparator
    faint = "#4d3a00"; # NonText / Whitespace
  };

  # Ghostty runs at background-opacity 0.7; Zed only shows the blur through
  # colours that carry alpha, so the large surfaces get the same 0.7 (b3).
  # Popovers stay opaque so completion menus and hovers remain readable.
  glass = hex: "${hex}b3";
  alpha = hex: a: "${hex}${a}";

  retroOrange = {
    "$schema" = "https://zed.dev/schema/themes/v0.2.0.json";
    name = "Retro Orange";
    author = "nixvim retro-orange.vim";
    themes = [
      {
        name = "Retro Orange";
        appearance = "dark";
        style = {
          "background.appearance" = "blurred";

          border = c.dim;
          "border.variant" = alpha c.dim "80";
          "border.focused" = c.accent;
          "border.selected" = c.str;
          "border.transparent" = "#00000000";
          "border.disabled" = c.faint;

          background = glass c.bgSide;
          "surface.background" = glass c.bgSide;
          "elevated_surface.background" = c.bgFloat;
          "panel.background" = glass c.bgSide;
          "panel.focused_border" = null;
          "pane.focused_border" = null;
          "status_bar.background" = glass c.bgSide;
          "title_bar.background" = glass c.bgSide;
          "title_bar.inactive_background" = glass c.bg;
          "toolbar.background" = glass c.bg;
          "tab_bar.background" = glass c.bgSide;
          "tab.inactive_background" = glass c.bgSide;
          "tab.active_background" = glass c.bgFloat;

          "element.background" = c.bgSide;
          "element.hover" = c.bgFloat;
          "element.active" = c.visual;
          "element.selected" = c.visual;
          "element.disabled" = c.bgSide;
          "drop_target.background" = alpha c.accent "40";
          "ghost_element.background" = "#00000000";
          "ghost_element.hover" = alpha c.bgFloat "cc";
          "ghost_element.active" = c.visual;
          "ghost_element.selected" = c.visual;
          "ghost_element.disabled" = "#00000000";

          text = c.fg;
          "text.muted" = c.muted;
          "text.placeholder" = c.dim;
          "text.disabled" = c.faint;
          "text.accent" = c.bright;
          icon = c.fg;
          "icon.muted" = c.muted;
          "icon.disabled" = c.faint;
          "icon.placeholder" = c.dim;
          "icon.accent" = c.bright;
          "link_text.hover" = c.accent;

          "search.match_background" = alpha c.bright "55";
          "search.active_match_background" = alpha c.accent "88";

          "scrollbar.thumb.background" = alpha c.dim "99";
          "scrollbar.thumb.hover_background" = c.muted;
          "scrollbar.thumb.border" = "#00000000";
          "scrollbar.track.background" = "#00000000";
          "scrollbar.track.border" = "#00000000";

          "editor.foreground" = c.fg;
          "editor.background" = glass c.bg;
          "editor.gutter.background" = "#00000000";
          "editor.subheader.background" = glass c.bgSide;
          "editor.active_line.background" = alpha c.bgFloat "cc";
          "editor.highlighted_line.background" = alpha c.bgFloat "cc";
          "editor.line_number" = c.dim;
          "editor.active_line_number" = c.muted;
          "editor.hover_line_number" = c.fg;
          "editor.invisible" = c.faint;
          "editor.wrap_guide" = alpha c.faint "80";
          "editor.active_wrap_guide" = c.faint;
          "editor.indent_guide" = c.bgFloat; # IblIndent
          "editor.indent_guide_active" = c.dim; # IblScope
          "editor.document_highlight.read_background" = alpha c.bright "1f";
          "editor.document_highlight.write_background" = alpha c.accent "33";

          "terminal.background" = "#00000000";
          "terminal.foreground" = c.fg;
          "terminal.bright_foreground" = c.bright;
          "terminal.dim_foreground" = c.dim;
          "terminal.ansi.black" = c.bg;
          "terminal.ansi.bright_black" = c.dim;
          "terminal.ansi.dim_black" = c.bg;
          "terminal.ansi.red" = c.keyword;
          "terminal.ansi.bright_red" = c.special;
          "terminal.ansi.dim_red" = c.dim;
          "terminal.ansi.green" = c.type;
          "terminal.ansi.bright_green" = c.str;
          "terminal.ansi.dim_green" = c.muted;
          "terminal.ansi.yellow" = c.bright;
          "terminal.ansi.bright_yellow" = c.todo;
          "terminal.ansi.dim_yellow" = c.muted;
          "terminal.ansi.blue" = c.str;
          "terminal.ansi.bright_blue" = c.bright;
          "terminal.ansi.dim_blue" = c.dim;
          "terminal.ansi.magenta" = c.special;
          "terminal.ansi.bright_magenta" = c.accent;
          "terminal.ansi.dim_magenta" = c.dim;
          "terminal.ansi.cyan" = c.accent;
          "terminal.ansi.bright_cyan" = c.bright;
          "terminal.ansi.dim_cyan" = c.dim;
          "terminal.ansi.white" = c.fg;
          "terminal.ansi.bright_white" = c.todo;
          "terminal.ansi.dim_white" = c.muted;

          # GitSigns / Diff
          "version_control.added" = c.type;
          "version_control.modified" = c.bright;
          "version_control.deleted" = c.keyword;
          "version_control.word_added" = alpha c.type "40";
          "version_control.word_deleted" = alpha c.keyword "40";
          "version_control.conflict_marker.ours" = alpha c.type "33";
          "version_control.conflict_marker.theirs" = alpha c.special "33";
          created = c.type;
          "created.background" = alpha c.type "1f";
          "created.border" = c.type;
          modified = c.bright;
          "modified.background" = alpha c.bright "1f";
          "modified.border" = c.bright;
          deleted = c.keyword;
          "deleted.background" = alpha c.keyword "1f";
          "deleted.border" = c.keyword;
          renamed = c.accent;
          "renamed.background" = alpha c.accent "1f";
          "renamed.border" = c.accent;
          conflict = c.special;
          "conflict.background" = alpha c.special "1f";
          "conflict.border" = c.special;

          # Diagnostic*
          error = c.keyword;
          "error.background" = alpha c.keyword "1f";
          "error.border" = c.keyword;
          warning = c.warn;
          "warning.background" = alpha c.warn "1f";
          "warning.border" = c.warn;
          info = c.accent;
          "info.background" = alpha c.accent "1f";
          "info.border" = c.accent;
          hint = c.dim;
          "hint.background" = alpha c.dim "1f";
          "hint.border" = c.dim;
          success = c.type;
          "success.background" = alpha c.type "1f";
          "success.border" = c.type;
          unreachable = c.dim;
          "unreachable.background" = "#00000000";
          "unreachable.border" = c.dim;
          ignored = c.faint;
          "ignored.background" = "#00000000";
          "ignored.border" = c.faint;
          hidden = c.faint;
          "hidden.background" = "#00000000";
          "hidden.border" = c.faint;
          predictive = c.muted;
          "predictive.background" = "#00000000";
          "predictive.border" = c.muted;

          players = [
            {
              cursor = c.bright; # Cursor
              background = c.bright;
              selection = alpha c.visual "dd"; # Visual
            }
          ];

          syntax =
            let
              s = color: { inherit color; };
              bold = color: {
                inherit color;
                font_weight = 700;
              };
              italic = color: {
                inherit color;
                font_style = "italic";
              };
            in
            {
              comment = italic c.dim;
              "comment.doc" = italic c.dim;
              keyword = bold c.keyword;
              preproc = bold c.keyword;
              label = bold c.keyword;
              string = s c.str;
              "string.escape" = s c.special;
              "string.regex" = s c.special;
              "string.special" = s c.special;
              "string.special.symbol" = s c.special;
              number = s c.str;
              boolean = s c.str;
              constant = s c.str;
              function = bold c.str;
              constructor = s c.type;
              type = s c.type;
              enum = s c.type;
              variant = s c.str;
              namespace = s c.type;
              variable = s c.fg;
              "variable.parameter" = s c.fg;
              "variable.special" = s c.special;
              property = s c.fg;
              attribute = s c.special;
              operator = s c.bright;
              punctuation = s c.muted;
              "punctuation.bracket" = s c.muted;
              "punctuation.delimiter" = s c.muted;
              "punctuation.special" = s c.special;
              "punctuation.list_marker" = s c.type; # MarkdownListItem
              "punctuation.markup" = s c.muted;
              tag = s c.special;
              selector = s c.special;
              "selector.pseudo" = s c.accent;
              embedded = s c.fg;
              title = bold c.bright; # MarkdownHeading
              emphasis = italic c.bright;
              "emphasis.strong" = bold c.bright;
              link_text = s c.type;
              link_uri = s c.accent;
              "text.literal" = s c.str;
              hint = s c.dim;
              predictive = italic c.muted;
              primary = s c.fg;
              "diff.plus" = s c.type;
              "diff.minus" = s c.keyword;
            };
        };
      }
    ];
  };

  # --- MCP -----------------------------------------------------------------
  # Same servers Claude Code and OpenCode get (ai/mcp.nix). Zed's stdio shape
  # is Claude Code's minus the `type` tag.
  mcpServers = import ../../ai/mcp.nix {
    inherit pkgs;
    home = config.home.homeDirectory;
    isDarwin = true;
  };
  contextServers = lib.mapAttrs (_: server: removeAttrs server.claude [ "type" ]) (
    lib.filterAttrs (_: server: (server.claude.type or "stdio") == "stdio") mcpServers
  );

  # --- Keymap helpers ------------------------------------------------------
  # nixvim's <leader> is space; in Zed "space x" is a two-key sequence.
  normal = "VimControl && !menu";
  insert = "vim_mode == insert";
in
{
  programs.zed-editor = {
    enable = true;

    # The language servers and formatters nixvim ships in its `lspTools`
    # (compilers stay in project dev shells). These are put on PATH for the
    # `zeditor` CLI; the `lsp.*.binary.path` settings below pin the important
    # ones by store path, so they also apply when Zed.app is launched from the
    # Dock and the wrapper is bypassed.
    extraPackages = with pkgs; [
      clang-tools
      rust-analyzer
      gopls
      pyright
      ruff
      jdt-language-server
      google-java-format
      nil
      nixfmt
      lua-language-server
      stylua
      marksman
      taplo
      yaml-language-server
      bash-language-server
      typescript-language-server
      vscode-langservers-extracted
    ];

    # Languages nixvim covers that Zed does not ship built in, plus themes
    # standing in for nixvim's `colorschemes.*` set.
    extensions = [
      "nix"
      "java"
      "kotlin"
      "lua"
      "html"
      "toml"
      "dockerfile"
      "make"
      "marksman"
      "git-firefly"
      "catppuccin"
      "catppuccin-icons"
      "tokyo-night"
      "rose-pine-theme"
      "everforest"
      "kanagawa-themes"
      "dracula"
      "nord"
      "base16"
    ];

    themes.retro-orange = retroOrange;

    userSettings = {
      # ---- Vim (nixvim options.nix) ----
      vim_mode = true;
      relative_line_numbers = "enabled";
      vim = {
        use_system_clipboard = "always";
        use_smartcase_find = true;
        # guicursor = "n-v-c:block,i:ver25"
        cursor_shape = {
          normal = "block";
          visual = "block";
          insert = "bar";
          replace = "underline";
        };
      };
      # which-key.nvim
      which_key = {
        enabled = true;
        delay_ms = 400;
      };

      # ---- Editor ----
      tab_size = 4; # shiftwidth / tabstop
      hard_tabs = false; # expandtab
      cursor_blink = false; # Ghostty: cursor-style-blink = false
      gutter = {
        line_numbers = true;
        folds = false; # foldcolumn = "0"
        breakpoints = true;
      };
      # treesitter-context
      sticky_scroll.enabled = true;
      # indent-blankline with scope
      indent_guides = {
        enabled = true;
        coloring = "fixed";
        background_coloring = "disabled";
      };
      # lspsaga symbol_in_winbar
      toolbar = {
        breadcrumbs = true;
        quick_actions = true;
      };
      inlay_hints.enabled = true;
      # gitsigns
      git = {
        git_gutter = "tracked_files";
        inline_blame.enabled = true;
      };
      # lsp-format / conform formatOnSave
      format_on_save = "on";
      # nvim-autopairs
      use_autoclose = true;
      scrollbar.show = "never";
      show_whitespaces = "selection";

      # ---- Panels (neo-tree, bufferline, trouble) ----
      project_panel = {
        dock = "left";
        git_status = true;
        auto_reveal_entries = true;
      };
      outline_panel.dock = "right";
      tabs = {
        file_icons = true;
        git_status = true;
        show_diagnostics = "errors";
      };
      diagnostics.inline.enabled = true;

      # ---- Look (Ghostty + nixvim retro-orange) ----
      theme = {
        mode = "dark";
        dark = "Retro Orange";
        light = "One Light";
      };
      icon_theme = "Catppuccin Mocha";
      buffer_font_family = "JetBrainsMono Nerd Font";
      buffer_font_size = 16;
      ui_font_size = 15;
      buffer_line_height = "comfortable";

      # ---- Terminal (toggleterm) ----
      terminal = {
        dock = "bottom";
        font_family = "JetBrainsMono Nerd Font";
        copy_on_select = true; # Ghostty: copy-on-select
        option_as_meta = true; # Ghostty: macos-option-as-alt
        blinking = "off";
        shell.program = getExe config.programs.fish.package;
      };

      # ---- AI (opencode.nvim, copilot-cmp) ----
      agent_servers.OpenCode = {
        type = "custom";
        command = getExe config.programs.opencode.package;
        args = [ "acp" ];
      };
      edit_predictions.provider = "copilot";
      context_servers = contextServers;

      # ---- Language servers (nixvim plugins/lsp.nix) ----
      lsp = {
        rust-analyzer.binary.path = getExe pkgs.rust-analyzer;
        clangd.binary = {
          path = getExe' pkgs.clang-tools "clangd";
          arguments = [ "--query-driver=${pkgs.gcc}/bin/*" ];
        };
        gopls.binary.path = getExe pkgs.gopls;
        nil.binary.path = getExe pkgs.nil;
        pyright = {
          binary = {
            path = getExe' pkgs.pyright "pyright-langserver";
            arguments = [ "--stdio" ];
          };
          # Auto-detect a local ./venv like nixvim does.
          settings.python = {
            pythonPath = "./venv/bin/python";
            venvPath = ".";
          };
        };
        jdtls.binary.path = getExe' pkgs.jdt-language-server "jdtls";
        marksman.binary.path = getExe pkgs.marksman;
        taplo.binary.path = getExe pkgs.taplo;
        yaml-language-server.binary = {
          path = getExe pkgs.yaml-language-server;
          arguments = [ "--stdio" ];
        };
        lua-language-server.binary.path = getExe pkgs.lua-language-server;
      };

      languages = {
        Nix = {
          language_servers = [
            "nil"
            "!nixd"
          ];
          formatter.external.command = getExe pkgs.nixfmt;
        };
        Java.formatter.external = {
          command = getExe pkgs.google-java-format;
          arguments = [ "-" ];
        };
        Lua.formatter.external = {
          command = getExe pkgs.stylua;
          arguments = [ "-" ];
        };
        Python.language_servers = [
          "pyright"
          "ruff"
          "!basedpyright"
          "..."
        ];
      };

      # Privacy: no telemetry from the editor.
      telemetry = {
        diagnostics = false;
        metrics = false;
      };
    };

    # ---- Keymap: nixvim keymaps.nix + custom-key-bindings.nix + plugins ----
    userKeymaps = [
      {
        context = insert;
        bindings = {
          "j k" = "vim::NormalBefore"; # jk -> <Esc>
          "k j" = [
            "workspace::SendKeystrokes"
            "escape : w enter"
          ]; # kj -> <Esc>:w<CR>
          "j l" = [
            "workspace::SendKeystrokes"
            "escape :"
          ]; # jl -> <Esc>:
        };
      }
      {
        context = "vim_mode == normal && !menu";
        bindings = {
          # cybu: <Tab> / <S-Tab> cycle buffers
          tab = "pane::ActivateNextItem";
          shift-tab = "pane::ActivatePreviousItem";
          # H / L -> ^ / $
          H = "vim::FirstNonWhitespace";
          L = "vim::EndOfLine";
        };
      }
      {
        context = "vim_mode == visual && !menu";
        bindings = {
          H = "vim::FirstNonWhitespace";
          L = "vim::EndOfLine";
          # opencode.nvim `go` (append range)
          "space o a" = "agent::AddSelectionToThread";
          "space o s" = "assistant::InlineAssist";
        };
      }
      {
        context = normal;
        bindings = {
          # Buffers (keymaps.nix)
          "space c" = "pane::CloseActiveItem";
          "space x" = [
            "workspace::SendKeystrokes"
            ": x enter"
          ];
          "space o" = "pane::CloseOtherItems";

          # neo-tree
          "space e" = "project_panel::ToggleFocus";
          "space h" = "project_panel::ToggleFocus";
          # :color base16-…
          "space b" = "theme_selector::Toggle";

          # Telescope
          "space f f" = "file_finder::Toggle";
          "space f g" = "pane::DeploySearch";
          "space f b" = "tab_switcher::Toggle";
          "space f h" = "command_palette::Toggle";
          "space f r" = "editor::FindAllReferences";
          "space f s" = "outline::Toggle";

          # LSP / lspsaga / trouble
          "space c r" = "editor::Rename";
          "space c a" = "editor::ToggleCodeActions";
          "space c d" = "diagnostics::Deploy";
          "space c s" = "outline_panel::ToggleFocus";
          "g t" = "editor::GoToTypeDefinition";

          # DAP
          "space d b" = "editor::EditLogBreakpoint";
          "space d l" = "debugger::Rerun";
          "space d u" = "debug_panel::ToggleFocus";
          "space d r" = "debug_panel::ToggleFocus";

          # opencode.nvim
          "space o a" = "agent::ToggleFocus";
          "space o s" = "assistant::InlineAssist";
        };
      }
      {
        # F-key debugging, as in nixvim plugins/dap.nix.
        context = "Workspace";
        bindings = {
          f5 = "debugger::Continue";
          f9 = "editor::ToggleBreakpoint";
          f10 = "debugger::StepOver";
          f11 = "debugger::StepInto";
          f12 = "debugger::StepOut";
          # toggleterm open_mapping = <M-x>
          alt-x = "terminal_panel::Toggle";
        };
      }
      {
        context = "Terminal";
        bindings.alt-x = "terminal_panel::Toggle";
      }
      {
        # Close the tree again from inside it.
        context = "ProjectPanel && not_editing";
        bindings = {
          "space e" = "workspace::ToggleLeftDock";
          "space h" = "workspace::ToggleLeftDock";
        };
      }
    ];

    # toggleterm's shell ran `nix develop github:Ryuzaki5100/nixvim`; here
    # it is a task, so a normal terminal stays fast to open.
    userTasks = [
      {
        label = "nixvim dev shell";
        command = "nix";
        args = [
          "develop"
          "github:Ryuzaki5100/nixvim"
          "-c"
          (getExe config.programs.fish.package)
        ];
        use_new_terminal = true;
        reveal = "always";
      }
    ];
  };
}
