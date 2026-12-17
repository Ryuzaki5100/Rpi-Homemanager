#!/usr/bin/env node
// Reads Claude Code's own session transcripts and prints what they cost.
// Nothing leaves your computer. Nothing is written or changed.
//
// Adapted from ~/fable-for-cheap for the /orchestrate loop.
// Usage: node spend.js [--days 7] [--all] [--json]

'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');

// Prices per million tokens. Edit these when prices change.
// Cache reads cost a tenth of the input price. Writing to the cache costs
// more than plain input: 1.25x for the 5 minute cache, 2x for the 1 hour one.
const PRICES = [
  { id: 'fable',  label: 'Fable 5.2',  match: /fable/i,      in: 8.0, out: 40.0 },
  { id: 'opus',   label: 'Opus 5.5',   match: /opus/i,       in: 4.0, out: 20.0 },
  { id: 'sonnet', label: 'Sonnet 5.5', match: /sonnet/i,     in: 2.0, out: 10.0 },
  { id: 'haiku',  label: 'Haiku 5.5',  match: /haiku/i,      in: 0.1,  out: 0.5 },
];
const CACHE_READ = 0.1;
const CACHE_WRITE_5M = 1.25;
const CACHE_WRITE_1H = 2.0;

function priceFor(model) {
  return PRICES.find((p) => p.match.test(model)) || null;
}

function costOf(u, price) {
  if (!price) return 0;
  const c = u.cache_creation || {};
  const w5 = c.ephemeral_5m_input_tokens || 0;
  const w1 = c.ephemeral_1h_input_tokens || 0;
  // Older transcripts only have the lump sum; treat it as 5 minute cache.
  const wLump = w5 + w1 === 0 ? u.cache_creation_input_tokens || 0 : 0;
  const perIn = price.in / 1e6;
  const perOut = price.out / 1e6;
  return (
    (u.input_tokens || 0) * perIn +
    (u.output_tokens || 0) * perOut +
    (u.cache_read_input_tokens || 0) * perIn * CACHE_READ +
    w5 * perIn * CACHE_WRITE_5M +
    w1 * perIn * CACHE_WRITE_1H +
    wLump * perIn * CACHE_WRITE_5M
  );
}

function projectsDir() {
  const base = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
  return path.join(base, 'projects');
}

function* transcripts(dir) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) yield* transcripts(full);
    else if (e.name.endsWith('.jsonl')) yield full;
  }
}

function collect(days) {
  const cutoff = days ? Date.now() - days * 86400000 : 0;
  const seen = new Set();
  const turns = [];
  const unknown = new Map();
  let files = 0;
  let duplicates = 0;

  for (const file of transcripts(projectsDir())) {
    files++;
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch {
      continue;
    }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      let o;
      try {
        o = JSON.parse(line);
      } catch {
        continue;
      }
      if (o.type !== 'assistant' || !o.message || !o.message.usage) continue;

      const model = o.message.model || '';
      // Synthetic turns are local placeholders, never billed.
      if (!model || model === '<synthetic>') continue;

      // The same turn is written again whenever a session is resumed or
      // forked, so count each message id only once.
      const id = o.message.id;
      if (id) {
        if (seen.has(id)) {
          duplicates++;
          continue;
        }
        seen.add(id);
      }

      const when = Date.parse(o.timestamp || '') || 0;
      if (cutoff && when && when < cutoff) continue;

      const price = priceFor(model);
      if (!price) unknown.set(model, (unknown.get(model) || 0) + 1);

      turns.push({
        model,
        label: price ? price.label : model,
        cost: costOf(o.message.usage, price),
        usage: o.message.usage,
        sidechain: !!o.isSidechain,
        session: o.sessionId || file,
        project: o.cwd ? path.basename(o.cwd) : path.basename(path.dirname(file)),
        when,
      });
    }
  }
  return { turns, files, duplicates, unknown };
}

function totals(turns) {
  const t = { input: 0, output: 0, cacheRead: 0, write5m: 0, write1h: 0 };
  for (const x of turns) {
    const u = x.usage;
    const c = u.cache_creation || {};
    const w5 = c.ephemeral_5m_input_tokens || 0;
    const w1 = c.ephemeral_1h_input_tokens || 0;
    t.input += u.input_tokens || 0;
    t.output += u.output_tokens || 0;
    t.cacheRead += u.cache_read_input_tokens || 0;
    // Keep the two cache tiers apart, or repricing comes out lower than the
    // real figure and the model you actually used looks cheaper than it was.
    t.write5m += w5 + (w5 + w1 === 0 ? u.cache_creation_input_tokens || 0 : 0);
    t.write1h += w1;
  }
  return t;
}

function repriceAll(t, price) {
  const perIn = price.in / 1e6;
  return (
    t.input * perIn +
    t.output * (price.out / 1e6) +
    t.cacheRead * perIn * CACHE_READ +
    t.write5m * perIn * CACHE_WRITE_5M +
    t.write1h * perIn * CACHE_WRITE_1H
  );
}

