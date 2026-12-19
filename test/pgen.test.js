// PGen: the P draft from the fares demo model. Nothing here compiles P (the compiler is not available); it checks the text's
// structure, that it is deterministic and never overwrites, that renderer/pmodel.js reads it back, and the idioms it must use.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const PGen = require('../renderer/pgen.js');
const PModel = require('../renderer/pmodel.js');
const Domain = require('../renderer/domain.js');
const { main } = require('../scripts/designc-core.js');

const REG = path.join(__dirname, '..', 'demo', 'fares-e2e', 'registry');
const DSL = fs.readFileSync(path.join(REG, 'model', 'workspace.dsl'), 'utf8');
const model = text => Core.parse(text, { path: 'workspace.dsl' });
const fares = model(DSL);
const file = (d, tail) => d.files.find(f => f.path.endsWith(tail));
const text = (d, tail) => { const f = file(d, tail); assert.ok(f, `no file ending ${tail}`); return f.text; };
const all = d => d.files.map(f => f.text).join('\n');

test('default selection is every element on an async or d.delivery relationship', () => {
  const d = PGen.draft(fares, {});
  assert.deepEqual(Object.keys(d.mapping), ['Fares Platform/Escalation Worker', 'Fares Platform/Fares API', 'Fares Platform/Weather Feed Adapter', 'Weather Feed Vendor']); // keyed by the element's full label
  assert.deepEqual(d.mapping['Fares Platform/Fares API'], ['FaresAPI']);
  assert.ok(d.files.every(f => f.path.startsWith('behaviour/generated/re-fares-engine-async/')));
  assert.ok(file(d, '.pproj') && file(d, 'PSrc/Events.p') && file(d, 'PSpec/Safety.p') && file(d, 'PSpec/Liveness.p') && file(d, 'PTst/Tests.p'));
  assert.deepEqual(PGen.mappingLines(d.mapping)[1], 'Fares Platform/Fares API: d.p.machine "FaresAPI"');
});

test('pmodel.read finds the declared machines, events, specs and tests', () => {
  const d = PGen.draft(fares, {});
  const m = PModel.read(d.files);
  const names = k => m[k].map(x => x.name);
  for (const n of ['FaresAPI', 'EscalationWorker', 'WeatherFeedAdapter', 'WeatherFeedVendor', 'FaresAPIToEscalationWorkerLink', 'WeatherFeedAdapterToWeatherFeedVendorLink', 'TestDeclaredFaults', 'TestNoFaults']) assert.ok(names('machines').includes(n), n);
  for (const n of ['eSendsEscalation', 'eSendsEscalationApplied', 'eSubmitsWeatherFeedRun', 'eSubmitsWeatherFeedRunFailed', 'eSubmitsWeatherFeedRunGaveUp']) assert.ok(names('events').includes(n), n);
  assert.deepEqual(names('specs').sort(), ['SendsEscalationAtMostOnceEffect', 'SendsEscalationEventuallyHandled', 'SubmitsWeatherFeedRunAtMostOnceEffect', 'SubmitsWeatherFeedRunEventuallyHandled']);
  assert.deepEqual(names('tests'), ['tcDeclaredFaults', 'tcNoFaults']);
  assert.equal(m.projects.length, 1);
  assert.deepEqual(m.projects[0].files, ['./PSrc/', './PSpec/', './PTst/']);
  assert.equal(m.projects[0].name, 'ReFaresEngineAsync');
});

