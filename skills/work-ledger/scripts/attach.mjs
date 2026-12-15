#!/usr/bin/env node
// Attach the work ledger to a git repository, idempotently.
//
//   node attach.mjs --repo <path> --dry-run [--config-file ledger.json] [--state-push]
//   node attach.mjs --repo <path> [--force] [--no-commands] [--no-hooks] [--no-agents]
//
// Existing files are preserved where possible: Claude settings and hooks are merged, the
// AGENTS.md section between the work-ledger markers is replaced, the state branch is never reset.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const skillDir = path.resolve(here, '..');
const templates = path.join(skillDir, 'templates');
const commandsDir = path.join(skillDir, 'commands');

function parseArgs(argv) {
	const pos = [];
	const opts = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a.startsWith('--')) {
			const k = a.slice(2);
			const n = argv[i + 1];
			if (n !== undefined && !n.startsWith('--')) {
				opts[k] = n;
				i++;
			} else opts[k] = true;
		} else pos.push(a);
	}
	return { pos, opts };
}

function sh(cmd, args, opts = {}) {
	const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
	if (r.status !== 0 && !opts.allowFail) {
		throw new Error(`${cmd} ${args.join(' ')} failed: ${(r.stderr || r.stdout || '').trim()}`);
	}
	return { ok: r.status === 0, stdout: (r.stdout || '').trimEnd(), stderr: (r.stderr || '').trimEnd() };
}

function findRepoRoot(start) {
	let d = path.resolve(start || process.cwd());
	while (true) {
		if (fs.existsSync(path.join(d, '.git'))) return d;
		const p = path.dirname(d);
		if (p === d) throw new Error(`attach: not inside a git repository (${start || process.cwd()})`);
		d = p;
	}
}

const { opts } = parseArgs(process.argv.slice(2));
const dry = opts['dry-run'] === true;
const force = opts.force === true;
const repo = findRepoRoot(opts.repo && opts.repo !== true ? opts.repo : process.cwd());
const realRepo = (() => {
	try {
		return fs.realpathSync(repo);
	} catch {
		return repo;
	}
})();

const actions = [];
function plan(rel, content, description) {
	const full = path.join(repo, rel);
	const before = fs.existsSync(full) ? fs.readFileSync(full, 'utf8') : null;
	const changed = before !== content;
	actions.push({ rel, content, changed, description, before });
	return changed;
}

// 1. CLI + README
plan('tools/work/work.mjs', fs.readFileSync(path.join(here, 'work.mjs'), 'utf8'), 'vendored ledger CLI (zero dependencies)');
plan(
	'tools/work/README.md',
	`# tools/work — repository work ledger

State lives on the orphan branch \`work/state\` (control worktree outside the checkout); never merge it.
Driven by \`node tools/work/work.mjs <command>\` — see \`help\` for the full list.

Daily commands: \`/work-next\` (start/resume), \`/work-wrap\` (checkpoint/end), \`/work-later <thing>\`,
\`/work-queue\`, \`/work-interrupt <thing>\`, \`/work-usage [today|24h|7d|all]\`, \`/work-attach\`.

In a worktree that does not contain this file yet:
\`CLI="$(git rev-parse --show-toplevel)/tools/work/work.mjs"; [ -f "$CLI" ] || CLI="$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/tools/work/work.mjs"; node "$CLI" next --brief\`

Protocol: the \`work-ledger\` skill (\`references/protocol.md\`, \`multi-model.md\`, \`adapters.md\`).
`,
	'ledger usage note',
);

// 1b. project-local skill copy (Claude Code reads .claude/skills; OpenCode reads it as compatibility)
plan('.claude/skills/work-ledger/SKILL.md', fs.readFileSync(path.join(skillDir, 'SKILL.md'), 'utf8'), 'work-ledger skill (project copy)');
const refsDir = path.join(skillDir, 'references');
if (fs.existsSync(refsDir)) {
	for (const f of fs.readdirSync(refsDir).filter((f) => f.endsWith('.md')).sort()) {
		plan(`.claude/skills/work-ledger/references/${f}`, fs.readFileSync(path.join(refsDir, f), 'utf8'), 'work-ledger skill reference');
	}
}

// 2. slash commands for both harnesses
if (opts['no-commands'] !== true) {
	for (const f of fs.readdirSync(commandsDir).filter((f) => f.endsWith('.md')).sort()) {
		const body = fs.readFileSync(path.join(commandsDir, f), 'utf8');
		plan(`.claude/commands/${f}`, body, 'Claude Code project command');
		plan(`.opencode/commands/${f}`, body, 'OpenCode project command');
	}
}

// 3. OpenCode plugin
if (opts['no-hooks'] !== true) {
	plan('.opencode/plugins/work-ledger.ts', fs.readFileSync(path.join(templates, 'opencode', 'work-ledger.ts'), 'utf8'), 'OpenCode session-start brief plugin');
}