const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
const money = (n) => (n >= 0.01 || n === 0 ? '$' + n.toFixed(2) : '<$0.01');
const pad = (s, n) => String(s) + ' '.repeat(Math.max(0, n - String(s).length));
const padL = (s, n) => ' '.repeat(Math.max(0, n - String(s).length)) + String(s);
const bar = (frac) => '#'.repeat(Math.max(0, Math.round(frac * 24)));

function group(turns, keyOf) {
  const m = new Map();
  for (const t of turns) {
    const k = keyOf(t);
    const g = m.get(k) || { key: k, cost: 0, turns: 0 };
    g.cost += t.cost;
    g.turns++;
    m.set(k, g);
  }
  return [...m.values()].sort((a, b) => b.cost - a.cost);
}

function main() {
  const args = process.argv.slice(2);
  const all = args.includes('--all');
  const asJson = args.includes('--json');
  const di = args.indexOf('--days');
  const days = all ? 0 : di >= 0 ? Number(args[di + 1]) || 7 : 7;

  const { turns, files, duplicates, unknown } = collect(days);

  if (!files) {
    console.log('No transcripts found in ' + projectsDir());
    console.log('Nothing to report yet. Use Claude Code for a while and run this again.');
    return;
  }
  if (!turns.length) {
    console.log('No billable turns in the ' + (all ? 'whole history' : 'last ' + days + ' days') + '.');
    return;
  }

  const total = turns.reduce((s, t) => s + t.cost, 0);
  const sessions = new Set(turns.map((t) => t.session)).size;
  const helpers = turns.filter((t) => t.sidechain);
  const helperCost = helpers.reduce((s, t) => s + t.cost, 0);
  const t = totals(turns);

  if (asJson) {
    console.log(JSON.stringify({
      window: all ? 'all' : days + 'd',
      total, sessions, turns: turns.length, duplicatesSkipped: duplicates,
      byModel: group(turns, (x) => x.label),
      byProject: group(turns, (x) => x.project),
      helpers: { turns: helpers.length, cost: helperCost },
      tokens: t,
    }, null, 2));
    return;
  }

  const window = all ? 'whole history' : days === 1 ? 'last 24 hours' : 'last ' + days + ' days';
  console.log('');
  console.log('  orchestrate spend report (from fable-for-cheap)');
  console.log('  ' + window + ' · ' + plural(sessions, 'session') + ' · ' +
    turns.length.toLocaleString() + ' turns');
  console.log('');

  for (const g of group(turns, (x) => x.label)) {
    const share = g.cost / total;
    console.log('  ' + pad(g.key, 12) + padL(money(g.cost), 9) + '  ' +
      padL(Math.round(share * 100) + '%', 4) + '  ' + bar(share));
  }
  console.log('  ' + pad('', 12) + padL('-------', 9));
  console.log('  ' + pad('total', 12) + padL(money(total), 9));
  console.log('');

  const byProject = group(turns, (x) => x.project).slice(0, 5);
  if (byProject.length > 1) {
    console.log('  Where it went');
    byProject.forEach((g, i) => {
      console.log('   ' + (i + 1) + '. ' + pad(g.key.slice(0, 28), 30) +
        padL(money(g.cost), 9) + '   ' + g.turns + ' turns');
    });
    console.log('');
  }

  console.log('  Helpers (subagents)');
  if (helpers.length) {
    const onBig = helpers.filter((h) => /fable|opus/i.test(h.model));
    console.log('   ' + plural(helpers.length, 'turn') + ', ' + money(helperCost) +
      ' (' + Math.round((helperCost / total) * 100) + '% of spend)');
    if (onBig.length) {
      console.log('   ' + onBig.length + ' of them ran on an expensive model. Read-only ones should move to Haiku; loop-expert and loop-reviewer are meant to be on Opus.');
    } else {
      console.log('   All of them ran on a cheap model. This is what you want.');
    }
  } else {
    console.log('   None yet. Searches and reading are still being done by the main session.');
  }
  console.log('');

  console.log('  The same work, priced on one model throughout');
  for (const p of PRICES) {
    const c = repriceAll(t, p);
    const diff = total ? Math.round(((c - total) / total) * 100) : 0;
    const tag = c < total ? diff + '%' : '+' + diff + '%';
    console.log('   ' + pad(p.label, 12) + padL(money(c), 9) + '   ' + padL(tag, 6));
  }
  console.log('');
  console.log('  Read from ' + plural(files, 'transcript') + '. ' +
    duplicates.toLocaleString() + ' repeated turns skipped.');
  if (unknown.size) {
    console.log('  No price known for: ' + [...unknown.keys()].join(', ') +
      ' (counted as $0 - add it to PRICES at the top of this file).');
  }
  console.log('  Subscription users: these are the pay-as-you-go prices, so read them');
  console.log('  as how hard each model is leaning on your limit, not as a bill.');
  console.log('');
}

main();
