#!/usr/bin/env node
// work-ledger: repository-tracked task, handoff and usage ledger for Claude Code and OpenCode.
// Zero dependencies. State lives on the orphan branch `work/state`, checked out in a control
// worktree kept outside the code checkout. Every mutation is a small commit.
//
// Run `node tools/work/work.mjs help` for the command list.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn, spawnSync, execFileSync } from 'node:child_process';

const VERSION = '1.0.0';
const STATE_BRANCH = 'work/state';
const STATUSES = ['backlog', 'next', 'doing', 'paused', 'blocked', 'review', 'merge-ready', 'done', 'dropped'];
const PRIORITIES = ['p0', 'p1', 'p2'];
const TERMINAL_DISPATCH = new Set(['done', 'failed', 'timeout', 'cancelled']);

// ---------------------------------------------------------------------------------------------
// small utilities

const nowIso = () => new Date().toISOString();
const expandHome = (p) => (p && p.startsWith('~/') ? path.join(os.homedir(), p.slice(2)) : p);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const short = (s, n = 60) => {
	const t = String(s ?? '').replace(/\s+/g, ' ').trim();
	return t.length > n ? t.slice(0, n - 1) + '…' : t;
};
const slugify = (s) =>
	String(s ?? '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-+|-+$/g, '')
		.slice(0, 40) || 'task';

function parseArgs(argv) {
	const pos = [];
	const opts = {};
	for (let i = 0; i < argv.length; i++) {
		const a = argv[i];
		if (a.startsWith('--')) {
			const eq = a.indexOf('=');
			let k, v;
			if (eq >= 0) {
				k = a.slice(2, eq);
				v = a.slice(eq + 1);
			} else {
				k = a.slice(2);
				const n = argv[i + 1];
				if (n !== undefined && !n.startsWith('--')) {
					v = n;
					i++;
				} else v = true;
			}
			if (k in opts) opts[k] = Array.isArray(opts[k]) ? [...opts[k], v] : [opts[k], v];
			else opts[k] = v;
		} else pos.push(a);
	}
	return { pos, opts };
}

function readStdin() {
	try {
		if (process.stdin.isTTY) return '';
		return fs.readFileSync(0, 'utf8');
	} catch {
		return '';
	}
}

function readJson(p, fallback) {
	try {
		return JSON.parse(fs.readFileSync(p, 'utf8'));
	} catch {
		return fallback;
	}
}

function writeJson(p, obj) {
	fs.mkdirSync(path.dirname(p), { recursive: true });
	fs.writeFileSync(p, JSON.stringify(obj, null, 2) + '\n');
}

function findRepoRoot(start = process.cwd()) {
	let d = path.resolve(start);
	while (true) {
		if (fs.existsSync(path.join(d, '.git'))) return d;
		const parent = path.dirname(d);
		if (parent === d) throw new Error(`work: not inside a git repository (started at ${start})`);
		d = parent;
	}
}

function gitRun(cwd, args, opts = {}) {
	const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(opts.env || {}) };
	const r = spawnSync('git', args, { cwd, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
	const out = (r.stdout ?? '').trimEnd();
	const err = (r.stderr ?? '').trimEnd();
	if (r.status !== 0 && !opts.allowFail) {
		throw new Error(`git ${args.join(' ')} failed in ${cwd}${err ? `: ${err}` : ''}`);
	}
	return { ok: r.status === 0, stdout: out, stderr: err };
}

const git = (cwd, args, opts = {}) => gitRun(cwd, args, opts).stdout;
const gitTry = (cwd, args) => gitRun(cwd, args, { allowFail: true });

function gitCommonDir(repo) {
	return git(repo, ['rev-parse', '--path-format=absolute', '--git-common-dir']);
}

function defaultControlDir(repo, remoteName) {
	const common = gitCommonDir(repo);
	const remote = remoteName || gitTry(repo, ['remote', 'get-url', 'origin']).stdout.trim();
	let name = remote ? path.basename(remote).replace(/\.git$/, '') : path.basename(repo);
	if (!name) name = 'repo';
	const hash = crypto.createHash('sha1').update(common).digest('hex').slice(0, 8);
	return path.join(os.homedir(), '.worktrees', 'control', `${name}-${hash}`, 'state');
}

function controlDirFor(repo) {
	const cfg = gitTry(repo, ['config', '--get', 'work.ledger.control']).stdout.trim();
	return cfg ? expandHome(cfg) : defaultControlDir(repo);
}

const logsDirFor = (ctl) => path.join(path.dirname(ctl), 'logs');

// ---------------------------------------------------------------------------------------------
// state branch + lock

function branchExists(repo, ref) {
	return gitTry(repo, ['show-ref', '--verify', '--quiet', ref]).ok;
}

function ensureState(repo, { create = false, controlDir = null } = {}) {
	let ctl = controlDir ? expandHome(controlDir) : controlDirFor(repo);
	if (fs.existsSync(path.join(ctl, 'ledger.json'))) return ctl;
	if (fs.existsSync(ctl) && fs.readdirSync(ctl).length > 0) {
		if (fs.existsSync(path.join(ctl, 'ledger.json'))) return ctl;
		throw new Error(`work: control directory ${ctl} exists but has no ledger.json`);
	}
	if (!branchExists(repo, `refs/heads/${STATE_BRANCH}`)) {
		const fetched = gitTry(repo, ['fetch', '--quiet', 'origin', `${STATE_BRANCH}:refs/heads/${STATE_BRANCH}`]);
		if (!fetched.ok && !create) {
			throw new Error('work: no state branch yet. Run the work-ledger attach for this repository first.');
		}
		if (!branchExists(repo, `refs/heads/${STATE_BRANCH}`)) {
			if (!create) throw new Error('work: no state branch yet. Run the work-ledger attach for this repository first.');
			const tree = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
			let commit;
			try {
				commit = execFileSync('git', ['commit-tree', tree, '-m', 'work: initialise state branch'], {
					cwd: repo,
					encoding: 'utf8',
					env: {
						...process.env,
						GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'work-ledger',
						GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'work-ledger@localhost',
						GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'work-ledger',
						GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'work-ledger@localhost',
					},
				}).trim();
			} catch (e) {
				throw new Error(`work: could not create state branch: ${e.message}`);
			}
			git(repo, ['update-ref', `refs/heads/${STATE_BRANCH}`, commit]);
		}
	}
	fs.mkdirSync(path.dirname(ctl), { recursive: true });
	if (fs.existsSync(ctl)) {
		// empty leftover directory
		fs.rmdirSync(ctl);
	}
	git(repo, ['config', 'work.ledger.control', ctl]);
	git(repo, ['worktree', 'add', ctl, STATE_BRANCH]);
	return ctl;
}

function withLock(ctl, fn) {
	const lock = path.join(path.dirname(ctl), '.lock');
	fs.mkdirSync(path.dirname(lock), { recursive: true });
	let held = false;
	for (let i = 0; i < 300; i++) {
		try {
			fs.mkdirSync(lock);
			held = true;
			break;
		} catch (e) {
			if (e.code !== 'EEXIST') throw e;
			try {
				const st = fs.statSync(lock);
				if (Date.now() - st.mtimeMs > 120000) fs.rmdirSync(lock);
			} catch {}
			sleep(100);
		}
	}
	if (!held) throw new Error('work: ledger is locked by another process (stale lock? remove ' + lock + ')');
	try {
		return fn();
	} finally {
		try {
			fs.rmSync(lock, { recursive: true, force: true });
		} catch {}
	}
}

function readState(ctl) {
	const ledger = readJson(path.join(ctl, 'ledger.json'));
	if (!ledger) throw new Error(`work: ledger.json missing in ${ctl}`);
	const tasks = {};
	const tdir = path.join(ctl, 'tasks');
	if (fs.existsSync(tdir)) {
		for (const f of fs.readdirSync(tdir).filter((f) => f.endsWith('.json')).sort()) {
			const t = readJson(path.join(tdir, f));
			if (t?.id) tasks[t.id] = t;
		}
	}
	const dispatches = {};
	const ddir = path.join(ctl, 'dispatches');
	if (fs.existsSync(ddir)) {
		for (const f of fs.readdirSync(ddir).filter((f) => f.endsWith('.json')).sort()) {
			const d = readJson(path.join(ddir, f));
			if (d?.id) dispatches[d.id] = d;
		}
	}
	return { ledger, tasks, dispatches, ctl };
}

function renderNow(state) {
	const { ledger, tasks, dispatches } = state;
	const list = Object.values(tasks);
	const by = (s) => list.filter((t) => t.status === s).sort((a, b) => (a.priority || 'p2').localeCompare(b.priority || 'p2') || a.id.localeCompare(b.id));
	const lines = [];
	lines.push('# Work ledger — NOW', '');
	lines.push(`Generated: ${nowIso()} · repo: ${ledger.repo || '?'} · default base: ${ledger.default_base || '?'}`);
	lines.push('', '> Generated from the work/state branch. Do not edit by hand. Run `work next --brief` or `/work-next`.', '');
	const section = (title, items, fmt) => {
		if (!items.length) return;
		lines.push(`## ${title}`, '');
		for (const it of items) lines.push(fmt(it));
		lines.push('');
	};
	section('Blocked on owner', list.filter((t) => t.status === 'blocked' && t.blocked?.on === 'owner'), (t) => `- **${t.id}** ${t.title} — ${t.blocked?.question || 'question'}`);
	section('Active', by('doing'), (t) => `- **${t.id}** ${t.title} · ${t.priority} · branch \`${t.branch || '—'}\` — next: ${t.resume?.next_step || '—'}`);
	section('Paused', by('paused'), (t) => `- **${t.id}** ${t.title} · ${t.priority} · branch \`${t.branch || '—'}\` — next: ${t.resume?.next_step || '—'}`);
	section('Pending handoffs', list.filter((t) => t.handoff?.status === 'pending'), (t) => `- **${t.id}** ${t.title} — ${t.handoff.tier} → ${t.handoff.to}/${t.handoff.model || 'auto'} (step ${t.handoff.step || '—'})`);
	section('Running dispatches', Object.values(dispatches).filter((d) => !TERMINAL_DISPATCH.has(d.status)), (d) => `- **${d.id}** ${d.task} ${d.step || ''} · ${d.harness}/${d.model || 'auto'} · ${d.status} since ${d.started || d.created || '—'}`);
	section('Ready', by('next'), (t) => `- **${t.id}** ${t.title} · ${t.priority} · base \`${t.base || ledger.default_base}\` · gate ${t.gate || 'code'}${t.depends_on?.length ? ` · depends ${t.depends_on.join(', ')}` : ''}`);
	section('Review', by('review'), (t) => `- **${t.id}** ${t.title} — ${t.resume?.next_step || 'review'}`);
	section('Merge-ready', by('merge-ready'), (t) => `- **${t.id}** ${t.title} → ${t.merge?.into || '?'}`);
	section('Backlog', by('backlog').concat(by('blocked').filter((t) => t.blocked?.on !== 'owner')), (t) => `- **${t.id}** ${t.title} · ${t.priority}${t.blocked ? ` · blocked on ${t.blocked.on}` : ''}`);
	return lines.join('\n') + '\n';
}

function persistState(state, message) {
	const { ctl } = state;
	writeJson(path.join(ctl, 'ledger.json'), state.ledger);
	fs.mkdirSync(path.join(ctl, 'tasks'), { recursive: true });
	fs.mkdirSync(path.join(ctl, 'dispatches'), { recursive: true });
	const keepTask = new Set();
	for (const t of Object.values(state.tasks)) {
		keepTask.add(`${t.id}.json`);
		writeJson(path.join(ctl, 'tasks', `${t.id}.json`), t);
	}
	for (const f of fs.readdirSync(path.join(ctl, 'tasks'))) {
		if (f.endsWith('.json') && !keepTask.has(f)) fs.rmSync(path.join(ctl, 'tasks', f));
	}
	for (const d of Object.values(state.dispatches)) writeJson(path.join(ctl, 'dispatches', `${d.id}.json`), d);
	fs.writeFileSync(path.join(ctl, 'NOW.md'), renderNow(state));
	git(ctl, ['add', '-A']);
	if (!gitTry(ctl, ['diff', '--cached', '--quiet']).ok) {
		const env = {
			GIT_AUTHOR_NAME: process.env.GIT_AUTHOR_NAME || 'work-ledger',
			GIT_AUTHOR_EMAIL: process.env.GIT_AUTHOR_EMAIL || 'work-ledger@localhost',
			GIT_COMMITTER_NAME: process.env.GIT_COMMITTER_NAME || 'work-ledger',
			GIT_COMMITTER_EMAIL: process.env.GIT_COMMITTER_EMAIL || 'work-ledger@localhost',
		};
		const r = gitRun(ctl, ['commit', '-q', '-m', message], { allowFail: true, env });
		if (!r.ok) {
			// retry with explicit identity if the repo has no user config
			git(ctl, [
				'-c',
				`user.name=${env.GIT_AUTHOR_NAME}`,
				'-c',
				`user.email=${env.GIT_AUTHOR_EMAIL}`,
				'commit',
				'-q',
				'-m',
				message,
			]);
		}
	}
	if (state.ledger.state_push) {
		gitTry(ctl, ['push', '--quiet', 'origin', `${STATE_BRANCH}:refs/heads/${STATE_BRANCH}`]);
	}
}

function mutate(repo, message, fn) {
	const ctl = ensureState(repo);
	return withLock(ctl, () => {
		const state = readState(ctl);
		const res = fn(state);
		state.ledger.updated_at = nowIso();
		persistState(state, message);
		return res;
	});
}

// ---------------------------------------------------------------------------------------------
// config defaults

const DEFAULT_TIERS = {
	scout: {
		routes: [
			{ harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' },
			{ harness: 'claude', model: 'haiku' },
		],
	},
	chore: {
		routes: [
			{ harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash' },
			{ harness: 'claude', model: 'haiku' },
		],
	},
	code: {
		routes: [
			{ harness: 'opencode', model: 'opencode-go/deepseek-v4.1-flash#max' },
			{ harness: 'claude', model: 'sonnet' },
		],
	},
	review: { routes: [{ harness: 'claude', model: 'sonnet' }], fresh: true },
	critic: { routes: [{ harness: 'claude', model: 'opus' }], needs: ['vision'], fresh: true },
	diagnose: { routes: [{ harness: 'claude', model: 'opus' }] },
	plan: { routes: [{ harness: 'claude', model: 'opus' }] },
};

const DEFAULT_HARNESSES = {
	claude: { command: 'claude' },
	opencode: { command: 'opencode' },
};

const DEFAULT_GATES = {
	code: ['review', 'checks'],
	visual: ['review', 'checks', 'owner-playtest'],
	realism: ['checks', 'critic', 'owner-signoff'],
	docs: ['checks'],
	pr: ['review', 'checks', 'pr'],
};

const DEFAULT_PRICES = {
	claude: [
		{ label: 'Fable 5.2', match: 'fable', in: 8, out: 40 },
		{ label: 'Opus 5.5', match: 'opus', in: 4, out: 20 },
		{ label: 'Sonnet 5.5', match: 'sonnet', in: 2, out: 10 },
		{ label: 'Haiku 5.5', match: 'haiku', in: 0.1, out: 0.5 },
	],
	opencode: [],
};

function defaultLedger(repo, extra = {}) {
	const remote = gitTry(repo, ['remote', 'get-url', 'origin']).stdout.trim();
	const repoName = extra.repo || (remote ? path.basename(remote).replace(/\.git$/, '') : path.basename(repo));
	let base = extra.default_base || 'main';
	if (!gitTry(repo, ['rev-parse', '--verify', '--quiet', base]).ok) {
		for (const b of ['origin/main', 'master', 'origin/master', 'dev/framework']) {
			if (gitTry(repo, ['rev-parse', '--verify', '--quiet', b]).ok) {
				base = b.startsWith('origin/') ? b.slice(7) : b;
				break;
			}
		}
	}
	const now = nowIso();
	return {
		version: 1,
		repo: repoName,
		default_base: base,
		worktree_root: extra.worktree_root || `~/.worktrees/${repoName}`,
		state_push: extra.state_push === true,
		handbook: extra.handbook || null,
		pr_command: extra.pr_command || null,
		harnesses: extra.harnesses || DEFAULT_HARNESSES,
		tiers: extra.tiers || DEFAULT_TIERS,
		gates: extra.gates || DEFAULT_GATES,
		prices: extra.prices || DEFAULT_PRICES,
		dispatch_timeout_min: extra.dispatch_timeout_min || 30,
		counter: { task: 1, dispatch: 1 },
		updated_at: now,
		...Object.fromEntries(Object.entries(extra).filter(([k]) => !['repo', 'default_base', 'worktree_root', 'state_push', 'handbook', 'pr_command', 'harnesses', 'tiers', 'gates', 'prices', 'dispatch_timeout_min'].includes(k))),
	};
}

// ---------------------------------------------------------------------------------------------
// task helpers

function nextTaskId(state) {
	const n = state.ledger.counter?.task || 1;
	state.ledger.counter = { ...(state.ledger.counter || {}), task: n + 1 };
	return `T-${String(n).padStart(4, '0')}`;
}

function nextDispatchId(state) {
	const n = state.ledger.counter?.dispatch || 1;
	state.ledger.counter = { ...(state.ledger.counter || {}), dispatch: n + 1 };
	return `d-${String(n).padStart(4, '0')}`;
}

function actorFrom(opts = {}) {
	const harness = opts.harness || process.env.WORK_HARNESS || (process.env.CLAUDE_PROJECT_DIR || process.env.CLAUDECODE ? 'claude' : null);
	const model = opts.model || process.env.WORK_MODEL || null;
	const session = process.env.WORK_SESSION || process.env.CLAUDE_SESSION_ID || null;
	return { harness, model, session, at: nowIso() };
}

function currentBranch(repo) {
	return gitTry(repo, ['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim() || 'HEAD';
}

function findCurrentTask(state, repo, opts = {}) {
	if (opts.id) return state.tasks[opts.id];
	if (process.env.WORK_TASK_ID && state.tasks[process.env.WORK_TASK_ID]) return state.tasks[process.env.WORK_TASK_ID];
	const branch = currentBranch(repo);
	const byBranch = Object.values(state.tasks).find((t) => t.branch === branch && ['doing', 'paused', 'review'].includes(t.status));
	if (byBranch) return byBranch;
	const doing = Object.values(state.tasks)
		.filter((t) => t.status === 'doing')
		.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')));
	return doing[0] || null;
}

function resolveRoute(ledger, tier, to = null, modelOverride = null) {
	const t = ledger.tiers?.[tier];
	if (!t) return { error: `unknown tier "${tier}" (have: ${Object.keys(ledger.tiers || {}).join(', ')})` };
	const routes = t.routes || [];
	let candidates = routes.filter((r) => !to || r.harness === to);
	if (to && !candidates.length) {
		const have = [...new Set(routes.map((r) => r.harness))];
		return { error: `tier "${tier}" has no route for harness "${to}" (available: ${have.join(', ') || 'none'})` };
	}
	if (!candidates.length) return { error: `tier "${tier}" has no routes` };
	const route = candidates[0];
	return { tier, route: { ...route, model: modelOverride || route.model }, needs: t.needs || [], fresh: !!t.fresh };
}

function checkDeps(state, task) {
	const missing = (task.depends_on || []).filter((d) => state.tasks[d] && state.tasks[d].status !== 'done');
	const unknown = (task.depends_on || []).filter((d) => !state.tasks[d]);
	return { missing, unknown };
}

function briefText(state, repo, opts = {}) {
	const { ledger, tasks, dispatches } = state;
	const harness = opts.harness || null;
	const list = Object.values(tasks);
	const prio = (t) => (t.priority || 'p2') + t.id;
	const lines = [];
	lines.push(`work next · ${ledger.repo || path.basename(repo)} · ${nowIso().slice(0, 10)}`);
	const needs = list.filter((t) => t.status === 'blocked' && t.blocked?.on === 'owner').sort(prio);
	if (needs.length) {
		lines.push('', 'NEEDS YOU');
		for (const t of needs.slice(0, 3)) lines.push(`  ${t.id} ${short(t.title, 48)} — ${short(t.blocked?.question || '', 90)}`);
	}
	const doing = list.filter((t) => t.status === 'doing').sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
	if (doing.length) {
		lines.push('', 'ACTIVE');
		for (const t of doing.slice(0, 3)) lines.push(`  ${t.id} ${short(t.title, 48)} · ${t.priority} · ${t.branch || 'no branch'} — next: ${short(t.resume?.next_step || '—', 80)}`);
	}
	const handoffs = list.filter((t) => t.handoff?.status === 'pending' && (!harness || t.handoff.to === 'any' || t.handoff.to === harness)).sort(prio);
	if (handoffs.length) {
		lines.push('', `PENDING HANDOFFS${harness ? ` → ${harness}` : ''}`);
		for (const t of handoffs.slice(0, 4)) {
			const h = t.handoff;
			lines.push(`  ${t.id} ${short(t.title, 40)} · step ${h.step || '—'} · tier ${h.tier} → ${h.to}/${h.model || 'auto'}${h.brief ? ` — ${short(h.brief, 60)}` : ''}`);
		}
	}
	const running = Object.values(dispatches).filter((d) => !TERMINAL_DISPATCH.has(d.status));
	if (running.length) {
		lines.push('', 'RUNNING');
		for (const d of running.slice(0, 5)) lines.push(`  ${d.id} ${d.task} ${d.step || ''} · ${d.harness}/${d.model || 'auto'} · ${d.status}${d.started ? ` since ${d.started.slice(11, 16)}Z` : ''} — log ${d.log || '—'}`);
	}
	const paused = list.filter((t) => t.status === 'paused').sort((a, b) => String(b.updated).localeCompare(String(a.updated)));
	if (paused.length) {
		lines.push('', 'PAUSED');
		for (const t of paused.slice(0, 4)) lines.push(`  ${t.id} ${short(t.title, 48)} · ${t.branch || 'no branch'} — next: ${short(t.resume?.next_step || '—', 80)}`);
	}
	const ready = list
		.filter((t) => t.status === 'next')
		.sort(prio)
		.filter((t) => {
			const d = checkDeps(state, t);
			return !d.missing.length && !d.unknown.length;
		});
	if (ready.length) {
		lines.push('', 'READY');
		for (const t of ready.slice(0, 4)) {
			const route = resolveRoute(ledger, t.tier || 'code');
			lines.push(`  ${t.id} ${short(t.title, 48)} · ${t.priority} · base ${t.base || ledger.default_base} · gate ${t.gate || 'code'}${route.route ? ` · ${route.route.harness}/${route.route.model}` : ''}`);
		}
	}
	const blockedByTasks = list.filter((t) => t.status === 'blocked' && t.blocked?.on !== 'owner');
	if (blockedByTasks.length) {
		lines.push('', 'BLOCKED');
		for (const t of blockedByTasks.slice(0, 3)) lines.push(`  ${t.id} ${short(t.title, 40)} — on ${t.blocked?.on}${t.blocked?.question ? `: ${short(t.blocked.question, 70)}` : ''}`);
	}
	const review = list.filter((t) => ['review', 'merge-ready'].includes(t.status)).sort(prio);
	if (review.length) {
		lines.push('', 'REVIEW / MERGE');
		for (const t of review.slice(0, 4)) lines.push(`  ${t.id} ${short(t.title, 44)} · ${t.status}${t.merge?.ready ? ` → ${t.merge.into || '?'}` : ''}`);
	}
	const rec = doing[0] || handoffs[0] || paused[0] || ready[0] || review[0] || null;
	lines.push('', rec ? `→ Recommended: ${rec.id} ${short(rec.title, 70)}. Say "continue" or name another task.` : '→ Nothing queued. Add a task with /work-later or `work add`.');
	if (lines.length > 45) return [...lines.slice(0, 44), '… (run /work-queue for the full list)'].join('\n');
	return lines.join('\n');
}

// ---------------------------------------------------------------------------------------------
// usage reporting (Claude Code transcripts + OpenCode stats)

function* walkJsonl(dir) {
	let entries;
	try {
		entries = fs.readdirSync(dir, { withFileTypes: true });
	} catch {
		return;
	}
	for (const e of entries) {
		const full = path.join(dir, e.name);
		if (e.isDirectory()) yield* walkJsonl(full);
		else if (e.name.endsWith('.jsonl')) yield full;
	}
}

function priceLookup(prices, model) {
	for (const p of prices || []) {
		try {
			if (new RegExp(p.match, 'i').test(model)) return p;
		} catch {}
	}
	return null;
}

function claudeUsage(ledger, { cutoffMs = 0, claudeDir = null } = {}) {
	const base = claudeDir || path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');
	const groups = new Map();
	const seen = new Set();
	for (const file of walkJsonl(base)) {
		try {
			if (cutoffMs) {
				const st = fs.statSync(file);
				if (st.mtimeMs < cutoffMs) continue;
			}
		} catch {
			continue;
		}
		let txt;
		try {
			txt = fs.readFileSync(file, 'utf8');
		} catch {
			continue;
		}
		for (const line of txt.split('\n')) {
			if (!line.includes('"assistant"') || !line.includes('usage')) continue;
			let o;
			try {
				o = JSON.parse(line);
			} catch {
				continue;
			}
			if (o.type !== 'assistant' || !o.message?.usage) continue;
			const model = o.message.model || '';
			if (!model || model === '<synthetic>') continue;
			const id = o.message.id ?? o.requestId;
			if (id) {
				if (seen.has(id)) continue;
				seen.add(id);
			}
			const when = Date.parse(o.timestamp ?? '') || 0;
			if (cutoffMs && when && when < cutoffMs) continue;
			const u = o.message.usage;
			const p = priceLookup(ledger.prices?.claude, model);
			const label = p ? p.label : model;
			const g = groups.get(label) || { provider: 'claude', model: label, rawModel: model, activity: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0, costKnown: !!p };
			g.activity++;
			g.input += u.input_tokens ?? 0;
			g.output += u.output_tokens ?? 0;
			g.cacheRead += u.cache_read_input_tokens ?? 0;
			g.cacheWrite += u.cache_creation_input_tokens ?? 0;
			if (p) {
				const pi = p.in / 1e6;
				const c = (u.cache_creation ?? {}).ephemeral_5m_input_tokens ?? 0;
				const c1h = (u.cache_creation ?? {}).ephemeral_1h_input_tokens ?? 0;
				const lump = c + c1h === 0 ? u.cache_creation_input_tokens ?? 0 : 0;
				g.cost += (u.input_tokens ?? 0) * pi + (u.output_tokens ?? 0) * (p.out / 1e6) + (u.cache_read_input_tokens ?? 0) * pi * 0.1 + (c + lump) * pi * 1.25 + c1h * pi * 2;
			}
			groups.set(label, g);
		}
	}
	return [...groups.values()].sort((a, b) => b.cost - a.cost || b.input + b.output - (a.input + a.output));
}

function opencodeUsage(ledger, { window = '24h' } = {}) {
	const cmd = ledger.harnesses?.opencode?.command || 'opencode';
	const args = ['stats', '--json', '--cost', '--models'];
	if (window === 'all') args.push('--all');
	else if (window === '7d') args.push('--days', '7');
	else if (window === 'today') args.push('--days', '0');
	else args.push('--days', '1');
	const r = spawnSync(cmd, args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 20000 });
	if (r.status !== 0 || !r.stdout) return { error: r.stderr ? String(r.stderr).trim().slice(0, 200) : `${cmd} stats failed`, rows: [] };
	let data;
	try {
		data = JSON.parse(r.stdout);
	} catch {
		return { error: `${cmd} stats returned invalid JSON`, rows: [] };
	}
	const rows = (data.models || []).map((m) => {
		const variant = m.model.variant && m.model.variant !== 'default' ? `#${m.model.variant}` : '';
		const full = `${m.model.providerID}/${m.model.id}${variant}`;
		const p = priceLookup(ledger.prices?.opencode, full);
		const tokens = m.tokens || {};
		let cost = typeof m.cost === 'number' && m.cost > 0 ? m.cost : null;
		let costKnown = cost !== null;
		if (!costKnown && p) {
			const pi = p.in / 1e6;
			cost = (tokens.input ?? 0) * pi + ((tokens.output ?? 0) + (tokens.reasoning ?? 0)) * (p.out / 1e6) + ((tokens.cache?.read ?? 0) + (tokens.cache?.write ?? 0)) * pi * 0.1;
			costKnown = true;
		}
		return {
			provider: 'opencode',
			model: full,
			activity: m.steps ?? 0,
			input: tokens.input ?? 0,
			output: (tokens.output ?? 0) + (tokens.reasoning ?? 0),
			cacheRead: tokens.cache?.read ?? 0,
			cacheWrite: tokens.cache?.write ?? 0,
			cost: costKnown ? cost : 0,
			costKnown,
		};
	});
	return { rows, sessions: data.sessions ?? null, prompts: data.prompts ?? null };
}

function fmtTokens(n) {
	if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
	if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
	if (n >= 1e3) return (n / 1e3).toFixed(0) + 'k';
	return String(n || 0);
}

function fmtCost(cost, known) {
	if (!known) return '—';
	if (cost >= 0.01) return '$' + cost.toFixed(2);
	if (cost > 0) return '<$0.01';
	return '$0';
}

function usageReport(state, { window = '24h', claudeDir = null } = {}) {
	const now = Date.now();
	const cutoff = window === 'all' || window === 'today' ? (window === 'today' ? new Date().setHours(0, 0, 0, 0) : 0) : now - (window === '7d' ? 7 : 1) * 86400000;
	const c = claudeUsage(state.ledger, { cutoffMs: cutoff, claudeDir }).map((r) => ({
		...r,
		label: `${r.provider} · ${r.model}`,
	}));
	const o = opencodeUsage(state.ledger, { window: window === 'today' ? 'today' : window });
	const running = Object.values(state.dispatches).filter((d) => !TERMINAL_DISPATCH.has(d.status));
	const rows = [...c, ...o.rows.map((r) => ({ ...r, label: `${r.provider} · ${r.model}` }))];
	const totalCost = rows.reduce((s, r) => s + (r.costKnown ? r.cost : 0), 0);
	const lines = [];
	lines.push(`WORK USAGE · ${window} · this machine (Claude transcripts + OpenCode stats)`);
	if (running.length) {
		lines.push('', 'RUNNING');
		for (const d of running) lines.push(`  ${d.id}  ${d.task} ${d.step || ''}  ${d.harness}/${d.model || 'auto'}  since ${d.started || d.created || '—'}  log ${d.log || '—'}`);
	}
	lines.push('', 'BY MODEL');
	if (!rows.length) lines.push('  (no usage found)');
	const wModel = Math.max(28, ...rows.map((r) => r.label.length + 2));
	for (const r of rows) {
		const share = r.costKnown && totalCost > 0 ? `  ${Math.round((r.cost / totalCost) * 100)}%` : '';
		const act = r.provider === 'claude' ? `${r.activity} turns` : `${r.activity} steps`;
		lines.push(
			`  ${r.label.padEnd(wModel)} ${act.padStart(11)}  in ${fmtTokens(r.input).padStart(6)}  out ${fmtTokens(r.output).padStart(6)}  cache ${fmtTokens(r.cacheRead + r.cacheWrite).padStart(6)}  ${fmtCost(r.cost, r.costKnown).padStart(7)}${share}`,
		);
	}
	if (o.error && !o.rows.length) lines.push(`  (OpenCode usage unavailable: ${o.error})`);
	lines.push('', 'COST IS AN EQUIVALENT (pay-as-you-go list prices), not a bill. Claude plan limits stay authoritative in /usage.');
	return { text: lines.join('\n'), rows, running, opencodeError: o.error || null };
}

// ---------------------------------------------------------------------------------------------
// commands

function cmdNext(repo, opts) {
	const ctl = ensureState(repo);
	const state = readState(ctl);
	const harness = opts.harness === true ? null : opts.harness || null;
	if (opts.json) {
		console.log(JSON.stringify({ brief: briefText(state, repo, { harness }), tasks: Object.values(state.tasks), dispatches: Object.values(state.dispatches) }, null, 2));
	} else {
		console.log(briefText(state, repo, { harness }));
	}
}

function cmdQueue(repo, opts) {
	const ctl = ensureState(repo);
	const state = readState(ctl);
	if (opts.json) {
		console.log(JSON.stringify({ ledger: state.ledger, tasks: Object.values(state.tasks), dispatches: Object.values(state.dispatches) }, null, 2));
		return;
	}
	const { tasks, dispatches, ledger } = state;
	const list = Object.values(tasks);
	console.log(`QUEUE · ${ledger.repo} · ${list.length} tasks`);
	const order = ['doing', 'paused', 'blocked', 'review', 'merge-ready', 'next', 'backlog', 'done', 'dropped'];
	const old = (t) => t.status === 'done' || t.status === 'dropped';
	for (const st of order) {
		const arr = list.filter((t) => t.status === st).sort((a, b) => (a.priority || 'p2').localeCompare(b.priority || 'p2') || a.id.localeCompare(b.id));
		if (!arr.length) continue;
		const show = old(arr[0]) ? arr.slice(0, 3) : arr;
		console.log(`\n${st.toUpperCase()} (${arr.length})`);
		for (const t of show) {
			let extra = '';
			if (st === 'doing' || st === 'paused') extra = ` · ${t.branch || '—'} · next: ${short(t.resume?.next_step || '—', 70)}`;
			else if (st === 'blocked') extra = ` · on ${t.blocked?.on}: ${short(t.blocked?.question || '', 70)}`;
			else if (st === 'review' || st === 'merge-ready') extra = ` · ${t.review?.verdict ? `review ${t.review.verdict}` : 'unreviewed'} · checks ${t.checks ? (t.checks.ok ? 'ok' : 'FAIL') : '—'}`;
			else if (st === 'next') extra = ` · base ${t.base || ledger.default_base} · gate ${t.gate || 'code'}`;
			else if (t.handoff?.status === 'pending') extra = ` · handoff → ${t.handoff.to}/${t.handoff.model || 'auto'}`;
			console.log(`  ${t.id}  ${t.priority}  ${short(t.title, 64)}${extra}`);
		}
		if (show.length < arr.length) console.log(`  … ${arr.length - show.length} more`);
	}
	const ds = Object.values(dispatches);
	if (ds.length) {
		console.log('\nDISPATCHES');
		for (const d of ds.sort((a, b) => String(b.created).localeCompare(String(a.created))).slice(0, 10)) {
			let tail = '';
			if (d.log && fs.existsSync(d.log)) {
				try {
					const txt = fs.readFileSync(d.log, 'utf8');
					const lines = txt.trim().split('\n');
					for (let i = lines.length - 1; i >= 0; i--) {
						let o;
						try {
							o = JSON.parse(lines[i]);
						} catch {
							continue;
						}
						if (o.type === 'text' && o.part?.text) {
							tail = short(o.part.text, 70);
							break;
						}
					}
				} catch {}
			}
			console.log(`  ${d.id}  ${d.status.padEnd(8)} ${d.task} ${d.step || ''} · ${d.harness}/${d.model || 'auto'}${d.usage ? ` · in ${fmtTokens(d.usage.input)} out ${fmtTokens(d.usage.output)}` : ''}${tail ? ` · last: ${tail}` : ''}`);
		}
	}
}

function cmdAdd(repo, pos, opts) {
	const title = [opts.title, ...pos].filter(Boolean).join(' ').trim();
	if (!title || title === 'true') throw new Error('work add: give a task title');
	const res = mutate(repo, `work: add task "${short(title, 40)}"`, (state) => {
		const dup = Object.values(state.tasks).find((t) => !['done', 'dropped'].includes(t.status) && t.title.toLowerCase() === title.toLowerCase());
		if (dup) return { existing: dup };
		if (opts.interrupt) {
			for (const t of Object.values(state.tasks)) {
				if (t.status === 'doing') {
					t.status = 'paused';
					t.resume.updated = nowIso();
					t.updated = nowIso();
					t.lease = null;
					t.history.push({ at: nowIso(), event: 'paused for interrupt' });
				}
			}
		}
		const id = nextTaskId(state);
		const now = nowIso();
		const task = {
			id,
			title,
			area: opts.area || 'general',
			repo: state.ledger.repo,
			status: opts.status && STATUSES.includes(opts.status) ? opts.status : 'next',
			priority: opts.priority || (opts.interrupt ? 'p0' : 'p1'),
			tier: opts.tier || 'code',
			gate: opts.gate || 'code',
			goal: opts.goal || '',
			done_when: opts['done-when'] ? (Array.isArray(opts['done-when']) ? opts['done-when'] : [opts['done-when']]) : [],
			depends_on: opts.depends ? String(opts.depends).split(',').map((s) => s.trim()).filter(Boolean) : [],
			files: opts.files ? String(opts.files).split(',').map((s) => s.trim()).filter(Boolean) : [],
			source: opts.source || null,
			handbook_row: opts['handbook-row'] ? Number(opts['handbook-row']) : null,
			base: opts.base || state.ledger.default_base,
			branch: null,
			worktree: null,
			merge: { into: opts['merge-into'] || null, gate: opts.gate || 'code', pr: opts.pr || null, pushed: false, ready: false },
			checks: null,
			review: null,
			gates: {},
			handoff: null,
			dispatch: null,
			last_dispatch: null,
			resume: { last_step: '', next_step: opts.next || (opts.interrupt ? `Interrupt: ${title}` : title), blockers: [], branch_tip: null, updated: now },
			blocked: null,
			lease: null,
			interrupt: !!opts.interrupt,
			history: [{ at: now, event: 'created' }],
			created: now,
			updated: now,
		};
		state.tasks[id] = task;
		return { task };
	});
	if (res.existing) {
		console.log(`exists: ${res.existing.id} · ${res.existing.title} (${res.existing.status})`);
	} else {
		const t = res.task;
		console.log(`${t.id} created · ${t.priority} · ${t.status} · ${t.title}`);
	}
}

function startTaskInState(state, repo, task, opts = {}) {
	const ledger = state.ledger;
	const deps = checkDeps(state, task);
	if ((deps.missing.length || deps.unknown.length) && !opts.force) {
		throw new Error(`work start: ${task.id} has unfinished dependencies: ${[...deps.missing, ...deps.unknown].join(', ')}`);
	}
	if (['done', 'dropped'].includes(task.status)) throw new Error(`work: ${task.id} is ${task.status}`);
	const base = opts.base || task.base || ledger.default_base;
	task.base = base;
	// resolve branch/worktree
	let branch = task.branch;
	if (!branch) {
		branch = opts.branch || `work/${task.id.toLowerCase()}-${slugify(task.title)}`;
		task.branch = branch;
	}
	let wt = task.worktree ? expandHome(task.worktree) : path.join(expandHome(ledger.worktree_root), task.id);
	task.worktree = wt;
	const branchExistsLocal = branchExists(repo, `refs/heads/${branch}`);
	const wtExists = fs.existsSync(wt);
	if (!wtExists) {
		fs.mkdirSync(path.dirname(wt), { recursive: true });
		let baseRef = base;
		if (!gitTry(repo, ['rev-parse', '--verify', '--quiet', baseRef]).ok) {
			if (gitTry(repo, ['rev-parse', '--verify', '--quiet', `origin/${base}`]).ok) baseRef = `origin/${base}`;
			else throw new Error(`work start: base ref "${base}" not found`);
		}
		if (branchExistsLocal) {
			// if branch already checked out somewhere else, worktree add fails with clear message
			git(repo, ['worktree', 'add', wt, branch]);
		} else {
			git(repo, ['worktree', 'add', '-b', branch, wt, baseRef]);
		}
	}
	const tip = gitTry(wt, ['rev-parse', '--short', 'HEAD']).stdout.trim() || gitTry(repo, ['rev-parse', '--short', branch]).stdout.trim() || null;
	const now = nowIso();
	task.status = 'doing';
	task.updated = now;
	task.resume.branch_tip = tip;
	task.resume.updated = now;
	task.resume.next_step = opts.next || task.handoff?.brief || task.resume.next_step || task.title;
	task.lease = { ...actorFrom(opts), at: now };
	if (!task.resume.last_step) task.resume.last_step = 'started';
	task.history = [...(task.history || []), { at: now, event: 'started', branch }].slice(-60);
	if (task.handoff?.status === 'pending') task.handoff.status = 'claimed';
	return task;
}

function printTaskBrief(task, state) {
	const ledger = state.ledger;
	console.log(`${task.id} · ${task.status} · ${task.title}`);
	console.log(`  branch: ${task.branch || '—'} · base ${task.base || ledger.default_base} · gate ${task.gate || 'code'}`);
	console.log(`  worktree: ${task.worktree || '—'}`);
	if (task.goal) console.log(`  goal: ${task.goal}`);
	if (task.done_when?.length) console.log(`  done when: ${task.done_when.join('; ')}`);
	if (task.resume?.next_step) console.log(`  next step: ${task.resume.next_step}`);
	if (task.handoff) console.log(`  handoff: ${task.handoff.status} · ${task.handoff.tier} → ${task.handoff.to}/${task.handoff.model || 'auto'}${task.handoff.brief ? ` — ${short(task.handoff.brief, 120)}` : ''}`);
	if (task.merge?.gate) console.log(`  merge gate: ${Array.isArray(task.merge.gate) ? task.merge.gate.join(', ') : task.merge.gate}${task.merge.into ? ` → ${task.merge.into}` : ''}`);
}

function cmdStart(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work start: task id required');
	const res = mutate(repo, `work: start ${id}`, (state) => {
		const task = state.tasks[id];
		if (!task) throw new Error(`work: no task ${id}`);
		const t = startTaskInState(state, repo, task, opts);
		return { task: t, ledger: state.ledger };
	});
	printTaskBrief(res.task, { ledger: res.ledger });
}

function cmdCheckpoint(repo, pos, opts) {
	const res = mutate(repo, `work: checkpoint ${pos[0] || 'current'}`, (state) => {
		const task = findCurrentTask(state, repo, { id: pos[0] });
		if (!task) throw new Error('work checkpoint: no active task (pass a task id)');
		const now = nowIso();
		const wt = task.worktree ? expandHome(task.worktree) : null;
		let tip = null;
		if (task.branch) tip = gitTry(wt && fs.existsSync(wt) ? wt : repo, ['rev-parse', '--short', task.branch]).stdout.trim() || null;
		if (opts.last) task.resume.last_step = String(opts.last);
		if (opts.next) task.resume.next_step = String(opts.next);
		if (opts['handoff-file']) task.handoff_file = String(opts['handoff-file']);
		task.resume.branch_tip = tip;
		task.resume.updated = now;
		task.resume.by = actorFrom(opts);
		task.updated = now;
		if (opts.checks && opts.checks !== true) {
			const ok = opts['checks-ok'] === undefined ? !/fail|error/i.test(String(opts.checks)) : opts['checks-ok'] === true || opts['checks-ok'] === 'true';
			task.checks = { cmd: String(opts.checks), ok, at: now, by: actorFrom(opts) };
		}
		if (opts.status && STATUSES.includes(opts.status)) task.status = opts.status;
		task.history = [...(task.history || []), { at: now, event: 'checkpoint', last: task.resume.last_step, next: task.resume.next_step }].slice(-60);
		return { task };
	});
	console.log(`checkpoint ${res.task.id} · ${res.task.status} · next: ${res.task.resume.next_step}`);
}

function cmdPause(repo, pos, opts) {
	const res = mutate(repo, `work: pause ${pos[0] || 'current'}`, (state) => {
		const task = findCurrentTask(state, repo, { id: pos[0] });
		if (!task) throw new Error('work pause: no active task (pass a task id)');
		const now = nowIso();
		if (opts.last) task.resume.last_step = String(opts.last);
		if (opts.next) task.resume.next_step = String(opts.next);
		const wt = task.worktree ? expandHome(task.worktree) : null;
		if (task.branch) task.resume.branch_tip = gitTry(wt && fs.existsSync(wt) ? wt : repo, ['rev-parse', '--short', task.branch]).stdout.trim() || task.resume.branch_tip;
		task.resume.updated = now;
		task.resume.by = actorFrom(opts);
		task.status = 'paused';
		task.lease = null;
		task.updated = now;
		task.history = [...(task.history || []), { at: now, event: 'paused', next: task.resume.next_step }].slice(-60);
		return { task };
	});
	console.log(`paused ${res.task.id} · next: ${res.task.resume.next_step}`);
}

function cmdBlock(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work block: task id required');
	const res = mutate(repo, `work: block ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		const now = nowIso();
		t.status = 'blocked';
		t.blocked = { on: opts.on || 'owner', question: opts.question || String(opts.q || '') || null, at: now };
		t.lease = null;
		t.updated = now;
		t.history = [...(t.history || []), { at: now, event: 'blocked', on: t.blocked.on, question: t.blocked.question }].slice(-60);
		return { task: t };
	});
	console.log(`blocked ${res.task.id} · on ${res.task.blocked.on}${res.task.blocked.question ? `: ${res.task.blocked.question}` : ''}`);
}

function cmdUnblock(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work unblock: task id required');
	const res = mutate(repo, `work: unblock ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		const now = nowIso();
		t.blocked = null;
		t.status = 'next';
		t.updated = now;
		t.history = [...(t.history || []), { at: now, event: 'unblocked', answer: opts.answer || null }].slice(-60);
		return { task: t };
	});
	console.log(`unblocked ${res.task.id} · back in next`);
}

function cmdReview(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work review: task id required');
	const verdict = opts.verdict;
	if (!['pass', 'fail'].includes(verdict)) throw new Error('work review: --verdict pass|fail required');
	const res = mutate(repo, `work: review ${id} ${verdict}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		const now = nowIso();
		t.review = { verdict, by: opts.by || [actorFrom(opts).harness, actorFrom(opts).model].filter(Boolean).join('/') || 'unknown', notes: opts.notes || opts.note || '', at: now };
		t.gates = { ...(t.gates || {}), review: verdict === 'pass' ? 'pass' : 'fail' };
		if (t.status === 'doing') t.status = 'review';
		t.updated = now;
		t.history = [...(t.history || []), { at: now, event: 'review', verdict }].slice(-60);
		return { task: t };
	});
	console.log(`review ${res.task.id} · ${verdict} by ${res.task.review.by}`);
}

function cmdGate(repo, pos, opts) {
	const [id, name, verdict] = pos;
	if (!id || !name || !['pass', 'fail'].includes(verdict)) throw new Error('work gate: usage: work gate <id> <name> pass|fail');
	mutate(repo, `work: gate ${id} ${name} ${verdict}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		t.gates = { ...(t.gates || {}), [name]: verdict };
		t.updated = nowIso();
	});
	console.log(`gate ${id} · ${name}=${verdict}`);
}

function gateListFor(ledger, task) {
	if (Array.isArray(task.merge?.gate)) return task.merge.gate;
	const preset = ledger.gates?.[task.gate || 'code'] || ledger.gates?.code || ['review', 'checks'];
	return preset;
}

function cmdMergeReady(repo, pos) {
	const id = pos[0];
	if (!id) throw new Error('work merge-ready: task id required');
	const res = mutate(repo, `work: merge-ready ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		const gates = gateListFor(state.ledger, t);
		const missing = [];
		for (const g of gates) {
			if (g === 'checks') {
				if (!t.checks?.ok) missing.push('checks (last check missing or failed)');
			} else if (g === 'review') {
				if (t.review?.verdict !== 'pass') missing.push('review (needs review verdict pass)');
			} else if ((t.gates || {})[g] !== 'pass') {
				missing.push(g);
			}
		}
		if (missing.length) {
			return { ok: false, missing, task: t, gates };
		}
		t.status = 'merge-ready';
		t.merge = { ...(t.merge || {}), ready: true, gate: gates };
		t.updated = nowIso();
		t.history = [...(t.history || []), { at: nowIso(), event: 'merge-ready' }].slice(-60);
		return { ok: true, task: t, gates, ledger: state.ledger };
	});
	const t = res.task;
	if (!res.ok) {
		console.error(`merge-ready ${id}: NOT ready — missing: ${res.missing.join('; ')}`);
		process.exitCode = 1;
		return;
	}
	const into = t.merge.into || t.base || res.ledger.default_base;
	const pr = t.merge.pr || res.ledger.pr_command;
	console.log(`merge-ready ${id} · gates: ${res.gates.join(', ')}`);
	console.log(`  merge target: ${into}`);
	if (pr) console.log(`  next action: raise PR — ${pr}${into !== 'main' ? ` (base ${into})` : ''}; never push without owner approval unless the task says so`);
	else console.log(`  next action: owner-approved merge into ${into} (no push unless asked)`);
}

function cmdDone(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work done: task id required');
	const res = mutate(repo, `work: done ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		if (!['merge-ready', 'review', 'doing', 'paused', 'next'].includes(t.status) && !opts.force) throw new Error(`work done: ${id} is ${t.status}`);
		if (t.status !== 'merge-ready' && !opts.force) {
			const gates = gateListFor(state.ledger, t);
			if (!opts.evidence || !opts.evidence.length) throw new Error(`work done: ${id} is not merge-ready; pass --force for a non-code task or get it merge-ready first`);
			if (gates.includes('review') && t.review?.verdict !== 'pass' && !opts.force) throw new Error('work done: review not passed (use --force only for non-code tasks)');
		}
		const now = nowIso();
		t.status = 'done';
		t.done = { at: now, evidence: opts.evidence || null, commit: opts.commit || null, by: actorFrom(opts) };
		t.lease = null;
		t.updated = now;
		t.history = [...(t.history || []), { at: now, event: 'done', evidence: t.done.evidence }].slice(-60);
		return { task: t, repo_root: repo };
	});
	const t = res.task;
	console.log(`done ${t.id} · ${t.title}`);
	if (t.handbook_row && opts['update-handbook'] && res.repo_root) {
		const rel = 'docs/pipeline/HANDBOOK.md';
		const hp = path.join(res.repo_root, rel);
		if (fs.existsSync(hp)) {
			const lines = fs.readFileSync(hp, 'utf8').split('\n');
			let changed = false;
			for (let i = 0; i < lines.length; i++) {
				const m = lines[i].match(/^\|\s*(\d+)\s*\|/);
				if (m && Number(m[1]) === Number(t.handbook_row)) {
					const cells = lines[i].split('|');
					cells[cells.length - 2] = ' done ';
					lines[i] = cells.join('|');
					changed = true;
					break;
				}
			}
			if (changed) {
				fs.writeFileSync(hp, lines.join('\n'));
				console.log(`handbook row ${t.handbook_row} marked done in ${rel}`);
			} else console.log(`handbook row ${t.handbook_row} not found in ${rel}`);
		}
	}
}

function cmdDrop(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work drop: task id required');
	mutate(repo, `work: drop ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		t.status = 'dropped';
		t.dropped = { at: nowIso(), reason: opts.reason || 'dropped' };
		t.lease = null;
		t.updated = nowIso();
	});
	console.log(`dropped ${id}`);
}

function cmdHandoff(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work handoff: task id required');
	const res = mutate(repo, `work: handoff ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		const tier = opts.tier || t.tier || 'code';
		const to = opts.to && opts.to !== 'any' ? opts.to : null;
		const route = resolveRoute(state.ledger, tier, to, opts.model && opts.model !== true ? opts.model : null);
		if (route.error) throw new Error(`work handoff: ${route.error}`);
		let brief = typeof opts.brief === 'string' ? opts.brief : t.handoff?.brief || t.resume?.next_step || '';
		if (typeof opts['brief-file'] === 'string') brief = fs.readFileSync(expandHome(opts['brief-file']), 'utf8');
		const now = nowIso();
		t.handoff = {
			step: opts.step || 'next',
			tier,
			to: opts.to === 'any' ? 'any' : route.route.harness,
			model: route.route.model,
			status: 'pending',
			brief,
			accept: opts.accept ? String(opts.accept).split(';').map((s) => s.trim()).filter(Boolean) : t.done_when || [],
			do_not_touch: opts['do-not-touch'] ? String(opts['do-not-touch']).split(',').map((s) => s.trim()).filter(Boolean) : [],
			created: now,
			routeNeeds: route.needs,
		};
		t.tier = tier;
		if (t.status === 'doing') t.status = 'paused';
		t.resume.next_step = `handoff (${tier}) to ${t.handoff.to}/${t.handoff.model}: ${short(brief || opts.step || 'step', 100)}`;
		t.resume.updated = now;
		t.lease = null;
		t.updated = now;
		t.history = [...(t.history || []), { at: now, event: 'handoff', to: t.handoff.to, model: t.handoff.model, tier }].slice(-60);
		return { task: t };
	});
	const t = res.task;
	console.log(`handoff ${t.id} · ${t.handoff.tier} → ${t.handoff.to}/${t.handoff.model} · pending`);
}

function cmdClaim(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work claim: task id required');
	const res = mutate(repo, `work: claim ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		const harness = opts.harness || actorFrom(opts).harness;
		if (t.handoff?.status === 'pending' && harness && t.handoff.to !== 'any' && t.handoff.to !== harness) {
			const r = resolveRoute(state.ledger, t.handoff.tier, harness, null);
			if (r.error) throw new Error(`work claim: ${id} is handed off to ${t.handoff.to}, not ${harness}`);
		}
		const started = startTaskInState(state, repo, t, opts);
		if (t.handoff?.status === 'pending') t.handoff.status = 'claimed';
		return { task: started, ledger: state.ledger };
	});
	printTaskBrief(res.task, { ledger: res.ledger });
}

function cmdShow(repo, pos, opts) {
	const ctl = ensureState(repo);
	const state = readState(ctl);
	const t = pos[0] ? state.tasks[pos[0]] : findCurrentTask(state, repo, {});
	if (!t) throw new Error(pos[0] ? `work: no task ${pos[0]}` : 'work show: no active task');
	if (opts.json) console.log(JSON.stringify(t, null, 2));
	else {
		printTaskBrief(t, state);
		if (t.checks) console.log(`  checks: ${t.checks.ok ? 'OK' : 'FAIL'} · ${t.checks.cmd} (${t.checks.at})`);
		if (t.review) console.log(`  review: ${t.review.verdict} by ${t.review.by} ${t.review.notes ? '— ' + short(t.review.notes, 100) : ''}`);
		if (t.resume?.last_step) console.log(`  last step: ${t.resume.last_step}`);
		if (t.handoff?.brief) console.log(`  handoff brief: ${short(t.handoff.brief, 300)}`);
	}
}

// ---------------------------------------------------------------------------------------------
// dispatch

function buildWorkerPrompt(state, task, dispatch, briefOverride = null) {
	const h = task.handoff || {};
	const brief = briefOverride || h.brief || task.resume?.next_step || task.goal || task.title;
	const accept = [...(h.accept || task.done_when || [])];
	const lines = [];
	lines.push(`You are a work-ledger worker launched through ${dispatch.harness} (${dispatch.model}).`);
	lines.push(`Task: ${task.id} — ${task.title}`);
	lines.push(`Repo/worktree: ${task.worktree} (branch ${task.branch})`);
	if (task.goal) lines.push(`Goal: ${task.goal}`);
	if (task.files?.length) lines.push(`Files this step may change: ${task.files.join(', ')}. If another file is truly required, stop and report why.`);
	if (h.do_not_touch?.length) lines.push(`Do not touch: ${h.do_not_touch.join(', ')}.`);
	lines.push('', 'STEP', brief.trim());
	if (accept.length) lines.push('', 'ACCEPTANCE (run these and report exact numbers):', ...accept.map((a) => `- ${a}`));
	lines.push(
		'',
		'RULES',
		'- Work only in this worktree. Never push, force, rebase, merge, delete branches, or touch another worktree.',
		'- Commit only if the brief says to; otherwise leave changes in the working tree for the orchestrator to inspect.',
		'- Never claim success for a check you did not run. If a check cannot run, say why.',
		'- Read only what the step needs; do not dump large logs into your answer.',
		'',
		'WHEN DONE',
		'1. Run the acceptance checks (or explain why not).',
		'2. Checkpoint the ledger (best effort):',
		`   node "${path.join(dispatch.controller, 'tools', 'work', 'work.mjs')}" checkpoint ${task.id} --last "<what you did>" --next "<recommended next step>" --checks "<check cmd and exact result>" --checks-ok <true|false>`,
		'3. End with a short report:',
		'Task: <id>',
		'Changed: <files>',
		'Verified: <exact commands and their result>',
		'Not verified: <what you could not check, and why>',
		'Follow-ups: <new tasks that should exist, one per line, or "none">',
	);
	return lines.join('\n');
}

function extractOpencode(logFile) {
	const txt = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8') : '';
	let session = null;
	const texts = [];
	for (const line of txt.split('\n')) {
		const s = line.indexOf('{');
		if (s < 0) continue;
		let o;
		try {
			o = JSON.parse(line.slice(s));
		} catch {
			continue;
		}
		if (o.sessionID && !session) session = o.sessionID;
		if (o.type === 'text' && o.part?.text) texts.push(o.part.text);
		if (o.type === 'error' && o.error) texts.push(`ERROR: ${JSON.stringify(o.error).slice(0, 500)}`);
	}
	return { session, report: texts.join('\n').trim() };
}

function cmdWorker(repo, opts) {
	const did = opts.dispatch;
	if (!did) throw new Error('_worker: --dispatch required');
	const ctl = ensureState(repo);
	const logs = logsDirFor(ctl);
	let state = readState(ctl);
	let d = state.dispatches[did];
	if (!d) throw new Error(`_worker: no dispatch ${did}`);
	const task = state.tasks[d.task];
	const ledger = state.ledger;
	const logFile = d.log;
	const reportFile = path.join(logs, `${did}.report.md`);
	fs.mkdirSync(path.dirname(logFile), { recursive: true });
	const outFd = fs.openSync(logFile, 'w');
	const errFd = fs.openSync(logFile.replace(/\.log$/, '.stderr.log'), 'w');
	const isOpencode = d.harness === 'opencode';
	const cmd = ledger.harnesses?.[d.harness]?.command || d.harness;
	const args = isOpencode
		? ['run', '--format', 'json', '--auto', ...(d.model ? ['-m', d.model] : []), d.prompt]
		: ['-p', d.prompt, '--output-format', 'json', ...(d.model ? ['--model', d.model] : []), '--permission-mode', 'acceptEdits'];
	// mark running
	state = withLock(ctl, () => {
		const s = readState(ctl);
		const dd = s.dispatches[did];
		dd.status = 'running';
		dd.pid = process.pid;
		dd.started = nowIso();
		persistState(s, `work: dispatch ${did} running`);
		return s;
	});
	const started = Date.now();
	const timeoutMs = (d.timeout_min || ledger.dispatch_timeout_min || 30) * 60000;
	let timedOut = false;
	let child;
	try {
		child = spawn(cmd, args, {
			cwd: expandHome(task.worktree || repo),
			env: { ...process.env, WORK_TASK_ID: task.id, WORK_HARNESS: d.harness, WORK_MODEL: d.model || '' },
			stdio: ['ignore', outFd, errFd],
		});
	} catch (e) {
		fs.writeSync(errFd, String(e?.message || e));
	}
	const finish = (code, signal) => {
		try {
			fs.closeSync(outFd);
			fs.closeSync(errFd);
		} catch {}
		let report = '';
		let usage = null;
		let usageNote = null;
		if (isOpencode) {
			const ex = extractOpencode(logFile);
			report = ex.report;
			if (ex.session) {
				const e = spawnSync(cmd, ['session', 'export', ex.session], { cwd: expandHome(task.worktree || repo), encoding: 'utf8', timeout: 20000, maxBuffer: 8 * 1024 * 1024 });
				if (e.status === 0 && e.stdout) {
					try {
						const info = JSON.parse(e.stdout).info || {};
						usage = {
							session: ex.session,
							model: `${info.model?.providerID || ''}/${info.model?.id || ''}${info.model?.variant && info.model.variant !== 'default' ? '#' + info.model.variant : ''}`,
							input: info.tokens?.input ?? 0,
							output: info.tokens?.output ?? 0,
							reasoning: info.tokens?.reasoning ?? 0,
							cache_read: info.tokens?.cache?.read ?? 0,
							cache_write: info.tokens?.cache?.write ?? 0,
							cost: info.cost ?? 0,
						};
					} catch {
						usageNote = 'session export returned invalid JSON';
					}
				} else usageNote = 'session export failed';
			} else usageNote = 'no session id in log';
		} else {
			const txt = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim() : '';
			try {
				const o = JSON.parse(txt);
				report = o.result || o.text || '';
				const u = o.usage || {};
				usage = {
					session: o.session_id || null,
					model: d.model || 'claude',
					input: u.input_tokens ?? 0,
					output: u.output_tokens ?? 0,
					cache_read: u.cache_read_input_tokens ?? 0,
					cache_write: u.cache_creation_input_tokens ?? 0,
					cost: o.total_cost_usd ?? null,
					turns: o.num_turns ?? null,
				};
			} catch {
				report = txt.slice(-4000);
				usageNote = 'could not parse claude JSON output';
			}
		}
		const ok = code === 0 && !timedOut;
		const status = timedOut ? 'timeout' : ok ? 'done' : 'failed';
		fs.writeFileSync(reportFile, report || '');
		withLock(ctl, () => {
			const s = readState(ctl);
			const dd = s.dispatches[did];
			const t = s.tasks[dd.task];
			const now = nowIso();
			dd.status = status;
			dd.ended = now;
			dd.exit_code = code;
			dd.signal = signal || null;
			dd.timed_out = timedOut;
			dd.report_path = reportFile;
			dd.usage = usage;
			dd.usage_note = usageNote;
			dd.report_excerpt = short(report, 800);
			if (t) {
				t.last_dispatch = did;
				t.dispatch = { id: did, step: dd.step, status, at: now };
				t.lease = null;
				t.resume.last_step = `dispatch ${did} (${dd.harness}/${dd.model || 'auto'}) ${status}${report ? `: ${short(report.split('\n').filter(Boolean).slice(-1)[0] || '', 160)}` : ''}`;
				t.resume.next_step = ok ? 'review the worker result, re-run checks, then continue' : `inspect dispatch ${did} (${status}) and retry or re-plan`;
				t.resume.updated = now;
				t.resume.branch_tip = t.branch ? gitTry(expandHome(t.worktree || repo), ['rev-parse', '--short', 'HEAD']).stdout.trim() || t.resume.branch_tip : t.resume.branch_tip;
				if (ok && ['doing', 'paused'].includes(t.status)) t.status = 'review';
				if (t.handoff && t.handoff.step === dd.step) t.handoff.status = ok ? 'done' : 'pending';
				t.updated = now;
				t.history = [...(t.history || []), { at: now, event: 'dispatch', id: did, status }].slice(-60);
			}
			persistState(s, `work: dispatch ${did} ${status}`);
		});
	};
	if (!child) {
		finish(1, null);
		return;
	}
	const timer = setTimeout(() => {
		timedOut = true;
		try {
			child.kill('SIGTERM');
		} catch {}
		setTimeout(() => {
			try {
				child.kill('SIGKILL');
			} catch {}
		}, 5000);
	}, timeoutMs);
	child.on('close', (code, signal) => {
		clearTimeout(timer);
		finish(code, signal);
	});
	child.on('error', () => finish(1, null));
	// keep the wrapper alive while the child runs
}

function cmdDispatch(repo, pos, opts) {
	const id = pos[0];
	if (!id) throw new Error('work dispatch: task id required');
	const ctl = ensureState(repo);
	const logs = logsDirFor(ctl);
	// 1. prepare: ensure task started, route resolved, dispatch record + prompt
	const prep = mutate(repo, `work: dispatch ${id}`, (state) => {
		const t = state.tasks[id];
		if (!t) throw new Error(`work: no task ${id}`);
		const running = Object.values(state.dispatches).find((d) => d.task === id && !TERMINAL_DISPATCH.has(d.status));
		if (running) throw new Error(`work dispatch: ${id} already has a running dispatch ${running.id}`);
		const tier = opts.tier || t.tier || 'code';
		const to = opts.harness && opts.harness !== 'auto' ? opts.harness : null;
		const route = resolveRoute(state.ledger, tier, to, opts.model && opts.model !== true ? opts.model : null);
		if (route.error) throw new Error(`work dispatch: ${route.error}`);
		const cmd = state.ledger.harnesses?.[route.route.harness]?.command || route.route.harness;
		const which = spawnSync('sh', ['-c', `command -v ${JSON.stringify(cmd)}`], { encoding: 'utf8' });
		if (which.status !== 0) throw new Error(`work dispatch: command "${cmd}" for harness ${route.route.harness} not found on PATH`);
		if (!t.branch || !t.worktree || !fs.existsSync(expandHome(t.worktree))) startTaskInState(state, repo, t, { force: true });
		else if (t.status !== 'doing') {
			t.status = 'doing';
			t.lease = { ...actorFrom(opts), at: nowIso() };
		}
		const did = nextDispatchId(state);
		const logFile = path.join(logs, `${did}.log`);
		const dispatch = {
			id: did,
			task: id,
			step: opts.step || 'next',
			tier,
			harness: route.route.harness,
			model: route.route.model,
			needs: route.needs,
			status: 'queued',
			created: nowIso(),
			timeout_min: Number(opts.timeout) || state.ledger.dispatch_timeout_min || 30,
			log: logFile,
			controller: repo,
			prompt: '',
			prompt_file: '',
			usage: null,
			report_path: null,
		};
		const prompt = buildWorkerPrompt(state, t, dispatch, typeof opts.brief === 'string' ? opts.brief : null);
		dispatch.prompt = prompt;
		fs.mkdirSync(logs, { recursive: true });
		const pf = path.join(logs, `${did}.prompt.md`);
		fs.writeFileSync(pf, prompt);
		dispatch.prompt_file = pf;
		state.dispatches[did] = dispatch;
		t.lease = { harness: route.route.harness, model: route.route.model, by: `dispatch ${did}`, at: nowIso() };
		t.status = 'doing';
		t.updated = nowIso();
		return { did, harness: route.route.harness, model: route.route.model, tier, task: id };
	});
	console.log(`dispatched ${prep.did} · ${prep.task} step ${opts.step || 'next'} → ${prep.harness}/${prep.model} (tier ${prep.tier})`);
	console.log(`  log: ${path.join(logs, prep.did + '.log')}`);
	// 2. launch wrapper detached
	const wrapper = spawn(process.execPath, [process.argv[1], '_worker', '--repo', repo, '--dispatch', prep.did], { detached: true, stdio: 'ignore', env: process.env });
	wrapper.unref();
	if (opts.wait) {
		const deadline = Date.now() + ((Number(opts.timeout) || 30) + 2) * 60000;
		let d = null;
		while (Date.now() < deadline) {
			sleep(1500);
			try {
				const s = readState(ctl);
				d = s.dispatches[prep.did];
				if (d && TERMINAL_DISPATCH.has(d.status)) break;
			} catch {}
		}
		if (d) {
			console.log(`${d.id} ${d.status}${d.usage ? ` · usage in ${d.usage.input} out ${d.usage.output}${d.usage.cache_read ? ` cache ${d.usage.cache_read}` : ''}` : ''}`);
			if (d.report_excerpt) console.log(`  report: ${d.report_excerpt}`);
			if (!['done'].includes(d.status)) process.exitCode = 1;
		} else console.log(`${prep.did}: still running (check /work-queue)`);
	}
}

// ---------------------------------------------------------------------------------------------
// usage / status line / scan / validate / hooks

function cmdUsage(repo, opts) {
	const ctl = ensureState(repo);
	const state = readState(ctl);
	const window = opts.window && opts.window !== true ? opts.window : opts.days ? `${opts.days}d` : '24h';
	const rep = usageReport(state, { window, claudeDir: opts['claude-dir'] || null });
	if (opts.json) console.log(JSON.stringify({ window, rows: rep.rows, running: rep.running, opencode_error: rep.opencodeError }, null, 2));
	else console.log(rep.text);
}

function cmdStatusLine(repo) {
	try {
		const ctl = controlDirFor(repo);
		if (!fs.existsSync(path.join(ctl, 'ledger.json'))) return;
		const state = readState(ctl);
		const list = Object.values(state.tasks);
		const doing = list.find((t) => t.status === 'doing');
		const paused = list.filter((t) => t.status === 'paused').length;
		const ready = list.filter((t) => t.status === 'next').length;
		const needs = list.filter((t) => t.status === 'blocked' && t.blocked?.on === 'owner').length;
		const running = Object.values(state.dispatches).filter((d) => !TERMINAL_DISPATCH.has(d.status));
		const parts = [];
		if (doing) parts.push(`${doing.id} ${doing.status}`);
		else if (paused) parts.push(`${paused} paused`);
		else if (ready) parts.push(`${ready} ready`);
		if (running.length) parts.push(`${running.length} ${running[0].harness} job${running.length > 1 ? 's' : ''}`);
		if (paused && doing) parts.push(`${paused} paused`);
		if (needs) parts.push(`${needs} needs you`);
		if (parts.length) process.stdout.write(`work: ${parts.join(' · ')}`);
	} catch {}
}

function cmdScan(repo, opts) {
	const ctl = ensureState(repo);
	const state = readState(ctl);
	const tasks = Object.values(state.tasks);
	const taskBranches = new Set(tasks.map((t) => t.branch).filter(Boolean));
	const base = state.ledger.default_base;
	const bases = new Set([base, 'main', 'master', `origin/${base}`, 'dev/framework', 'art/studio-framework', 'HEAD']);
	const branches = git(repo, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
		.split('\n')
		.map((s) => s.trim())
		.filter(Boolean);
	const orphans = branches.filter((b) => !taskBranches.has(b) && !bases.has(b) && !b.startsWith('work/'));
	const wtOut = git(repo, ['worktree', 'list', '--porcelain']);
	const worktrees = [];
	let cur = null;
	for (const line of wtOut.split('\n')) {
		if (line.startsWith('worktree ')) {
			cur = { path: line.slice(9) };
			worktrees.push(cur);
		} else if (line.startsWith('branch ') && cur) cur.branch = line.slice(7).replace('refs/heads/', '');
		else if (line.startsWith('detached') && cur) cur.detached = true;
		else if (line.startsWith('prunable') && cur) cur.prunable = true;
	}
	const tempWt = worktrees.filter((w) => /^(\/private)?\/tmp\//.test(w.path) || w.path.includes('/private/tmp/') || w.path.includes('/scratchpad/'));
	const dirty = [];
	for (const t of tasks) {
		if (!t.worktree) continue;
		const wt = expandHome(t.worktree);
		if (!fs.existsSync(wt)) {
			dirty.push({ task: t.id, issue: `worktree missing: ${wt}` });
			continue;
		}
		const st = gitTry(wt, ['status', '--porcelain']).stdout.trim();
		if (st) dirty.push({ task: t.id, issue: `${st.split('\n').length} uncommitted file(s) in ${wt}` });
	}
	const merged = [];
	for (const t of tasks) {
		if (!t.branch || ['done', 'dropped'].includes(t.status)) continue;
		const r = gitTry(repo, ['branch', '--merged', base, '--format=%(refname:short)']);
		if (r.ok && r.stdout.split('\n').includes(t.branch)) merged.push({ task: t.id, issue: `branch ${t.branch} is merged into ${base} but task is ${t.status}` });
	}
	const report = { orphans, tempWorktrees: tempWt, dirty, merged, worktrees: worktrees.length };
	if (opts.json) {
		console.log(JSON.stringify(report, null, 2));
		return;
	}
	console.log(`SCAN · ${state.ledger.repo} · ${tasks.length} tasks · ${branches.length} branches · ${worktrees.length} worktrees`);
	console.log(`  orphan branches (no task record): ${orphans.length}${orphans.length ? ' — ' + orphans.slice(0, 8).join(', ') + (orphans.length > 8 ? ' …' : '') : ''}`);
	console.log(`  temp/scratch worktrees: ${tempWt.length}${tempWt.length ? ' — e.g. ' + tempWt[0].path : ''}`);
	for (const m of merged) console.log(`  merged but open: ${m.task} ${m.issue}`);
	for (const d of dirty) console.log(`  ${d.task}: ${d.issue}`);
	if (!orphans.length && !tempWt.length && !merged.length && !dirty.length) console.log('  clean');
}

function validateState(state) {
	const errors = [];
	const { ledger, tasks, dispatches } = state;
	for (const [id, t] of Object.entries(tasks)) {
		if (t.id !== id) errors.push(`${id}: id mismatch`);
		if (!t.title) errors.push(`${id}: missing title`);
		if (!STATUSES.includes(t.status)) errors.push(`${id}: invalid status ${t.status}`);
		if (!PRIORITIES.includes(t.priority)) errors.push(`${id}: invalid priority ${t.priority}`);
		for (const d of t.depends_on || []) if (!tasks[d]) errors.push(`${id}: depends on unknown task ${d}`);
		if (t.status === 'doing') {
			if (!t.branch) errors.push(`${id}: doing without a branch`);
			if (!t.resume?.next_step) errors.push(`${id}: doing without resume.next_step`);
			if (!t.resume?.updated) errors.push(`${id}: doing without resume.updated`);
		}
		if (t.status === 'paused' && !t.resume?.next_step) errors.push(`${id}: paused without resume.next_step`);
		if (t.status === 'blocked' && !t.blocked?.on) errors.push(`${id}: blocked without blocked.on`);
		if (t.status === 'merge-ready') {
			const gates = gateListFor(ledger, t);
			for (const g of gates) {
				if (g === 'checks' && !t.checks?.ok) errors.push(`${id}: merge-ready but checks not ok`);
				if (g === 'review' && t.review?.verdict !== 'pass') errors.push(`${id}: merge-ready without review pass`);
				if (!['checks', 'review'].includes(g) && (t.gates || {})[g] !== 'pass') errors.push(`${id}: merge-ready without gate ${g}`);
			}
		}
		if (t.status === 'done' && !t.done?.evidence && !t.done?.commit && !t.review?.verdict) errors.push(`${id}: done without evidence`);
		if (t.handoff && t.handoff.status === 'pending') {
			if (!t.handoff.tier) errors.push(`${id}: handoff without tier`);
			if (!ledger.tiers?.[t.handoff.tier]) errors.push(`${id}: handoff unknown tier ${t.handoff.tier}`);
			const r = resolveRoute(ledger, t.handoff.tier, t.handoff.to === 'any' ? null : t.handoff.to, t.handoff.model);
			if (r.error) errors.push(`${id}: handoff invalid: ${r.error}`);
		}
		// exactly one writer per task
	}
	for (const [did, d] of Object.entries(dispatches)) {
		if (d.id !== did) errors.push(`dispatch ${did}: id mismatch`);
		if (!tasks[d.task]) errors.push(`dispatch ${did}: unknown task ${d.task}`);
		if (!TERMINAL_DISPATCH.has(d.status) && d.status !== 'queued') {
			// queued is bounded by timeout; stale check only if pid dead and older than timeout
			if (d.pid && !isAlive(d.pid) && d.started && Date.now() - Date.parse(d.started) > ((d.timeout_min || 30) + 2) * 60000) {
				errors.push(`dispatch ${did}: stale running dispatch (process gone)`);
			}
		}
	}
	return errors;
}

function isAlive(pid) {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

function cmdValidate(repo, opts) {
	const ctl = ensureState(repo);
	const state = readState(ctl);
	const errors = validateState(state);
	if (opts.json) console.log(JSON.stringify({ ok: !errors.length, errors }, null, 2));
	else if (!errors.length) console.log(`validate OK · ${Object.keys(state.tasks).length} tasks, ${Object.keys(state.dispatches).length} dispatches`);
	else {
		console.error(`validate FAILED · ${errors.length} issue(s)`);
		for (const e of errors) console.error('  - ' + e);
	}
	if (errors.length) process.exitCode = 1;
}

function staleActiveTask(repo, state) {
	const ctl = state.ctl;
	const t = findCurrentTask(state, repo, {});
	if (!t || t.status !== 'doing') return null;
	const wt = t.worktree ? expandHome(t.worktree) : null;
	if (!wt || !fs.existsSync(wt)) return null;
	const dirty = gitTry(wt, ['status', '--porcelain']).stdout.trim();
	const tip = t.branch ? gitTry(wt, ['rev-parse', '--short', 'HEAD']).stdout.trim() : null;
	if (dirty || (tip && t.resume?.branch_tip && tip !== t.resume.branch_tip)) {
		return { task: t, reason: dirty ? 'worktree has uncommitted changes' : `branch moved (${t.resume.branch_tip} → ${tip})` };
	}
	return null;
}

function cmdHook(repo, pos, opts) {
	const harness = pos[0] || 'claude';
	const event = pos[1] || 'session-start';
	if (event === 'stop') {
		readStdin();
		let ctl;
		try {
			ctl = controlDirFor(repo);
			if (!fs.existsSync(path.join(ctl, 'ledger.json'))) return;
		} catch {
			return;
		}
		try {
			const state = readState(ctl);
			const stale = staleActiveTask(repo, state);
			if (!stale) return;
			const t = stale.task;
			const msg = `Work ledger: active task ${t.id} has uncheckpointed state (${stale.reason}). Before ending, run: node tools/work/work.mjs checkpoint ${t.id} --last "<what you did>" --next "<next step>"`;
			if (harness === 'claude') console.log(JSON.stringify({ decision: 'block', reason: msg }));
			else console.log(msg);
		} catch {}
		return;
	}
	// session-start / post-compact
	try {
		const ctl = ensureState(repo);
		const state = readState(ctl);
		const text = `WORK LEDGER (files, not chat memory; start with /work-next, end with /work-wrap)\n\n${briefText(state, repo, { harness: harness === 'opencode' ? 'opencode' : 'claude' })}`;
		if (harness === 'claude') {
			console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }));
		} else console.log(text);
	} catch {
		// no ledger in this repo: stay silent
	}
}

// ---------------------------------------------------------------------------------------------
// bootstrap (called by attach.mjs)

function cmdBootstrap(repo, opts) {
	let config = {};
	if (typeof opts['config-file'] === 'string') config = readJson(expandHome(opts['config-file']), {});
	if (opts.dryRun) {
		const ctl = defaultControlDir(repo, config.repo);
		console.log(`would create state branch ${STATE_BRANCH} and control worktree ${ctl}`);
		return;
	}
	const existingCtl = (() => {
		const cur = gitTry(repo, ['config', '--get', 'work.ledger.control']).stdout.trim();
		return cur ? expandHome(cur) : null;
	})();
	if (existingCtl && fs.existsSync(path.join(existingCtl, 'ledger.json'))) {
		if (Object.keys(config).length) {
			mutate(repo, 'work: update ledger config', (state) => {
				const counter = state.ledger.counter;
				const updated = { ...state.ledger, ...config, repo: config.repo || state.ledger.repo, counter };
				state.ledger = updated;
			});
			console.log(`ledger config updated in ${existingCtl}`);
		} else console.log(`ledger already attached at ${existingCtl}`);
		return;
	}
	const ctl = ensureState(repo, { create: true, controlDir: opts.control && opts.control !== true ? expandHome(opts.control) : null });
	git(repo, ['config', 'work.ledger.control', ctl]);
	const state = { ledger: defaultLedger(repo, config), tasks: {}, dispatches: {}, ctl };
	withLock(ctl, () => {
		persistState(state, 'work: initialise ledger');
	});
	console.log(`ledger initialised at ${ctl} (branch ${STATE_BRANCH})`);
}

// ---------------------------------------------------------------------------------------------
// help + main

const HELP = `work-ledger ${VERSION}

Usage: node tools/work/work.mjs <command> [args] [flags]

Session:
  next [--brief|--json] [--harness claude|opencode]   rehydration brief (start here)
  queue [--json]                                      full queue, blocked-on-owner, dispatches
  show [id] [--json]                                  one task (default: current)
  add "<title>" [--tier code] [--priority p1] [--interrupt] [--area a] [--base b]
      [--gate code|visual|realism|docs|pr] [--goal "..."] [--done-when "..."] [--files a,b]
      [--depends T-0001,T-0002] [--source path] [--handbook-row N]
  start|resume <id> [--base b] [--branch b] [--force]  mark doing, create/restore worktree
  claim <id> [--harness h]                            take a pending handoff
  checkpoint [id] [--last "..."] [--next "..."] [--checks "cmd => result"] [--checks-ok true|false]
      [--handoff-file path] [--status s]
  pause [id] [--last "..."] [--next "..."]
  block <id> --on owner|task:<id> --question "..."; unblock <id> [--answer "..."]
  handoff <id> --to opencode|claude|any --tier code --step name --brief "..."|--brief-file f
      [--accept "a; b"] [--do-not-touch "a,b"] [--model m]
  review <id> --verdict pass|fail --by "model" [--notes "..."]
  gate <id> <name> pass|fail                          record a non-standard gate (owner-playtest, critic, ...)
  merge-ready <id>                                    check gates; set merge-ready or list what is missing
  done <id> [--evidence "..."] [--commit sha] [--force] [--update-handbook]
  drop <id> [--reason "..."]

Model routing / dispatch:
  dispatch <id> --step name --tier code [--harness opencode|claude] [--model m] [--brief "..."]
      [--wait] [--timeout min]                        run a step in the routed harness (background job)
  usage [--window 24h|today|7d|all] [--json]          Claude + OpenCode usage side by side
  status-line                                         compact one-line state for the status line
  scan [--json]                                       branches/worktrees vs ledger warnings
  validate [--json]                                   state machine + schema checks

Hooks:
  hook claude session-start|stop                      called by Claude Code project hooks
  hook opencode session-start                         called by the OpenCode work-ledger plugin

Setup:
  _bootstrap --repo <path> --config-file <json>       internal: used by attach.mjs
`;

function main() {
	const { pos, opts } = parseArgs(process.argv.slice(2));
	const cmd = pos.shift();
	if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
		console.log(HELP);
		return;
	}
	if (cmd === 'version' || cmd === '--version') {
		console.log(VERSION);
		return;
	}
	let repo;
	try {
		repo = opts.repo && opts.repo !== true ? findRepoRoot(opts.repo) : findRepoRoot(process.cwd());
	} catch (e) {
		if (cmd === 'hook') return; // hooks stay silent outside a repo
		throw e;
	}
	switch (cmd) {
		case 'next':
			return cmdNext(repo, opts);
		case 'queue':
		case 'list':
			return cmdQueue(repo, opts);
		case 'add':
			return cmdAdd(repo, pos, opts);
		case 'start':
		case 'resume':
			return cmdStart(repo, pos, opts);
		case 'checkpoint':
			return cmdCheckpoint(repo, pos, opts);
		case 'pause':
			return cmdPause(repo, pos, opts);
		case 'block':
			return cmdBlock(repo, pos, opts);
		case 'unblock':
			return cmdUnblock(repo, pos, opts);
		case 'review':
			return cmdReview(repo, pos, opts);
		case 'gate':
			return cmdGate(repo, pos, opts);
		case 'merge-ready':
			return cmdMergeReady(repo, pos);
		case 'done':
			return cmdDone(repo, pos, opts);
		case 'drop':
			return cmdDrop(repo, pos, opts);
		case 'handoff':
			return cmdHandoff(repo, pos, opts);
		case 'claim':
			return cmdClaim(repo, pos, opts);
		case 'show':
			return cmdShow(repo, pos, opts);
		case 'dispatch':
			return cmdDispatch(repo, pos, opts);
		case '_worker':
			return cmdWorker(repo, opts);
		case 'usage':
			return cmdUsage(repo, opts);
		case 'status-line':
			return cmdStatusLine(repo);
		case 'scan':
			return cmdScan(repo, opts);
		case 'validate':
			return cmdValidate(repo, opts);
		case 'hook':
			return cmdHook(repo, pos, opts);
		case '_bootstrap':
			return cmdBootstrap(repo, opts);
		default:
			throw new Error(`work: unknown command "${cmd}". Run with --help.`);
	}
}

try {
	main();
} catch (e) {
	console.error(e?.message || String(e));
	process.exitCode = 1;
}
