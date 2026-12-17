# /orchestrate slash command for OpenCode.
#
# The orchestrate skill itself (skills/orchestrate/SKILL.md) is deployed to both
# harnesses by opencode.nix and claude-code.nix. Claude Code exposes a skill
# directly as /orchestrate; OpenCode only turns commands into slash commands, so
# it gets this thin wrapper that asks the model to load the orchestrate skill.
{ ... }:

{
  programs.opencode.commands.orchestrate =
    builtins.readFile ../../skills/orchestrate/commands/orchestrate.md;
}