// 4. Claude settings.json hooks (merge)
if (opts['no-hooks'] !== true) {
	const full = path.join(repo, '.claude/settings.json');
	let existing = {};
	if (fs.existsSync(full)) {
		try {
			existing = JSON.parse(fs.readFileSync(full, 'utf8'));
		} catch (e) {
			throw new Error(`attach: .claude/settings.json is not valid JSON: ${e.message}`);
		}
	}
	const tmpl = JSON.parse(fs.readFileSync(path.join(templates, 'claude', 'settings.hooks.json'), 'utf8'));
	const merged = JSON.parse(JSON.stringify(existing));
	merged.hooks = merged.hooks || {};
	for (const [event, groups] of Object.entries(tmpl.hooks)) {
		const cur = Array.isArray(merged.hooks[event]) ? merged.hooks[event] : [];
		for (const g of groups) {
			// replace any previous group of ours for this event (keeps other user hooks untouched)
			const filtered = cur.filter((x) => !(x.hooks || []).some((h) => String(h.command || '').includes('tools/work/work.mjs') && String(h.command || '').includes('hook claude')));
			cur.length = 0;
			cur.push(...filtered, g);
		}
		merged.hooks[event] = cur;
	}
	merged.permissions = merged.permissions || {};
	merged.permissions.allow = Array.isArray(merged.permissions.allow) ? merged.permissions.allow : [];
	const allow = 'Bash(node tools/work/work.mjs:*)';
	if (!merged.permissions.allow.includes(allow)) merged.permissions.allow.push(allow);
	plan('.claude/settings.json', JSON.stringify(merged, null, 2) + '\n', 'Claude Code hooks (SessionStart, Stop) + permission allow, merged');
}

// 5. AGENTS.md section
if (opts['no-agents'] !== true) {
	const section = fs.readFileSync(path.join(templates, 'AGENTS.section.md'), 'utf8').trimEnd();
	const full = path.join(repo, 'AGENTS.md');
	let next;
	if (fs.existsSync(full)) {
		const cur = fs.readFileSync(full, 'utf8');
		const re = /<!-- work-ledger:start -->[\s\S]*?<!-- work-ledger:end -->/;
		if (re.test(cur)) next = cur.replace(re, section);
		else next = cur.trimEnd() + '\n\n' + section + '\n';
	} else {
		next = '# Agent contract\n\n' + section + '\n';
	}
	plan('AGENTS.md', next, 'work-ledger session protocol section');
}

// report the plan
console.log(`attach work-ledger → ${realRepo}${dry ? ' (dry run)' : ''}`);
const toWrite = actions.filter((a) => a.changed);
const unchanged = actions.filter((a) => !a.changed);
for (const a of toWrite) console.log(`  ${a.before === null ? 'create' : 'update'}  ${a.rel}  (${a.description})`);
for (const a of unchanged) console.log(`  same    ${a.rel}`);
console.log('  state   work/state orphan branch + control worktree ~/.worktrees/control/<repo>-<hash>/state');
if (opts.statePush === true) console.log('  state   state_push enabled (work/state will be pushed to origin)');

if (dry) {
	console.log('\nDry run: nothing written. Re-run without --dry-run to apply.');
	process.exit(0);
}

// apply
for (const a of toWrite) {
	const full = path.join(repo, a.rel);
	fs.mkdirSync(path.dirname(full), { recursive: true });
	fs.writeFileSync(full, a.content, { mode: a.rel === 'tools/work/work.mjs' ? 0o755 : 0o644 });
}
if (toWrite.length) fs.chmodSync(path.join(repo, 'tools/work/work.mjs'), 0o755);
console.log(`wrote ${toWrite.length} file(s)`);

// bootstrap state
let configFile = opts['config-file'] && opts['config-file'] !== true ? path.resolve(opts['config-file']) : null;
let tmpCfg = null;
const wantConfig = configFile || opts.statePush === true;
if (wantConfig) {
	let cfg = {};
	if (configFile) cfg = JSON.parse(fs.readFileSync(configFile, 'utf8'));
	if (opts.statePush === true) cfg = { ...cfg, state_push: true };
	tmpCfg = path.join(os.tmpdir(), `work-ledger-attach-${process.pid}.json`);
	fs.writeFileSync(tmpCfg, JSON.stringify(cfg));
	configFile = tmpCfg;
}
const args = [path.join(realRepo, 'tools/work/work.mjs'), '_bootstrap', '--repo', realRepo];
if (configFile) args.push('--config-file', configFile);
if (opts.control) args.push('--control', opts.control);
const boot = sh(process.execPath, args, { allowFail: true });
if (tmpCfg) {
	try {
		fs.unlinkSync(tmpCfg);
	} catch {}
}
if (boot.stdout) console.log(boot.stdout);
if (!boot.ok) {
	console.error(boot.stderr || 'attach: state bootstrap failed');
	process.exit(1);
}
console.log('\nattached. Open a new session and run /work-next. Commit tools/work, commands, plugin, settings and AGENTS.md on a branch; work/state stays separate.');
