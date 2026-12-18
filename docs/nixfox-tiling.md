# NIXFOX tiling

## Concepts

- Every pane is a **real browser tab**. NIXFOX arranges the tabs of one window as a binary split tree (side by side or stacked) and shows them all at once.
- The focused pane is the selected tab. Keyboard input goes to it, as in stock Firefox.
- Selecting a tab that is not in the tree suspends tiling. Selecting a tiled tab resumes it.
- A pane can be a page, the start page, an in-browser terminal (xterm), or a Ghostty window tiled beside the browser (macOS, needs Accessibility).
- Layouts can be saved by name and loaded later.

## Quick start

1. Press `<leader>v` (split right) or `<leader>s` (split below). The leader key is Space.
2. In the picker, type a URL or search, or choose start page, a recent tab, `terminal` or `Ghostty`, then press Enter.
3. Move between panes with `Alt+h/j/k/l` (or `Ctrl-w h/j/k/l`).
4. Resize with `Alt+Shift+h/j/k/l` (5% a step), or equalize with `Ctrl-w =`.
5. Close a pane with `Ctrl-w q`. Leave tiling with `:only`.

## Keys

Pane keys work in normal mode with trusted key events only. `Ctrl-w` waits for the next key, and which-key shows the choices.

| Key | Action |
| --- | --- |
| `<leader>v` / `Ctrl-w v` | split right (opens the picker) |
| `<leader>s` / `Ctrl-w s` | split below (opens the picker) |
| `<leader>w` | start the `Ctrl-w` pane keys |
| `<leader>t` | terminal (default position) |
| `<leader>T` | terminal in a tab |
| `<leader>?` | this help |
| `Ctrl-w h/j/k/l` | focus left / down / up / right |
| `Ctrl-w w` / `Ctrl-w W` | next / previous pane |
| `Ctrl-w H/J/K/L` | move the pane left / down / up / right |
| `Ctrl-w o` | zoom the pane (toggle) |
| `Ctrl-w =` | equalize panes |
| `Ctrl-w q` | close the pane |
| `Alt+h/j/k/l` | focus the neighbouring pane, then the sidebar, then Ghostty at the browser edge |
| `Alt+Shift+h/j/k/l` | resize the focused split by 5% |
| `Alt+x` | floating terminal |
| `Alt+b` | terminal at the bottom |
| `Alt+s` | terminal at the side |

Keys for the `<leader>` and `Ctrl-w` tables can be remapped in `:settings`.

## Ex commands

| Command | Action |
| --- | --- |
| `:vsplit [url\|terminal\|start]` | split side by side |
| `:split [url\|terminal\|start]` | split stacked |
| `:unsplit` | collapse back to one pane (same as :only) |
| `:only` | close all tiling (the tabs stay open) |
| `:layout save <name>` | save the current tree |
| `:layout load <name>` | load a saved tree |
| `:help [topic]` | open help (`:help tiling` for this page) |

`:vsplit` and `:split` follow vim: `:vsplit` puts the panes side by side and `:split` stacks them.

## Terminal panes and nvim

- `terminal` in the picker (or `:vsplit terminal`) opens an in-browser xterm pane.
- `Ghostty` in the picker tiles a Ghostty window beside the browser. This needs macOS Accessibility for `nixfox-tile`. Without it, NIXFOX opens an xterm split instead.
- `Alt+h/j/k/l` past the browser edge focuses the Ghostty window.
- Inside an xterm pane running nvim, `Alt+h/j/k/l` belongs to nvim. The nixvim `nixfox-term` module reports nvim's mode and hands focus back to the browser when nvim is at its own edge. Only the alternate screen with this terminal's random token is trusted, so `cat` or `ssh` output cannot steer focus.

## Recipes

### Browser and nvim side by side

1. Press `<leader>v`, type `terminal`, then Enter.
2. Run `nvim` in the pane.
3. Move between nvim windows with `Alt+h/l`. At nvim's edge, focus goes to the browser pane.
4. With a Ghostty pane instead, choose `Ghostty` in the picker (needs Accessibility).

### Three-pane research layout

1. Open the main article, then press `<leader>v` and pick a second page.
2. Press `Ctrl-w l`, then `<leader>s` and pick `terminal` for notes.
3. Press `Ctrl-w =` to equalize, and `Ctrl-w o` to zoom one pane while reading.

### Save and restore a layout

1. Arrange the panes, then run `:layout save research`.
2. Later, run `:layout load research`.
3. `:only` leaves tiling without closing tabs.

## Limits and troubleshooting

- Layouts are not restored after a Firefox restart. Run `:layout load <name>`.
- Panes are real tabs. Closing a tab removes its pane. A tab outside the tree suspends tiling until you select a tiled tab again.
- Fullscreen video suspends tiling until fullscreen ends.
- Keys do nothing: they need a trusted key press in normal mode, and not inside a text field.
- `Alt+h/j/k/l` does nothing in a terminal pane: nvim owns the keys there. Press `Esc` and use `Ctrl-w h/j/k/l` in nvim, or move to the browser edge.
- Ghostty will not tile: allow `nixfox-tile` in System Settings, Privacy and Security, Accessibility. Until then NIXFOX opens an xterm split.
- A split looks off after a resize: `Ctrl-w =` equalizes.
