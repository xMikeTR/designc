#!/usr/bin/env node
'use strict';
// Rehearsal, no app and no model calls: what the audience will see when the live change is frozen.
//   node demo/showcase/rehearse.js [registry]   default: demo/showcase/registry (never written; works on a temp copy)
// Prints the gate after the change, the forecast the freeze confirmation will show, the budget verdict, and Run 1's
// forecast against actual. Computed the way the app's computeForecast does (renderer/app.js).
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const Core = require('../../renderer/core.js');
const Ledger = require('../../renderer/ledger.js');
const Headless = require('../../headless/index.js');

const SRC = path.resolve(process.argv[2] || path.join(__dirname, 'registry'));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-rehearse-'));
fs.cpSync(SRC, tmp, { recursive: true });

// The live edit: the two relationships in live/relationships.dsl, added before the end of the model block.
const modelPath = path.join(tmp, 'model', 'workspace.dsl');
const add = fs.readFileSync(path.join(__dirname, 'live', 'relationships.dsl'), 'utf8');
const before = fs.readFileSync(modelPath, 'utf8');
if (before.includes('"Reads booking status"')) { console.error('The change is already in this registry.'); process.exit(2); }
const after = before.replace(/\n  \}\n\}\s*$/, `\n${add}  }\n}\n`);
if (after === before) { console.error('Could not find the end of the model block.'); process.exit(2); }
fs.writeFileSync(modelPath, after);

const st = Headless.checkState(tmp);
if (st.error) { console.error(st.error); process.exit(2); }
console.log(`Gate after the change: ${st.gate.ready ? 'ready' : 'NOT READY'}${st.gate.clauses.length ? `\n  ${st.gate.clauses.map(c => c.text).join('\n  ')}` : ''}`);

const cfg = JSON.parse(fs.readFileSync(path.join(tmp, 'designc.json'), 'utf8')), fc = cfg.forecast || {};
const handovers = fs.readdirSync(path.join(tmp, 'handovers')).sort().map(id => ({ id, ...yaml.load(fs.readFileSync(path.join(tmp, 'handovers', id, 'handover.yaml'), 'utf8')) }));
const base = Core.latestHandoverModel(handovers);
const prev = Core.parse(fs.readFileSync(path.join(tmp, base.path), 'utf8'), { path: 'model/workspace.dsl' });
const reg = Headless.open(tmp);
if (reg.problems.length) console.log(`Registry problems: ${reg.problems.map(p => `${p.path}: ${p.msg}`).join("; ")}`);
const events = reg.ledger;
const forecast = Core.forecast({ before: prev, after: Core.parse(after, { path: 'model/workspace.dsl' }), history: Ledger.elementHistory(events, { window: fc.window || 10 }), minSamples: fc.minSamples || 3 });
const frozen = Core.freezeForecast(forecast, { currency: cfg.currency || 'GBP', baseline: base.id });
const bud = Core.budgetCheck(frozen, cfg.budget);

console.log(`\nFreeze confirmation (against ${base.id}):`);
console.log(Core.forecastSummary({ id: 'this handover', created: '', forecast: frozen, actual: null }).split('\n').filter(l => /^(Forecast|Covers)/.test(l)).map(l => `  ${l}`).join('\n'));
for (const l of bud.lines) console.log(`  ${bud.status === 'over' ? 'WARNING: ' : ''}${l}`);
console.log('  Per element:');
for (const e of frozen.elements) console.log(`    ${e.name.padEnd(20)} ${e.status === 'measured' ? `${e.cost.expected.toFixed(2)} up to ${e.cost.high.toFixed(2)} ${frozen.currency} (${e.samples} past handovers)` : e.status}`);

const last = handovers[handovers.length - 1];
console.log(`\nRun 1 (${last.id}), the Build table row:`);
console.log(Core.forecastSummary({ id: last.id, created: last.created, forecast: last.forecast, actual: Ledger.handoverActuals(events, last.id) }).split('\n').map(l => `  ${l}`).join('\n'));
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(st.gate.ready && bud.status !== 'over' && forecast.total ? 0 : 1);
