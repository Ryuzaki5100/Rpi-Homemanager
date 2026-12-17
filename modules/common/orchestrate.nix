# /orchestrate: the 10-80-10 loop.
#
# The orchestrate skill itself (skills/orchestrate/SKILL.md) is deployed to both
# harnesses by opencode.nix and claude-code.nix. Claude Code exposes a skill
# directly as /orchestrate; OpenCode only turns commands into slash commands, so
# it gets this thin wrapper that asks the model to load the orchestrate skill.
#
# The loop's worker tiers are user-level Claude Code agents with fixed models
# (Opus orchestrates and reviews, Sonnet builds, Haiku searches and does chores).
# They live in skills/orchestrate/agents/*.md and are only used by /orchestrate;
# a project's own .claude/agents with the same names still wins. The exception is
# Explore.md, which replaces the built-in Explore agent in every session, so bulk reads,
# git history and big-repo lookups run on Haiku instead of the session model.
{ lib, ... }:

let
  agentsDir = ../../skills/orchestrate/agents;
  agentFiles = lib.filterAttrs (name: type: type == "regular" && lib.hasSuffix ".md" name) (
    builtins.readDir agentsDir
  );
in
{
  programs.opencode.commands.orchestrate =
    builtins.readFile ../../skills/orchestrate/commands/orchestrate.md;

  programs.claude-code.agents = lib.mapAttrs' (
    file: _: lib.nameValuePair (lib.removeSuffix ".md" file) (builtins.readFile (agentsDir + "/${file}"))
  ) agentFiles;
}