test('at-least-once relationships get a link that may deliver a message again', () => {
  const links = text(PGen.draft(fares, {}), 'PSrc/Links.p');
  for (const link of ['FaresAPIToEscalationWorkerLink', 'WeatherFeedAdapterToWeatherFeedVendorLink']) {
    const body = links.slice(links.indexOf(`machine ${link}`));
    assert.match(body.split(/\nmachine /)[0], /while \(extra < 2 && Fault\(\)\) \{\s*send target, e\w+, m;/);
  }
  assert.match(links, /fun Fault\(\) : bool \{\s*if \(!faults\) \{ return false; \}\s*if \(\$\) \{ return true; \}\s*return false;/);
});

test('d.retry.max bounds the sender: at most N retries, then it gives up', () => {
  const d = PGen.draft(fares, {});
  const adapter = text(d, 'PSrc/WeatherFeedAdapter.p');
  assert.match(adapter, /if \(attemptsSubmitsWeatherFeedRun\[k\] < 1\)/);
  assert.match(adapter, /announce eSubmitsWeatherFeedRunGaveUp, k;/);
  // the sync api -> surcharge call has d.retry fixed, d.retry.max 3
  const d2 = PGen.draft(fares, { elements: ['Fares API', 'Surcharge Engine'] });
  assert.match(text(d2, 'PSrc/FaresAPI.p'), /if \(attemptsRatesLayer\[k\] < 3\)/);
  // the link of a retry path may lose the request or its answer
  const link = text(d2, 'PSrc/Links.p');
  assert.match(link, /if \(Fault\(\)\) \{[^}]*send sender, eRatesLayerFailed, m\.id;\s*return;/);
  assert.match(link, /send sender, eRatesLayerAcked, m\.id;/);
  assert.ok(!/extra/.test(link), 'a sync retry link has no at-least-once duplicates');
});

test('safety spec for an idempotent at-least-once consumer; liveness spec has a hot state', () => {
  const d = PGen.draft(fares, {});
  const safe = text(d, 'PSpec/Safety.p');
  assert.match(safe, /spec SendsEscalationAtMostOnceEffect observes eSendsEscalationApplied \{/);
  assert.match(safe, /assert !\(k in applied\), format\(/);
  const live = text(d, 'PSpec/Liveness.p');
  assert.match(live, /spec SendsEscalationEventuallyHandled observes eSendsEscalationRequested, eSendsEscalationApplied \{/);
  assert.equal((live.match(/\bhot state Pending\b/g) || []).length, 2);
  assert.match(live, /spec SubmitsWeatherFeedRunEventuallyHandled observes [^{]*eSubmitsWeatherFeedRunGaveUp \{/);
  // the consumer dedupes, because d.idempotent is yes
  assert.match(text(d, 'PSrc/EscalationWorker.p'), /if \(m\.id in seenSendsEscalation\) \{ return; \}/);
});

test('a non-idempotent at-least-once consumer is a note, with no at-most-once spec', () => {
  const dsl = DSL.replace(/("d\.delivery" "at-least-once"\s*)"d\.idempotent" "yes"/, '$1"d.idempotent" "no"');
  assert.notEqual(dsl, DSL);
  const d = PGen.draft(model(dsl), {});
  assert.ok(d.notes.some(n => /Fares API -> Escalation Worker.*applies it twice/.test(n)));
  assert.ok(!/SendsEscalationAtMostOnceEffect/.test(all(d)));
  assert.ok(!/seenSendsEscalation/.test(text(d, 'PSrc/EscalationWorker.p')));
  assert.match(text(d, 'PSpec/Liveness.p'), /SendsEscalationEventuallyHandled/);
});

test('at-most-once drops and gets no liveness spec; exactly-once is a plain send', () => {
  const dsl = DSL.replace('"d.delivery" "at-least-once"\n        "d.idempotent" "yes"\n      }\n    }\n    surcharge', '"d.delivery" "at-most-once"\n      }\n    }\n    surcharge');
  assert.notEqual(dsl, DSL);
  const d = PGen.draft(model(dsl), {});
  assert.match(text(d, 'PSrc/Links.p'), /at-most-once: the message may be dropped/);
  assert.ok(!/SendsEscalationEventuallyHandled/.test(all(d)));
  const dsl2 = DSL.replace('"d.delivery" "at-least-once"\n        "d.idempotent" "yes"\n      }\n    }\n    surcharge', '"d.delivery" "exactly-once"\n      }\n    }\n    surcharge');
  const d2 = PGen.draft(model(dsl2), {});
  assert.ok(!/FaresAPIToEscalationWorkerLink/.test(all(d2)));
  assert.match(text(d2, 'PTst/TestDriver.p'), /cFaresAPI\.outSendsEscalation = iEscalationWorker;/);
});

test('a domain pack event types the payload with the pack fields and nothing else', () => {
  const pack = Domain.read(fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'domain-registry', 'domain', 'fares.yaml'), 'utf8'), yaml.load, 'fares').pack;
  const dsl = DSL.replace('"d.interaction" "async"\n        "d.delivery" "at-least-once"\n        "d.idempotent" "yes"\n      }\n    }\n    surcharge', '"d.interaction" "async"\n        "d.delivery" "at-least-once"\n        "d.idempotent" "yes"\n        "d.message" "BookingBound"\n      }\n    }\n    surcharge');
  assert.notEqual(dsl, DSL);
  const d = PGen.draft(model(dsl), { domain: pack });
  const ev = text(d, 'PSrc/Events.p');
  assert.match(ev, /type tMoney = \(amount: float, currency: string\);/);
  assert.match(ev, /type tBookingBound = \(booking: int, fee: tMoney\);/);
  assert.match(ev, /event eBookingBound: tBookingBound;/);
  // the gate's own reader sees exactly the pack's fields
  const pev = Domain.pEvents(d.files.filter(f => f.path.endsWith('.p')));
  assert.deepEqual(pev.get('eBookingBound').fields, ['booking', 'fee']);
  // keyed on the ref (an int), and the Mk function sets it
  assert.match(ev, /fun MkBookingBound\(id: int\) : tBookingBound \{\s*var m: tBookingBound;\s*m\.booking = id;/);
  // without the pack the payload is a placeholder, with a note
  const d0 = PGen.draft(model(dsl), {});
  assert.ok(d0.notes.some(n => /d\.message BookingBound is not in the domain pack/.test(n)));
});

test('the same input gives the same bytes', () => {
  const a = PGen.draft(fares, {}), b = PGen.draft(model(DSL), {});
  assert.deepEqual(a, b);
  assert.equal(PGen.designDoc(fares, {}), PGen.designDoc(model(DSL), {}));
});

test('generated P stays within the idioms of p-ref', () => {
  const t = all(PGen.draft(fares, {}));
  const code = PModel.blank(t);
  assert.equal((code.match(/\{/g) || []).length, (code.match(/\}/g) || []).length, 'balanced braces');
  assert.equal((code.match(/\(/g) || []).length, (code.match(/\)/g) || []).length, 'balanced parentheses');
  for (const bad of [/\bconst\b/, /\bswitch\b/, /!in\b/, /\bnot in\b/, /\bself\b/, /\bvar \w+: [^;]*=/]) assert.ok(!bad.test(code), String(bad));
  // `var` only at the top of a body: no var line follows a statement line in the same body
  for (const f of PGen.draft(fares, {}).files.filter(f => f.path.endsWith('.p'))) {
    const lines = PModel.blank(f.text).split('\n');
    lines.forEach((l, i) => {
      if (!/^\s+var \w+:/.test(l) || /^  var /.test(l)) return; // machine-level vars (2 spaces) are fine
      for (let j = i - 1; j >= 0; j--) {
        const p = lines[j].trim();
        if (!p || /^var /.test(p)) continue;
        assert.ok(/[{(]$/.test(p) || /^(entry|on .* do .*|fun .*)\{$/.test(p), `${f.path}:${i + 1}: var after a statement`);
        break;
      }
    });
  }
});

test('an unknown element is a note; nothing selected drafts nothing', () => {
  const d = PGen.draft(fares, { elements: ['Nope'] });
  assert.deepEqual(d.files, []);
  assert.ok(d.notes.some(n => /No element is called "Nope"/.test(n)));
  const d2 = PGen.draft(fares, { elements: ['Fares Portal', 'Traveller'] });
  assert.ok(d2.files.length);
  assert.equal(PGen.draft(model('workspace "x" {\n model {\n a = softwareSystem "A"\n }\n}'), {}).files.length, 0);
});

test('design doc has the sections PeasyAI expects, with the properties and the declared semantics', () => {
  const doc = PGen.designDoc(fares, {});
  for (const h of ['## Introduction', '**Assumptions:**', '## Components', '### Source Components', '### Test Components', '## Interactions', '## Specifications', '## Test Scenarios']) assert.ok(doc.includes(h), h);
  assert.match(doc, /\*\*SendsEscalationAtMostOnceEffect\*\* \(safety property\)/);
  assert.match(doc, /\*\*SubmitsWeatherFeedRunEventuallyHandled\*\* \(liveness property\)/);
  assert.match(doc, /is at-least-once: the Link may deliver a message again/);
  assert.match(doc, /retries eSubmitsWeatherFeedRun \(backoff\) at most 1 time/);
  assert.match(doc, /\*\*Payload:\*\* `id` \(int, the key\), `detail` \(string\)/);
});

test('p-draft CLI writes only files that are absent, prints the mapping, and --doc writes nothing', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pgen-'));
  fs.cpSync(REG, path.join(dir, 'reg'), { recursive: true });
  const reg = path.join(dir, 'reg');
  const run = async args => { const out = [], err = []; const code = await main(args, { log: s => out.push(s), err: s => err.push(s) }); return { code, out: out.join('\n'), err: err.join('\n') }; };
  const gen = path.join(reg, 'behaviour', 'generated', 're-fares-engine-async');
  // doc: no files
  let r = await run(['p-draft', reg, '--doc']);
  assert.equal(r.code, 0); assert.match(r.out, /^# RE Fares Engine/); assert.ok(!fs.existsSync(gen));
  r = await run(['p-draft', reg]);
  assert.equal(r.code, 0);
  assert.match(r.out, /wrote behaviour\/generated\/re-fares-engine-async\/PSrc\/FaresAPI\.p/);
  assert.match(r.out, /Fares API: d\.p\.machine "FaresAPI"/);
  assert.ok(fs.existsSync(path.join(gen, 'ReFaresEngineAsync.pproj')));
  // hand edit survives a second run
  const mine = path.join(gen, 'PSrc', 'FaresAPI.p');
  fs.writeFileSync(mine, '// hand-written\n');
  r = await run(['p-draft', reg]);
  assert.match(r.out, /kept behaviour\/generated\/re-fares-engine-async\/PSrc\/FaresAPI\.p/);
  assert.equal(fs.readFileSync(mine, 'utf8'), '// hand-written\n');
  // the existing hand-written P is untouched
  assert.ok(fs.readFileSync(path.join(reg, 'behaviour', 'bookings-writes.p'), 'utf8').includes('BookingsDb'));
  // --out writes under another folder; --elements narrows
  const out2 = path.join(dir, 'elsewhere');
  r = await run(['p-draft', reg, '--elements', 'Fares API,Surcharge Engine', '--out', out2]);
  assert.equal(r.code, 0);
  assert.ok(fs.existsSync(path.join(out2, 'behaviour', 'generated', 'fares-api-surcharge-engine', 'PSrc', 'SurchargeEngine.p')));
  r = await run(['p-draft', path.join(dir, 'missing')]);
  assert.equal(r.code, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});
