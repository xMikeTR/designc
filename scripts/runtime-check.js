#!/usr/bin/env node
/* Headless check of the runtime module (renderer/runtime/): load a registry's model, run it for N simulated seconds with no UI, print JSON.
     node scripts/runtime-check.js <registry> [--seconds 60] [--traffic 1] [--cold]
   --traffic n holds the "Traffic xn" spike on; --cold suspends everything that can go cold at the start (the first user of the morning).
   Quality scenarios come from <registry>/scenarios/*.yaml when that folder exists (this script reads them; the runtime only takes the list).
   Prints {registry, seconds, metrics, findings, kinds, scenarios: [{id, status, value, why, path}]}. Exit 0 always: it reports, it gates nothing. */
const fs = require('fs'), path = require('path'), yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const Runtime = require('../renderer/runtime/index.js');

const args = process.argv.slice(2), flag = (n, d) => { const i = args.indexOf(n); return i < 0 ? d : args[i + 1]; };
const reg = args.find((a, i) => !a.startsWith('--') && !['--seconds', '--traffic'].includes(args[i - 1]));
if (!reg) { console.error('usage: node scripts/runtime-check.js <registry> [--seconds 60] [--traffic 1] [--cold]'); process.exit(2); }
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
