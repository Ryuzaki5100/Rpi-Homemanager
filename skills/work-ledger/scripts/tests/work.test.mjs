import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const WORK = path.resolve(here, '..', 'work.mjs');
const ATTACH = path.resolve(here, '..', 'attach.mjs');

function sh(cmd, args, opts = {}) {
	const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
	if (r.status !== 0 && !opts.allowFail) throw new Error(`${cmd} ${args.join(' ')}: ${r.stderr || r.stdout}`);
	return r;
}

function mkRepo(extraConfig = {}) {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-test-'));
	const home = path.join(root, 'home');
	const repo = path.join(root, 'repo');
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	sh('git', ['init', '-q', '-b', 'main'], { cwd: repo });
	sh('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
	sh('git', ['config', 'user.name', 'Test'], { cwd: repo });
	fs.writeFileSync(path.join(repo, 'README.md'), 'hello\n');
	sh('git', ['add', '.'], { cwd: repo });
	sh('git', ['commit', '-q', '-m', 'init'], { cwd: repo });
	const cfg = {
		repo: 'testrepo',
		default_base: 'main',
		worktree_root: path.join(root, 'worktrees'),
		...extraConfig,
	};
	const cfgFile = path.join(root, 'config.json');
	fs.writeFileSync(cfgFile, JSON.stringify(cfg));
	const env = { ...process.env, HOME: home, WORK_HARNESS: 'claude', WORK_MODEL: 'opus-5.5', CLAUDE_SESSION_ID: 'sess-test' };
	const boot = spawnSync(process.execPath, [WORK, '_bootstrap', '--repo', repo, '--config-file', cfgFile], { cwd: repo, env, encoding: 'utf8' });
	assert.equal(boot.status, 0, boot.stderr);
	return { root, home, repo, env };
}

function run(ctx, args, opts = {}) {
	return sh(process.execPath, [WORK, ...args], { cwd: ctx.repo, env: { ...ctx.env, ...(opts.env || {}) }, allowFail: opts.allowFail });
}

test('bootstrap + brief + validate on empty ledger', () => {
	const ctx = mkRepo();
	const next = run(ctx, ['next', '--brief']);
	assert.match(next.stdout, /work next · testrepo/);
	assert.match(next.stdout, /Nothing queued/);
	const v = run(ctx, ['validate']);
	assert.match(v.stdout, /validate OK/);
	const branch = sh('git', ['show-ref', '--verify', 'refs/heads/work/state'], { cwd: ctx.repo });
	assert.ok(branch.status === 0);
});

test('add, start, checkpoint, interrupt and resume', () => {
	const ctx = mkRepo();
	assert.match(run(ctx, ['add', 'First task', '--priority', 'p1']).stdout, /T-0001 created/);
	const st = run(ctx, ['start', 'T-0001']);
	assert.match(st.stdout, /T-0001 · doing/);
	assert.match(st.stdout, /branch: work\/t-0001-first-task/);
	const wt = path.join(ctx.root, 'worktrees', 'T-0001');
	assert.ok(fs.existsSync(wt));
	// checkpoint with checks
	const cp = run(ctx, ['checkpoint', 'T-0001', '--last', 'did thing', '--next', 'do next', '--checks', 'node test => 3 passed', '--checks-ok', 'true']);
	assert.match(cp.stdout, /checkpoint T-0001/);
	const show = run(ctx, ['show', 'T-0001', '--json']);
	const t = JSON.parse(show.stdout);
	assert.equal(t.checks.ok, true);
	assert.equal(t.resume.next_step, 'do next');
	// interrupt
	const intr = run(ctx, ['add', 'Urgent thing', '--interrupt', '--goal', 'fix now']);
	assert.match(intr.stdout, /T-0002 created/);
	const p1 = JSON.parse(run(ctx, ['show', 'T-0001', '--json']).stdout);
	assert.equal(p1.status, 'paused');
	const p2 = JSON.parse(run(ctx, ['show', 'T-0002', '--json']).stdout);
	assert.equal(p2.priority, 'p0');
	const brief = run(ctx, ['next', '--brief']).stdout;
	assert.match(brief, /PAUSED/);
	assert.match(brief, /T-0001/);
	// resume reuses worktree
	const res = run(ctx, ['start', 'T-0001']);
	assert.match(res.stdout, /T-0001 · doing/);
	const t2 = JSON.parse(run(ctx, ['show', 'T-0001', '--json']).stdout);
	assert.equal(t2.status, 'doing');
	assert.equal(t2.handoff ?? null, null);
});

test('dedupe add returns existing', () => {
	const ctx = mkRepo();
	run(ctx, ['add', 'Same task']);
	const second = run(ctx, ['add', 'Same task']);
	assert.match(second.stdout, /exists: T-0001/);
});

test('handoff routing rejects claude-only tiers on opencode and accepts code', () => {
	const ctx = mkRepo();
	run(ctx, ['add', 'Coding work', '--tier', 'code']);
	const bad = run(ctx, ['handoff', 'T-0001', '--to', 'opencode', '--tier', 'critic', '--step', 'critique', '--brief', 'look'], { allowFail: true });
	assert.notEqual(bad.status, 0);
	assert.match(bad.stderr, /no route for harness "opencode"/);
	const good = run(ctx, ['handoff', 'T-0001', '--to', 'opencode', '--tier', 'code', '--step', 'apply', '--brief', 'apply the fix']);
	assert.match(good.stdout, /code → opencode\/opencode-go\/deepseek-v4\.1-flash#max · pending/);
	const brief = run(ctx, ['next', '--brief', '--harness', 'opencode']).stdout;
	assert.match(brief, /PENDING HANDOFFS → opencode/);
	assert.match(brief, /T-0001/);
	const claudeBrief = run(ctx, ['next', '--brief', '--harness', 'claude']).stdout;
	assert.doesNotMatch(claudeBrief, /PENDING HANDOFFS → claude/);
	const claim = run(ctx, ['claim', 'T-0001', '--harness', 'opencode'], { env: { WORK_HARNESS: 'opencode', WORK_MODEL: 'deepseek' } });
	assert.match(claim.stdout, /T-0001 · doing/);
	const t = JSON.parse(run(ctx, ['show', 'T-0001', '--json']).stdout);
	assert.equal(t.handoff.status, 'claimed');
	assert.equal(t.lease.harness, 'opencode');
});

test('gates: review, owner-playtest, checks, merge-ready, done', () => {
	const ctx = mkRepo();
	run(ctx, ['add', 'Feature', '--gate', 'visual', '--tier', 'code']);
	run(ctx, ['start', 'T-0001']);
	const r1 = run(ctx, ['merge-ready', 'T-0001'], { allowFail: true });
	assert.notEqual(r1.status, 0);
	assert.match(r1.stderr, /missing: review.*checks/);
	run(ctx, ['checkpoint', 'T-0001', '--checks', 'lune tests => 967 passed', '--checks-ok', 'true']);
	run(ctx, ['review', 'T-0001', '--verdict', 'pass', '--by', 'claude/sonnet']);
	const r2 = run(ctx, ['merge-ready', 'T-0001'], { allowFail: true });
	assert.notEqual(r2.status, 0);
	assert.match(r2.stderr, /owner-playtest/);
	run(ctx, ['gate', 'T-0001', 'owner-playtest', 'pass']);
	const r3 = run(ctx, ['merge-ready', 'T-0001']);
	assert.match(r3.stdout, /merge-ready T-0001/);
	const done = run(ctx, ['done', 'T-0001', '--evidence', 'merged commit abc123']);
	assert.match(done.stdout, /done T-0001/);
	const v = run(ctx, ['validate']);
	assert.match(v.stdout, /validate OK/);
});

test('validate catches impossible state', () => {
	const ctx = mkRepo();
	run(ctx, ['add', 'Broken task']);
	const ctl = sh('git', ['config', '--get', 'work.ledger.control'], { cwd: ctx.repo }).stdout.trim();
	const tf = path.join(ctl, 'tasks', 'T-0001.json');
	const t = JSON.parse(fs.readFileSync(tf, 'utf8'));
	t.status = 'doing';
	t.branch = null;
	t.resume.next_step = '';
	fs.writeFileSync(tf, JSON.stringify(t, null, 2));
	const v = run(ctx, ['validate'], { allowFail: true });
	assert.equal(v.status, 1);
	assert.match(v.stderr, /doing without a branch/);
	assert.match(v.stderr, /doing without resume.next_step/);
});

test('usage combines Claude transcripts and OpenCode stats', () => {
	const opencodeMock = path.join(os.tmpdir(), `wl-mock-opencode-${process.pid}-${Date.now()}.mjs`);
	fs.writeFileSync(
		opencodeMock,
		`#!/usr/bin/env node
if (process.argv[2] === 'stats') {
  console.log(JSON.stringify({sessions: 2, prompts: 5, models: [{model:{id:'deepseek-v4.1-flash',providerID:'opencode-go',variant:'max'},steps:12,tokens:{input:100000,output:20000,reasoning:5000,cache:{read:300000,write:0}},cost:0}]}));
} else process.exit(1);
`,
	);
	fs.chmodSync(opencodeMock, 0o755);
	const ctx = mkRepo({ harnesses: { claude: { command: 'claude' }, opencode: { command: opencodeMock } } });
	const claudeDir = path.join(ctx.root, 'claude', 'projects', 'proj');
	fs.mkdirSync(claudeDir, { recursive: true });
	const now = new Date().toISOString();
	const lines = [
		JSON.stringify({ type: 'assistant', timestamp: now, message: { id: 'm1', model: 'claude-opus-5-5', usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 100000, cache_creation_input_tokens: 2000 } } }),
		JSON.stringify({ type: 'assistant', timestamp: now, message: { id: 'm2', model: 'claude-opus-5-5', usage: { input_tokens: 50, output_tokens: 20, cache_read_input_tokens: 10000 } } }),
	];
	fs.writeFileSync(path.join(claudeDir, 'sess.jsonl'), lines.join('\n') + '\n');
	const out = run(ctx, ['usage', '--window', '24h', '--json', '--claude-dir', path.join(ctx.root, 'claude', 'projects')]);
	const data = JSON.parse(out.stdout);
	const claudeRow = data.rows.find((r) => r.provider === 'claude');
	const ocRow = data.rows.find((r) => r.provider === 'opencode');
	assert.ok(claudeRow && ocRow);
	assert.equal(claudeRow.activity, 2);
	assert.equal(claudeRow.input, 1050);
	assert.ok(claudeRow.cost > 0);
	assert.match(ocRow.model, /opencode-go\/deepseek-v4\.1-flash#max/);
	assert.equal(ocRow.activity, 12);
	assert.equal(ocRow.cacheRead, 300000);
	assert.equal(ocRow.costKnown, false);
	const text = run(ctx, ['usage', '--window', '24h', '--claude-dir', path.join(ctx.root, 'claude', 'projects')]).stdout;
	assert.match(text, /BY MODEL/);
	assert.match(text, /Opus 5\.5/);
	assert.match(text, /opencode · opencode-go\/deepseek-v4\.1-flash#max/);
});

test('dispatch runs a mock OpenCode worker, captures usage and moves task to review', () => {
	const opencodeMock = path.join(os.tmpdir(), `wl-mock-opencode-run-${process.pid}-${Date.now()}.mjs`);
	fs.writeFileSync(
		opencodeMock,
		`#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === 'run') {
  console.log(JSON.stringify({type:'step_start',sessionID:'ses_mock123'}));
  console.log(JSON.stringify({type:'text',sessionID:'ses_mock123',part:{type:'text',text:'Mock worker done: changed nothing, tests 3 passed'}}));
  process.exit(0);
}
if (args[0] === 'session' && args[1] === 'export') {
  console.log(JSON.stringify({info:{id:'ses_mock123',model:{providerID:'opencode-go',id:'deepseek-v4.1-flash',variant:'max'},cost:0,tokens:{input:5000,output:700,reasoning:200,cache:{read:20000,write:0}}}}));
  process.exit(0);
}
process.exit(1);
`,
	);
	fs.chmodSync(opencodeMock, 0o755);
	const ctx = mkRepo({ harnesses: { claude: { command: 'claude' }, opencode: { command: opencodeMock } } });
	run(ctx, ['add', 'Dispatched step', '--tier', 'code', '--goal', 'do work']);
	run(ctx, ['handoff', 'T-0001', '--to', 'opencode', '--tier', 'code', '--step', 'apply', '--brief', 'Do the step']);
	const d = run(ctx, ['dispatch', 'T-0001', '--step', 'apply', '--tier', 'code', '--harness', 'opencode', '--wait', '--timeout', '1']);
	assert.match(d.stdout, /dispatched d-0001/);
	assert.match(d.stdout, /d-0001 done/);
	assert.match(d.stdout, /usage in 5000 out 700 cache 20000/);
	const t = JSON.parse(run(ctx, ['show', 'T-0001', '--json']).stdout);
	assert.equal(t.status, 'review');
	assert.equal(t.last_dispatch, 'd-0001');
	assert.equal(t.handoff.status, 'done');
	const q = JSON.parse(run(ctx, ['queue', '--json']).stdout);
	const rec = q.dispatches.find((x) => x.id === 'd-0001');
	assert.equal(rec.status, 'done');
	assert.equal(rec.usage.input, 5000);
	assert.equal(rec.usage.output, 700);
	assert.match(rec.usage.model, /deepseek-v4\.1-flash#max/);
	assert.match(rec.report_excerpt, /Mock worker done/);
	const v = run(ctx, ['validate']);
	assert.match(v.stdout, /validate OK/);
});

test('hooks: session-start emits Claude JSON context; stop blocks on uncheckpointed work', () => {
	const ctx = mkRepo();
	run(ctx, ['add', 'Hook task']);
	const ss = run(ctx, ['hook', 'claude', 'session-start']);
	const parsed = JSON.parse(ss.stdout);
	assert.equal(parsed.hookSpecificOutput.hookEventName, 'SessionStart');
	assert.match(parsed.hookSpecificOutput.additionalContext, /WORK LEDGER/);
	// not doing -> no stop block
	const stop0 = run(ctx, ['hook', 'claude', 'stop']);
	assert.equal(stop0.stdout, '');
	run(ctx, ['start', 'T-0001']);
	const wt = path.join(ctx.root, 'worktrees', 'T-0001');
	fs.writeFileSync(path.join(wt, 'dirty.txt'), 'x');
	const stop1 = run(ctx, ['hook', 'claude', 'stop']);
	assert.match(stop1.stdout, /"decision":"block"/);
	run(ctx, ['checkpoint', 'T-0001', '--last', 'wip', '--next', 'finish']);
	// still dirty -> blocks because checkpoint captured dirty state? stale check uses dirty status, so pause instead
	run(ctx, ['pause', 'T-0001', '--next', 'finish']);
	const stop2 = run(ctx, ['hook', 'claude', 'stop']);
	assert.equal(stop2.stdout, '');
});

test('attach dry-run is non destructive and apply is idempotent', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wl-attach-'));
	const home = path.join(root, 'home');
	const repo = path.join(root, 'repo');
	fs.mkdirSync(home, { recursive: true });
	fs.mkdirSync(repo, { recursive: true });
	sh('git', ['init', '-q', '-b', 'main'], { cwd: repo });
	sh('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
	sh('git', ['config', 'user.name', 'Test'], { cwd: repo });
	fs.writeFileSync(path.join(repo, 'AGENTS.md'), '# Agents\n\nrules\n');
	fs.mkdirSync(path.join(repo, '.claude'), { recursive: true });
	fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), JSON.stringify({ theme: 'dark', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo other' }] }] } }, null, 2) + '\n', { flag: 'w' });
	sh('git', ['add', '.'], { cwd: repo });
	sh('git', ['commit', '-q', '-m', 'init'], { cwd: repo });
	const env = { ...process.env, HOME: home };
	const dry = spawnSync(process.execPath, [ATTACH, '--repo', repo, '--dry-run'], { encoding: 'utf8', env });
	assert.equal(dry.status, 0, dry.stderr);
	assert.match(dry.stdout, /dry run/);
	assert.ok(!fs.existsSync(path.join(repo, 'tools', 'work', 'work.mjs')));
	const apply1 = spawnSync(process.execPath, [ATTACH, '--repo', repo], { encoding: 'utf8', env });
	assert.equal(apply1.status, 0, apply1.stderr);
	assert.ok(fs.existsSync(path.join(repo, 'tools', 'work', 'work.mjs')));
	assert.ok(fs.existsSync(path.join(repo, '.opencode', 'plugins', 'work-ledger.ts')));
	assert.ok(fs.existsSync(path.join(repo, '.claude', 'commands', 'work-next.md')));
	assert.ok(fs.existsSync(path.join(repo, '.claude', 'skills', 'work-ledger', 'SKILL.md')));
	assert.ok(fs.existsSync(path.join(repo, '.claude', 'skills', 'work-ledger', 'references', 'protocol.md')));
	const settings = JSON.parse(fs.readFileSync(path.join(repo, '.claude', 'settings.json'), 'utf8'));
	assert.equal(settings.theme, 'dark');
	assert.ok(settings.hooks.Stop.some((g) => g.hooks.some((h) => h.command === 'echo other')));
	assert.ok(settings.hooks.Stop.some((g) => g.hooks.some((h) => h.command.includes('hook claude stop'))));
	assert.ok(settings.hooks.SessionStart.length === 1);
	const agents = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
	assert.match(agents, /rules/);
	assert.match(agents, /work-ledger:start/);
	const apply2 = spawnSync(process.execPath, [ATTACH, '--repo', repo], { encoding: 'utf8', env });
	assert.equal(apply2.status, 0, apply2.stderr);
	const agents2 = fs.readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
	assert.equal((agents2.match(/work-ledger:start/g) || []).length, 1);
	assert.match(apply2.stdout, /same\s+AGENTS\.md/);
});
