#!/usr/bin/env node
/* Headless check of the runtime module (renderer/runtime/): load a registry's model, run it for N simulated seconds with no UI, print JSON.
     node scripts/runtime-check.js <registry> [--seconds 60] [--traffic 1] [--cold]
     node scripts/runtime-check.js <registry> --explore
     node scripts/runtime-check.js <registry> --sweep droprows [--items 1,10,50,100,500,1000] [--from <element>]
   --explore walks the conditions the model allows over one simulated day (d.schedule, d.active, d.peak, d.items, the warehouse's autoSuspend, the scenarios) and prints the
   worst case found per check with its conditions, then what the model does not say (renderer/runtime/explore.js).
   --traffic n holds the "Traffic xn" spike on; --cold suspends everything that can go cold at the start (the first user of the morning).
   Quality scenarios come from <registry>/scenarios/*.yaml when that folder exists (this script reads them; the runtime only takes the list).
   --sweep <action> prints, instead of the JSON, the time of a toolbox action (Runtime.SCENARIOS, one with an `action`) for each count of items: as the
   design calls it, and as one batch call (every d.calls per-item edge flipped to once), with any quality scenario's time for a count of items.
   Prints {registry, seconds, metrics, findings, kinds, scenarios: [{id, status, value, why, path}]}. Exit 0 always: it reports, it gates nothing. */
const fs = require('fs'), path = require('path'), yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');

const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const reg = args.find((a, i) => !a.startsWith('--') && !['--seconds', '--traffic', '--sweep', '--items', '--from'].includes(args[i - 1]));
if (!reg) { console.error('usage: node scripts/runtime-check.js <registry> [--seconds 60] [--traffic 1] [--cold] [--explore] [--sweep <action> [--items 1,10,50] [--from <element>]]'); process.exit(2); }
const root = path.resolve(reg), seconds = Number(flag('--seconds', 60)), traffic = Number(flag('--traffic', 1));
if (!(seconds > 0) || !(traffic > 0)) { console.error('--seconds and --traffic must be positive numbers'); process.exit(2); }

let cfg = {};
try { cfg = JSON.parse(fs.readFileSync(path.join(root, 'designc.json'), 'utf8')); } catch { /* the default model path applies */ }
const modelPath = path.join(root, cfg.model || 'model/workspace.dsl');
if (!fs.existsSync(modelPath)) { console.error(`no model at ${modelPath}`); process.exit(2); }
const model = Core.parse(fs.readFileSync(modelPath, 'utf8'));
if (model.errors && model.errors.length) { console.error(`the model does not parse: ${JSON.stringify(model.errors[0])}`); process.exit(2); }

const dir = path.join(root, 'scenarios');
const scenarios = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /\.ya?ml$/.test(f)).sort().map(f => yaml.load(fs.readFileSync(path.join(dir, f), 'utf8'))).filter(s => s && s.id && s.artifact && s.attribute && s.measure) : [];

const rt = Runtime.load({ model, scenarios, });
if (args.includes('--explore')) {
  const r = require('../renderer/runtime/explore.js').run(rt), mark = { bad: '✗', unknown: '?', ok: '✓' };
  console.log(`explored ${r.stats.conditions} conditions (${r.stats.evaluations} distinct) over one simulated day in ${r.stats.ms} ms; rows tried: ${r.stats.rows.join(', ')}`);
  console.log('Worst found');
  for (const x of r.rows.filter(x => !x.key.startsWith('unk:'))) console.log(`  ${mark[x.status]} ${x.text}`);
  if (r.unknowns.length) { console.log('The model does not say'); for (const u of r.unknowns) console.log(`  ? ${u}`); }
  process.exit(0);
}
const sweepId = flag('--sweep', null);
if (sweepId) {
  const sc = Runtime.SCENARIOS.find(x => x.id === sweepId && x.action);
  if (!sc) { console.error(`--sweep ${sweepId}: not an action (known: ${Runtime.SCENARIOS.filter(x => x.action).map(x => x.id).join(', ')})`); process.exit(2); }
  const items = flag('--items', null) ? String(flag('--items')).split(',').map(Number) : undefined;
  if (items && !items.every(n => n >= 1)) { console.error('--items must be a comma list of counts of 1 or more'); process.exit(2); }
  const fromName = flag('--from', null), from = fromName ? [...rt.graph.nodes].find(n => n.name === fromName || n.id === fromName) : null;
  if (fromName && !from) { console.error(`--from ${fromName}: no such element`); process.exit(2); }
  const r = rt.sweep({ items, from: from && from.id });
  if (!r) { console.error('nothing sends traffic, so there is no action to time'); process.exit(2); }
  const f = n => Runtime.fmt(n), pad = (v, w) => String(v).padStart(w);
  console.log(`${sc.label} from ${r.name}: ${r.edges.length ? r.edges.map(e => `${e.name} is one call per item, ${e.fanout}`).join('; ') : 'no per-item edge, so batch is the same'}`);
  console.log(`${pad('rows', 6)} ${pad('as modelled', 14)} ${pad('calls', 7)} ${pad('batch', 12)} ${pad('calls', 6)}`);
  for (const x of r.rows) console.log(`${pad(f(x.items), 6)} ${pad(f(x.ms) + ' ms', 14)} ${pad(f(x.calls), 7)} ${pad(f(x.batchMs) + ' ms', 12)} ${pad(f(x.batchCalls), 6)}`);
  for (const l of r.limits) console.log(`limit ${l.id}: ${l.op} ${f(l.ms)} ms at ${f(l.items)} rows`);
  process.exit(0);
}
rt.state.mult = traffic;
if (args.includes('--cold')) rt.coldStart();
for (let i = 0; i < Math.round(seconds / Runtime.DT); i++) rt.step();

const round = v => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 100) / 100 : v === Infinity ? 'never catches up' : v);
const metrics = Object.fromEntries(Object.entries(rt.metrics()).map(([k, v]) => [k, round(v)]));
console.log(JSON.stringify({
  registry: reg, seconds, traffic, metrics,
  findings: rt.findings().map(([level, text]) => ({ level, text })),
  kinds: rt.kindsUsed(),
  scenarios: scenarios.map(s => { const r = rt.evaluate(s.id); return { id: s.id, status: r.status, value: round(r.value), why: r.why, path: r.path }; }),
}, null, 2));
