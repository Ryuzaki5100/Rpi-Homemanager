# Machine-wide Claude Code context. Deliberately short: project rules live in
# each project's CLAUDE.md, and pro-dev rules live in the pro-dev agent file,
# which only loads when a session is started with `ccp`.
#
# - Personal skills: one tree in dotfiles/skills, deployed to ~/.claude/skills/<name>/SKILL.md
#   and ~/.config/opencode/skills/<name>/SKILL.md (same content, both harnesses)
# - Pro-dev workflow: `ccp` (orchestrator), or `prodev gui on` in a repository
#   for the desktop app. Otherwise sessions run in normal mode.
