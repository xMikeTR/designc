#!/usr/bin/env node
'use strict';
// Builds demo/showcase/registry: the Fares sample with a history. Five delivered handovers with recorded spend, then
// "Run 1" (DEMO-1234, optimistic concurrency) frozen with a forecast and built, so Build shows forecast against actual.
// DEMO-1301 is left open for the live part: edit the model, freeze, and the confirmation prices the change.
//
//   node demo/showcase/seed.js          rewrite registry/ from ../fares-e2e/registry plus the history below
//
// Deterministic: the same script writes the same files. Handovers are built with Core.handoverPlan, as the app's freeze does.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const yaml = require('js-yaml');
const Core = require('../../renderer/core.js');
const Ledger = require('../../renderer/ledger.js');

const HERE = __dirname;
const SRC = path.join(HERE, '..', 'fares-e2e', 'registry');
const OUT = path.join(HERE, 'registry');
const BY = 'mike';

// ---------------------------------------------------------------- helpers
let seed = 20261218;
const rnd = () => { seed |= 0; seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const jitter = (x, pct) => x * (1 + (rnd() * 2 - 1) * pct);
let evN = 0;
const eventId = () => { const h = crypto.createHash('sha256').update(`showcase-${evN++}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const ts = (iso) => Date.parse(iso);
const addMin = (iso, m) => new Date(ts(iso) + m * 60000).toISOString();
const write = (rel, text) => { const p = path.join(OUT, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const copyDir = (from, to) => { fs.mkdirSync(to, { recursive: true }); for (const n of fs.readdirSync(from)) { const a = path.join(from, n), b = path.join(to, n); if (fs.statSync(a).isDirectory()) copyDir(a, b); else fs.copyFileSync(a, b); } };
// Prices in GBP per million tokens: what the pipeline would record as `cost`. designc only adds these up.
const PRICE = { sonnet: { in: 2.4, out: 12 }, haiku: { in: 0.8, out: 4 } };
const costOf = (model, tin, tout) => +((tin * PRICE[model].in + tout * PRICE[model].out) / 1e6).toFixed(4);

// ---------------------------------------------------------------- the model at each handover
// The final model is the Fares sample's. Earlier handovers had less of it; each step below takes one change away.
const FINAL = fs.readFileSync(path.join(SRC, 'model', 'workspace.dsl'), 'utf8');
const cut = (text, snippet) => { if (!text.includes(snippet)) throw new Error(`model snippet not found: ${snippet.slice(0, 60)}`); return text.replace(snippet, ''); };
const relBlock = (text, head) => { const i = text.indexOf(head); if (i < 0) throw new Error(`no relationship ${head}`); const j = text.indexOf('\n    }\n', i); return text.slice(text.lastIndexOf('\n', i) + 1, j + 7); };
const m6 = FINAL;                                                                                    // Run 1: optimistic concurrency
const m5 = m6.split('\n').filter(l => !l.includes('"d.concurrency" "optimistic"')).join('\n');      // H5: escalations write booking status
const m4 = cut(m5, relBlock(m5, 'escalations -> bookings'));                                         // H4: vendor submissions back off
const m3 = cut(cut(m4, '        "d.retry" "backoff"\n'), '        "d.retry.max" "1"\n');              // H3: surcharge rating retries
const m2 = cut(cut(m3, '        "d.retry" "fixed"\n'), '        "d.retry.max" "3"\n');                // H2: escalation queue
const m1 = cut(m2, relBlock(m2, 'api -> escalations'));                                              // H1: first handover

// Spend per element for one handover, in tokens (in, out) before jitter: an F# engine and a database cost more to change.
const PROFILE = {
  'Fares Portal': [520000, 95000], 'Fares API': [700000, 130000], 'Escalation Worker': [560000, 105000],
  'Bookings DB': [820000, 150000], 'Surcharge Engine': [640000, 120000], 'Weather Feed Adapter': [420000, 80000],
};

const HISTORY = [
  { date: '2026-09-08', req: 'DEMO-1150', title: 'Show the surcharge breakdown on the quote and keep it on the booking', model: m1,
    els: ['Fares Portal', 'Fares API', 'Surcharge Engine', 'Bookings DB'] },
  { date: '2026-09-22', req: 'DEMO-1172', title: 'Send bookings over the referral limit to an escalation queue and badge them in the portal', model: m2,
    els: ['Fares Portal', 'Fares API', 'Escalation Worker', 'Bookings DB'] },
  { date: '2026-10-06', req: 'DEMO-1188', title: 'Retry surcharge rating on transient failures and escalate repeated failures', model: m3,
    els: ['Fares API', 'Surcharge Engine', 'Escalation Worker'] },
  { date: '2026-10-20', req: 'DEMO-1195', title: 'Back off and retry weather feed submissions to the vendor', model: m4,
    els: ['Weather Feed Adapter', 'Surcharge Engine'] },
  { date: '2026-11-03', req: 'DEMO-1210', title: 'Escalation outcomes update the booking status shown to the traveller', model: m5,
    els: ['Escalation Worker', 'Bookings DB', 'Fares Portal', 'Fares API'] },
];
const RUN1 = { date: '2026-12-01', req: 'DEMO-1234', model: m6, els: ['Bookings DB', 'Escalation Worker', 'Fares API'] };

// ---------------------------------------------------------------- start from the Fares sample
fs.rmSync(OUT, { recursive: true, force: true });
copyDir(SRC, OUT);
fs.rmSync(path.join(OUT, 'ledger'), { recursive: true, force: true });
const cfg = JSON.parse(fs.readFileSync(path.join(OUT, 'designc.json'), 'utf8'));
Object.assign(cfg, { currency: 'GBP', forecast: { minSamples: 3, window: 10 }, budget: { cost: 15 } });
write('designc.json', JSON.stringify(cfg, null, 2) + '\n');
// D-0001 was checked and bound before Run 1.
write('decisions/D-0001.yaml', fs.readFileSync(path.join(SRC, 'decisions', 'D-0001.yaml'), 'utf8').replace(/^status: minted .*$/m, 'status: bound            # minted | checked | bound | superseded'));

const events = [];
const ev = (kind, iso, fields) => events.push({ kind, by: fields.by || BY, ...fields, schema_version: 1, event_id: eventId(), ts: ts(iso) });
const hash16 = s => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16);

function freeze({ date, req, title, model, decisions = [], forecast = null, at }) {
  const reqText = title
    ? yaml.dump({ id: req, title, source: `https://your-jira/browse/${req}`, version: 1, status: 'done' }, { lineWidth: 140 })
    : fs.readFileSync(path.join(OUT, 'requirements', `${req}.yaml`), 'utf8');
  const plan = Core.handoverPlan({
    date, now: at, by: BY, model: { path: 'model/workspace.dsl', text: model },
    requirements: [{ path: `requirements/${req}.yaml`, text: reqText }],
    decisions, forecast, yamlDump: o => yaml.dump(o),
  });
  for (const f of plan.files) write(f.path, f.text);
  const rev = plan.files[0].text.match(/^revision: r-(\w+)/m)[1];
  ev('gate', addMin(at, -2), { source: 'local', revision: `r-${rev}`, ready: true, verdict: hash16(`gate-${rev}`), clauses: [], findings: [], commit: null, dirty: false });
  ev('handover', at, { handover: plan.id, revision: `r-${rev}`, commit: null, dirty: false });
  return plan.id;
}

// One run over a handover's elements: a task per element, a rerun now and then, a trace row per task.
function build(id, els, startIso, runName, { shape = null } = {}) {
  ev('run_started', startIso, { by: 'pipeline', run: runName, handover: id });
  let t = startIso;
  els.forEach((el, i) => {
    const [bin, bout] = PROFILE[el];
    const s = shape ? shape[el] : jitter(1, 0.3);
    const reruns = shape ? (el === 'Bookings DB' ? 1 : 0) : (rnd() < 0.25 ? 1 : 0);
    const tin = Math.round(bin * s * (1 + 0.45 * reruns)), tout = Math.round(bout * s * (1 + 0.45 * reruns));
    const hin = Math.round(tin * 0.08), hout = Math.round(tout * 0.1);          // a small model for triage and summaries
    const sin = tin - hin, sout = tout - hout;
    const usage = [
      { model: 'claude-sonnet', tier: 'build', turns: 14 + Math.round(rnd() * 20), tokens_in: sin, tokens_out: sout, cost: costOf('sonnet', sin, sout), cache_read: Math.round(sin * 0.55), cache_write: Math.round(sin * 0.1) },
      { model: 'claude-haiku', tier: 'triage', turns: 3 + Math.round(rnd() * 4), tokens_in: hin, tokens_out: hout, cost: costOf('haiku', hin, hout) },
    ];
    const cost = +usage.reduce((a, u) => a + u.cost, 0).toFixed(4);
    const task = `T-${i + 1}`;
    t = addMin(t, 18 + Math.round(rnd() * 25));
    ev('task', t, { by: 'pipeline', task, status: 'passed', title: `${el}: implement the handover`, element: el, handover: id, run: runName,
      reruns, turns: usage.reduce((a, u) => a + u.turns, 0), tokens_in: tin, tokens_out: tout, cost, model: 'claude-sonnet', tier: 'build', usage });
    ev('trace', addMin(t, 1), { by: 'pipeline', run: runName, task, outcome: 'passed', bundle_id: null, models: ['claude-sonnet', 'claude-haiku'], procedures: [], tokens_in: tin, tokens_out: tout, cost });
  });
  t = addMin(t, 6);
  ev('run_ended', t, { by: 'pipeline', run: runName, handover: id, status: 'succeeded' });
  ev('handover_closed', addMin(t, 30), { handover: id, outcome: 'delivered' });
}

// ---------------------------------------------------------------- the history
HISTORY.forEach((h, i) => {
  const at = `${h.date}T09:30:00.000Z`;
  const id = freeze({ ...h, at });
  build(id, h.els, `${h.date}T10:00:00.000Z`, `run-h${i + 1}`);
});
// The history's requirements are done: they live in the handovers, not in requirements/.

// ---------------------------------------------------------------- Run 1: DEMO-1234, frozen with a forecast
const d1Text = fs.readFileSync(path.join(OUT, 'decisions', 'D-0001.yaml'), 'utf8');
ev('check', '2026-11-28T15:10:00.000Z', { check: 'cd behaviour && p compile --pproj Bookings.pproj >/dev/null && p check -tc tcOptimistic -s 10', outcome: 'pass', source: 'local', decision: 'D-0001', ms: 9800, exit_code: 0 });
ev('decision_promoted', '2026-11-28T15:12:00.000Z', { decision: 'D-0001' });
{
  const ordered = Ledger.order(events.map(e => ({ ...e, _ts: e.ts })));
  const history = Ledger.elementHistory(ordered, { window: 10 });
  const before = Core.parse(m5, { path: 'model/workspace.dsl' }), after = Core.parse(m6, { path: 'model/workspace.dsl' });
  const fc = Core.forecast({ before, after, history, minSamples: 3 });
  const prevId = events.filter(e => e.kind === 'handover').pop().handover;
  const frozen = Core.freezeForecast(fc, { currency: 'GBP', baseline: prevId });
  const at = `${RUN1.date}T09:30:00.000Z`;
  const id = freeze({ date: RUN1.date, req: RUN1.req, model: m6, at, forecast: frozen,
    decisions: [{ path: 'decisions/D-0001.yaml', text: d1Text }] });
  // The actual lands a little over the expected figure (one rerun on the database task), inside the high end.
  build(id, RUN1.els, `${RUN1.date}T10:00:00.000Z`, 'run-1', { shape: { 'Bookings DB': 0.98, 'Escalation Worker': 1.02, 'Fares API': 0.97 } });
  const actual = Ledger.handoverActuals(Ledger.order(events.map(e => ({ ...e, _ts: e.ts }))), id);
  console.log(`Run 1 ${id}: forecast ${frozen.cost.expected} (high ${frozen.cost.high}) GBP, actual ${actual.cost.toFixed(2)} GBP, ${frozen.coverage ? JSON.stringify(frozen.coverage) : ''}`);
}

// ---------------------------------------------------------------- the live part: DEMO-1301 and its draft screen
// The model is left as Run 1 froze it; the presenter adds live/relationships.dsl in the app (or `run.sh change`).
write('requirements/DEMO-1301.yaml', fs.readFileSync(path.join(HERE, 'live', 'DEMO-1301.yaml'), 'utf8'));
write('mockups/booking-status/spec.json', fs.readFileSync(path.join(HERE, 'live', 'booking-status.spec.json'), 'utf8'));

// ---------------------------------------------------------------- write the ledger
const byStream = {};
for (const e of events) { const s = (Ledger.KINDS[e.kind] || {}).stream || 'designc.jsonl'; (byStream[s] = byStream[s] || []).push(JSON.stringify(e)); }
for (const [s, lines] of Object.entries(byStream)) write(`ledger/${s}`, lines.join('\n') + '\n');
console.log(`Wrote ${events.length} ledger events and ${HISTORY.length + 1} handovers into ${path.relative(process.cwd(), OUT)}`);
