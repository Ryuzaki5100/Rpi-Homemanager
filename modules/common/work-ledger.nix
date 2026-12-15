# work-ledger slash commands, shared by OpenCode and Claude Code.
#
# One source: skills/work-ledger/commands/work-*.md. Each file becomes a
# `/work-<verb>` command in both harnesses (the skill itself is deployed from
# skills/ by opencode.nix and claude-code.nix). The commands are thin prompts
# that call `node tools/work/work.mjs`; they are safe in repos without a ledger
# (they tell the agent to stop and say the ledger is not attached).
{ lib, ... }:

let
  commandsDir = ../../skills/work-ledger/commands;
  files = builtins.attrNames (builtins.readDir commandsDir);
  markdown = builtins.filter (f: lib.hasSuffix ".md" f) files;
  commands = lib.listToAttrs (
    map (f: {
      name = lib.removeSuffix ".md" f;
      value = builtins.readFile (commandsDir + "/${f}");
    }) markdown
  );
in
{
  programs.opencode.commands = commands;
  programs.claude-code.commands = commands;
}
