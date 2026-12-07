{ pkgs, ... }:

# tmux tuned for the nixvim + Claude Code workflow: everything common is a
# prefix-free Alt chord (Ghostty sends Option as Alt), so `C-b …` is never
# needed day to day. Alt+Shift+hjkl is left to Ghostty's own splits.
#
#   Alt-h/j/k/l   move between panes, seamless with Neovim splits
#                 (vim-tmux-navigator handshake; nixvim maps the same keys)
#   Alt-c         Claude pane: inside nvim -> nvim toggles its IDE-bound pane;
#                 in the Claude pane -> back to the editor; elsewhere -> focus
#                 or open a Claude split in the current directory
#   Alt-\ / Alt--  split right / down (current path)
#   Alt-z         zoom pane          Alt-x  kill pane
#   Alt-n / Alt-p next / previous window, Alt-1..9 go to window, Alt-t new window
#   Alt-v         copy mode (vi keys; v select, y yank)
#
# Prefix moves to C-Space for the rare stuff (C-Space r reloads the config).
let
  # Matches nvim/vim/fzf in the pane, including Nix's `.nvim-wrapped`.
  isVim = ''ps -o state= -o comm= -t '#{pane_tty}' | grep -iqE '^[^TXZ ]+ +(\\S+/)?g?\\.?(view|l?n?vim?x?|fzf)(diff)?(-wrapped)?$' '';

  claudeToggle = pkgs.writeShellScript "tmux-claude-toggle" ''
    dir="''${1:-$PWD}"
    cur=$(tmux display-message -p '#{pane_id}')
    if [ "$(tmux show-options -pqv -t "$cur" @claude)" = 1 ]; then
      tmux last-pane 2>/dev/null || tmux select-pane -L
      exit 0
    fi
    pane=$(tmux list-panes -F '#{pane_id} #{@claude}' | awk '$2 == 1 { print $1; exit }')
    if [ -n "$pane" ]; then
      tmux select-pane -t "$pane"
    else
      pane=$(tmux split-window -h -l 40% -c "$dir" -P -F '#{pane_id}' claude)
      tmux set-option -p -t "$pane" @claude 1
    fi
  '';
in
{
  programs.tmux = {
    enable = true;
    prefix = "C-Space";
    mouse = true;
    keyMode = "vi";
    baseIndex = 1;
    escapeTime = 0; # no Esc lag in Neovim
    historyLimit = 50000;
    terminal = "tmux-256color";
    focusEvents = true;

    extraConfig = ''
      set -as terminal-features ",xterm-ghostty:RGB,xterm-256color:RGB"
      set -g set-clipboard on
      set -g allow-passthrough on
      set -g renumber-windows on
      setw -g pane-base-index 1

      # --- seamless nvim <-> tmux pane movement ---
      is_vim="${isVim}"
      bind -n M-h if-shell "$is_vim" "send-keys M-h" "select-pane -L"
      bind -n M-j if-shell "$is_vim" "send-keys M-j" "select-pane -D"
      bind -n M-k if-shell "$is_vim" "send-keys M-k" "select-pane -U"
      bind -n M-l if-shell "$is_vim" "send-keys M-l" "select-pane -R"
      bind -T copy-mode-vi M-h select-pane -L
      bind -T copy-mode-vi M-j select-pane -D
      bind -T copy-mode-vi M-k select-pane -U
      bind -T copy-mode-vi M-l select-pane -R

      # --- Claude ---
      bind -n M-c if-shell "$is_vim" "send-keys M-c" "run-shell '${claudeToggle} \"#{pane_current_path}\"'"

      # --- panes & windows, no prefix ---
      bind -n 'M-\' split-window -h -c "#{pane_current_path}"
      bind -n M-- split-window -v -c "#{pane_current_path}"
      bind -n M-z resize-pane -Z
      bind -n M-x kill-pane
      bind -n M-t new-window -c "#{pane_current_path}"
      bind -n M-n next-window
      bind -n M-p previous-window
      bind -n M-v copy-mode
      ${pkgs.lib.concatMapStrings (i: "bind -n M-${toString i} select-window -t ${toString i}\n") (pkgs.lib.range 1 9)}
      bind -T copy-mode-vi v send -X begin-selection
      bind -T copy-mode-vi y send -X copy-selection-and-cancel

      bind r source-file ~/.config/tmux/tmux.conf \; display "tmux reloaded"

      # Minimal status line that inherits the terminal theme.
      set -g status-style "bg=default,fg=colour244"
      set -g window-status-current-style "fg=colour214,bold"
      set -g status-left "#[bold] #S "
      set -g status-right "#{?window_zoomed_flag,[Z] ,}%H:%M "
    '';
  };

  # One tmux session per project: `cct` attaches (or creates) a session named
  # after the git root and opens the IDE there, so nvim and its Claude panes
  # survive closing the terminal.
  programs.fish.functions.cct = {
    description = "tmux session per project with nvim (Claude via Alt-c)";
    body = ''
      set -l root (git rev-parse --show-toplevel 2>/dev/null; or pwd)
      set -l name (string replace -a '.' '_' (basename $root))
      if set -q TMUX
        tmux has-session -t=$name 2>/dev/null; or tmux new -d -s $name -c $root "nvim $argv"
        tmux switch-client -t $name
      else
        tmux new -A -s $name -c $root "nvim $argv"
      end
    '';
  };
}
