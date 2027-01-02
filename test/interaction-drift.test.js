'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');

const model = (web, job) => Core.parse(`workspace { model {
  s = softwareSystem "S" {
    api = container "Api"
    web = container "Web"
    job = container "Job"
    web -> api "Calls" "HTTP" ${web}
    job -> api "Queues" "Bus" ${job}
  } } }`);
const props = k => (k ? `{ properties { "d.interaction" "${k}" } }` : '');
const ev = (file, line) => ({ file, line });
const edge = (from, to, kind, e = [ev('a.cs', 1)]) => ({ from, to, kind, label: 'x', tech: 't', evidence: e });

test('designed async with an HTTP call in code is reported with file and line', () => {
  const r = Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'sync', [ev('src/Web/Client.cs', 42), ev('src/Web/Other.cs', 7)])] });
  assert.deepEqual(r, [{ from: 'Web', to: 'Api', designed: 'async', built: 'sync', evidence: [{ file: 'src/Web/Client.cs', line: 42 }, { file: 'src/Web/Other.cs', line: 7 }], builtFrom: 'Web', builtTo: 'Api' }]);
  assert.match(Core.interactionText(r[0]), /Web -> Api: designed async, built sync \(src\/Web\/Client\.cs:42/);
});

test('reports in the other direction too', () => {
  const r = Core.interactionDrift(model('', props('sync')), { edges: [edge('Job', 'Api', 'async')] });
  assert.equal(r.length, 1); assert.equal(r[0].built, 'async');
});

test('matching kinds and undeclared interaction report nothing', () => {
  assert.deepEqual(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'async')] }), []);
  assert.deepEqual(Core.interactionDrift(model('', ''), { edges: [edge('Web', 'Api', 'async'), edge('Job', 'Api', 'sync')] }), []);
});

test('realtime and data edges, and pairs with no code edge, report nothing', () => {
  assert.deepEqual(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'realtime')] }), []);
  assert.deepEqual(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'data')] }), []);
  assert.deepEqual(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Job', 'Api', 'sync')] }), []);
});

test('several edges on a pair: reported only when none has the designed kind; a realtime edge on the pair stops the judgement', () => {
  assert.deepEqual(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'sync'), edge('Web', 'Api', 'async')] }), []);
  assert.equal(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'sync'), edge('Web', 'Api', 'sync', [ev('b.cs', 2)])] }).length, 1);
  assert.deepEqual(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'sync'), edge('Web', 'Api', 'realtime')] }), []);
});

test('no facts, no judgement; an unmapped code element is ignored', () => {
  assert.equal(Core.interactionDrift(model(props('async'), ''), null), null);
  assert.equal(Core.interactionDrift(model(props('async'), ''), {}), null);
  assert.equal(Core.interactionDrift(model(props('async'), ''), { edges: [edge('Nope', 'Api', 'sync')] }).length, 0);
});

test('interactionFor finds the finding by the drawn arrow; the agent context is empty without findings', () => {
  const list = Core.interactionDrift(model(props('async'), ''), { edges: [edge('Web', 'Api', 'sync')] });
  assert.ok(Core.interactionFor(list, 'Web', 'Api')); assert.equal(Core.interactionFor(list, 'Job', 'Api'), undefined);
  assert.deepEqual(Core.interactionDriftContext([]), {}); assert.deepEqual(Core.interactionDriftContext(null), {});
  assert.equal(Core.interactionDriftContext(list).callStyleDiffers.length, 1);
});

test('advisory: the gap status is the same with and without a finding', () => {
  const m = model(props('async'), '');
  const gs = cm => JSON.stringify(Core.gapStatus({ model: m, codeMap: cm, workItems: [], states: {} }));
  const built = Core.parse('workspace { model { s = softwareSystem "S" { api = container "Api"\n web = container "Web"\n job = container "Job"\n web -> api "Calls" } } }');
  assert.equal(gs({ built, facts: { edges: [edge('Web', 'Api', 'sync')] } }), gs({ built, facts: { edges: [edge('Web', 'Api', 'async')] } }));
});
