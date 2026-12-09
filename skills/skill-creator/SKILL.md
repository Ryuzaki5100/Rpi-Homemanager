---
name: skill-creator
description: Interactive wizard that creates portable agent skills — the kind loaded by OpenCode, Claude Code, or any harness that reads SKILL.md. Gathers the skill name, description, and behavior, chooses a file topology (single-file, router+guide, or router+references), then generates a context-efficient SKILL.md router with on-demand supporting Markdown files and validates the result. Use when the user asks to create, scaffold, or design a new skill, or to convert an existing prompt/checklist into a skill.
---

# skill-creator

Create portable agent skills that are **lean at load time and deep on demand**. Every skill you
generate is a *router*: a short `SKILL.md` that is always loaded, plus supporting Markdown and
assets that the agent reads only when the task needs them. This keeps context small while
keeping the agent's understanding of *what to read, and when* high.

## Step 0 — Read the authoring guide first (mandatory)

Before generating anything, read `GUIDE.md` from this skill's base directory:

```
read <skill-base-dir>/GUIDE.md
```

It contains the full router-pattern spec, the topology decision matrix, the exact templates, the
context-budget rules, worked examples, and the validation checklist. The rules below are inlined
so a skipped reference degrades gracefully — but the templates and examples are only in `GUIDE.md`.

## Core rules (always apply)

1. **Frontmatter is required.** Every `SKILL.md` starts with YAML frontmatter containing `name`
   and `description`. `name` must match its directory: `^[a-z0-9]+(-[a-z0-9]+)*$`, 1–64 chars,
   no leading/trailing or consecutive hyphens. `description` is 1–1024 chars and must be specific
   enough that the agent knows exactly when to load the skill (name the triggers, not just the topic).
2. **`SKILL.md` is a router, not a knowledge dump.** It contains only what is needed on *every*
   invocation: frontmatter, when-to-use, the non-negotiable core rules, a **Files & routing**
   table, the ordered workflow, and the tool list. Target ≤ ~150–200 lines. Push depth into
   supporting files.
3. **Route explicitly.** If any supporting file exists, `SKILL.md` must contain a mandatory
   `Step 0: read <file>` instruction and a **Files & routing** table mapping
   `| When you need to… | Read | Purpose |`. The agent only reads supporting files when directed,
   so an unlisted file is an unread file.
4. **One concern per file.** `GUIDE.md` = the primary playbook/reference. `references/<topic>.md`
   = one focused deep-dive each. Never duplicate content between `SKILL.md` and a supporting file,
   or between two supporting files — duplication bloats context and drifts out of sync.
5. **Graceful degradation.** Inline the 5–10 rules that must hold on *every* run (so skipping a
   reference never produces a wrong result). Anything that is merely "better with detail" goes to
   a supporting file.
6. **Paths are relative to the skill directory** (e.g. `GUIDE.md`, `references/api.md`,
   `scripts/run.sh`). Never hardcode absolute paths. Use lower-kebab filenames.
7. **Non-Markdown assets** go in named subdirectories: `scripts/`, `templates/`, `assets/`.
8. **`SKILL.md` must be spelled in all caps** and live at `<skill-dir>/SKILL.md`.
9. **One common tree, every harness.** Skills live in `~/dotfiles/skills/<name>/` and are
   deployed to OpenCode (`~/.config/opencode/skills/`) *and* Claude Code (`~/.claude/skills/`)
   from that single source. Default to the common tree; write into a harness-specific location
   only when the user explicitly names one. Keep `SKILL.md` harness-neutral: no
   `~/.config/opencode` paths in the body, no harness-only tool names as hard requirements
   (say "ask the user", not `question`). Harness-specific keys go under `metadata`.

## Files & routing

| When you need to… | Read | Purpose |
|---|---|---|
| Gather requirements and pick a file topology | `GUIDE.md` §1–2 | Intake questions, topology matrix |
| Write the frontmatter and the router body | `GUIDE.md` §3 | Frontmatter rules + `SKILL.md` template |
| Decide what stays inline vs. what moves out | `GUIDE.md` §4 | Context-budget rules |
| Write a routing table / on-demand references | `GUIDE.md` §5 | Routing-table template + reference conventions |
| Package scripts/templates/assets | `GUIDE.md` §6 | Non-Markdown assets |
| Validate the finished skill | `GUIDE.md` §7 | Validation checklist |
| See a full worked example | `GUIDE.md` §8 | Worked example (router + guide + reference) |

## Workflow

### 1. Gather requirements
Ask (using the `question` tool when interactive, otherwise infer and propose defaults):
- **Skill name** — lowercase kebab-case per rule 1.
- **Description** — triggers + behavior, ≤1024 chars.
- **What it accomplishes** — the core behavior, in one or two sentences.
- **Inputs and outputs** — what the user provides, what the skill produces.
- **Mode** — plan-first (ask questions) vs. autonomous execution.
- **Tools** — which capabilities it needs (read / write / edit / shell / glob / grep / web /
  ask-the-user). Name capabilities, not harness tool IDs.
- **Harness** — default **common** (`~/dotfiles/skills/<name>/`, deployed everywhere). Only ask
  if the user hinted at one harness; otherwise take common.

If the request is vague, ask 2–3 clarifying questions before proceeding.

### 2. Choose a topology
Pick the smallest topology that fits (details in `GUIDE.md` §2):
- **single** — one `SKILL.md` only. For short, self-contained tasks.
- **router+guide** — `SKILL.md` + `GUIDE.md`. For one deep playbook/reference.
- **router+references** — `SKILL.md` + `GUIDE.md` + `references/<topic>.md` (+ `scripts/`,
  `templates/`, `assets/` when needed). For multi-domain skills.

### 3. Build the routing map
Before writing files, list every file and, for each, the exact condition that makes the agent read
it. This becomes the **Files & routing** table in `SKILL.md` (§5).

### 4. Author the files
Write `SKILL.md` first using the §3 template, then each supporting file using the conventions in
§5–6. Keep every file within its budget; move overflow into a new focused reference rather than
growing `SKILL.md`.

### 5. Validate
Run the §7 checklist: name matches directory, frontmatter parses, description within range, a
routing table is present and lists **every** supporting file, no orphan or duplicated files,
relative paths only, and `SKILL.md` within its line budget.

## Output location and deployment

Skills are **shared, not per-harness**. One tree, two (or more) deployments:

```
~/dotfiles/skills/<skill-name>/          ← the only source of truth; edit here
        │
        ├── home-manager  →  ~/.config/opencode/skills/<skill-name>/   (OpenCode)
        └────────────────→  ~/.claude/skills/<skill-name>/            (Claude Code)
```

- Write to `~/dotfiles/skills/<skill-name>/` (create the directory first). This is the default;
  only write elsewhere if the user names a specific harness or location.
- The whole directory is deployed recursively, so `GUIDE.md`, `references/`, `scripts/` and
  `templates/` ship alongside `SKILL.md`. Scripts keep their executable bit.
- Deploy with `home-manager switch` in `~/dotfiles/`. There is no per-harness copy step and no
  second edit: never write into `~/.config/opencode/skills/` or `~/.claude/skills/` directly —
  those are symlinks into the Nix store and your edits will vanish.
- Keep the body harness-neutral (rule 9). If a step truly needs one harness, say so in a
  reference, not in the router.
- Tell the user the created path and the deploy command when done.

## Tools

Ask the user (interactive intake), read (this `GUIDE.md` + existing skills for reference),
write/edit (author files), shell (create directories, run validation), glob/grep (inspect
existing skills to match conventions).
