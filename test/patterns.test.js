const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const V = require('../renderer/canvas/vocabulary.js');
const AR = require('../renderer/canvas/agentic-rules.js');
const R = require('../renderer/canvas/review.js');
const P = require('../renderer/patterns.js');
Core.registerProperties(V.coreSpecs()); Core.registerRules(AR.makeRules(Core));

// One system holding containers; `people` are outside it. el: [id, name, tech, [tags], {props}]; rel: [a, b, description, {props}, technology].
const q = s => JSON.stringify(s);
function build(els, rels = [], people = []) {
  const props = o => (o && Object.keys(o).length ? ` {\n properties {\n${Object.entries(o).map(([k, v]) => `  ${q(k)} ${q(String(v))}`).join('\n')}\n }\n}` : '');
  const tags = t => (t && t.length ? q(t.join(',')) : '""');
  const body = els.map(([id, name, tech, t, p]) => `${id} = container ${q(name)} "" ${q(tech || '')} ${tags(t)}${props(p)}`).join('\n');
  const ppl = people.map(([id, name]) => `${id} = person ${q(name)}`).join('\n');
  const rl = rels.map(([a, b, d, p, tech]) => `${a} -> ${b} ${q(d || '')}${tech ? ' ' + q(tech) : ''}${props(p)}`).join('\n');
  const m = Core.parse(`workspace { model {\n${ppl}\nsys = softwareSystem "Sys" {\n${body}\n}\n${rl}\n} }`);
  assert.deepEqual(m.errors, [], 'fixture parses');
  return m;
}
const names = (m, x) => x.elements.map(i => m.elements.get(i).name).sort();
const find = (m, id, opts) => P.match(m, opts).filter(x => x.pattern === id);
const conf = (m, id, opts) => find(m, id, opts).map(x => x.confidence);

test('every catalogue entry has a name, a why, a trade-off and a senior question, and a detector', () => {
  assert.ok(P.CATALOGUE.length >= 20);
  for (const p of P.CATALOGUE) { for (const k of ['id', 'name', 'why', 'tradeoff', 'question']) assert.ok(p[k], `${p.id} ${k}`); assert.match(p.question, /\?$/); }
  assert.deepEqual(P.CATALOGUE.filter(p => p.antiPattern).map(p => p.id), ['shared-database']);
  assert.equal(new Set(P.CATALOGUE.map(p => p.id)).size, P.CATALOGUE.length);
  assert.deepEqual(P.match(null), []);
});

test('an empty or plain model matches nothing', () => {
  assert.deepEqual(P.match(build([['a', 'Web', 'React'], ['b', 'Api', '.NET']], [['a', 'b', 'Calls']])), []);
});

const topic = ['t', 'Orders topic', 'Azure Service Bus topic', ['Queue']];
test('pubsub: topic with a publisher and two subscribers matches', () => {
  const m = build([['p', 'Orders', '.NET'], topic, ['s1', 'Billing', '.NET'], ['s2', 'Shipping', '.NET']], [['p', 't', 'Publishes OrderPlaced'], ['t', 's1', 'Delivers'], ['t', 's2', 'Delivers']]);
  const [x] = find(m, 'pubsub'); assert.equal(x.confidence, 'match');
  assert.deepEqual(names(m, x), ['Billing', 'Orders', 'Orders topic', 'Shipping']); assert.ok(x.evidence.length >= 2);
});
test('pubsub: consumers drawn into the queue are recognised; one subscriber is not pubsub', () => {
  const m = build([['p', 'Orders', '.NET'], topic, ['s1', 'Billing', '.NET'], ['s2', 'Shipping', '.NET']], [['p', 't', 'Publishes'], ['s1', 't', 'Subscribes to'], ['s2', 't', 'Consumes from']]);
  assert.deepEqual(conf(m, 'pubsub'), ['match']);
  const one = build([['p', 'Orders', '.NET'], topic, ['s1', 'Billing', '.NET']], [['p', 't', 'Publishes'], ['t', 's1', 'Delivers']]);
  assert.deepEqual(find(one, 'pubsub'), []);
});
test('pubsub: a plain queue with two consumers is only possible and says what is missing', () => {
  const m = build([['p', 'Orders', '.NET'], ['t', 'Work', '', ['Queue']], ['s1', 'A', '.NET'], ['s2', 'B', '.NET']], [['p', 't', 'Sends'], ['t', 's1', ''], ['t', 's2', '']]);
  const [x] = find(m, 'pubsub'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /topic/);
});

const dom = fields => [{ events: [{ name: 'OrderPlaced', fields: fields.map(name => ({ name })) }] }];
const msgModel = () => build([['p', 'Orders', '.NET'], ['t', 'Bus', 'Kafka', ['Queue']]], [['p', 't', 'Publishes', { 'd.message': 'OrderPlaced', 'd.interaction': 'async' }]]);
test('event notification vs event-carried state transfer come only from a pinned payload', () => {
  const m = msgModel();
  assert.deepEqual(find(m, 'event-notification'), []); assert.deepEqual(find(m, 'event-carried-state'), []);
  assert.deepEqual(conf(m, 'event-notification', { domain: dom(['orderId']) }), ['match']);
  assert.deepEqual(find(m, 'event-carried-state', { domain: dom(['orderId']) }), []);
  assert.deepEqual(conf(m, 'event-carried-state', { domain: dom(['orderId', 'customer', 'lines', 'total']) }), ['match']);
  assert.deepEqual(find(m, 'event-notification', { domain: dom(['orderId', 'customer', 'lines', 'total']) }), []);
  const beh = [{ path: 'b.p', text: 'type OrderPlacedT = (orderId: string, a: string, b: string, c: string);\nevent eOrderPlaced: OrderPlacedT;' }];
  assert.deepEqual(conf(m, 'event-carried-state', { behaviour: beh }), ['match']);
});

test('outbox: writes a store and publishes, with and without an outbox in the model', () => {
  const base = [['s', 'Orders', '.NET'], ['d', 'Orders DB', 'SQL', ['Database']], ['b', 'Bus', 'Kafka', ['Queue']]];
  const rels = [['s', 'd', 'Writes'], ['s', 'b', 'Publishes']];
  const [poss] = find(build(base, rels), 'outbox'); assert.equal(poss.confidence, 'possible'); assert.match(poss.missing[0], /outbox/);
  const m = build([...base, ['r', 'Outbox relay', '.NET']], [...rels, ['r', 'd', 'Reads outbox'], ['r', 'b', 'Publishes']]);
  assert.ok(find(m, 'outbox').some(x => x.confidence === 'match'));
  assert.deepEqual(find(build([base[0], base[1]], [['s', 'd', 'Writes']]), 'outbox'), []);
});

test('idempotent consumer needs d.idempotent: yes on the path', () => {
  const els = [['p', 'Orders', '.NET'], ['t', 'Bus', 'Kafka topic', ['Queue']], ['c', 'Billing', '.NET']];
  const yes = build(els, [['p', 't', 'Publishes'], ['t', 'c', 'Delivers', { 'd.idempotent': 'yes' }]]);
  const [x] = find(yes, 'idempotent-consumer'); assert.equal(x.confidence, 'match'); assert.match(x.missing[0], /dedupe key/);
  assert.deepEqual(find(build(els, [['p', 't', 'Publishes'], ['t', 'c', 'Delivers', { 'd.idempotent': 'no' }]]), 'idempotent-consumer'), []);
});

test('competing consumers: queue consumer with instances >= 2 matches, topic and single instance do not', () => {
  const mk = (n, t = ['Queue']) => build([['p', 'Orders', '.NET'], ['q', 'Jobs', 'RabbitMQ', t], ['c', 'Worker', '.NET', [], n ? { 'd.instances': n } : {}]], [['p', 'q', 'Sends'], ['q', 'c', 'Delivers']]);
  assert.deepEqual(conf(mk(3), 'competing-consumers'), ['match']);
  assert.deepEqual(find(mk(1), 'competing-consumers'), []);
  assert.deepEqual(find(mk(3, ['Topic']), 'competing-consumers'), []);
  const w = build([['q', 'Jobs', 'RabbitMQ', ['Queue']], ['c', 'Image workers', '.NET']], [['q', 'c', 'Delivers']]);
  const [x] = find(w, 'competing-consumers'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /d.instances/);
});

test('dead letter: a DLQ element matches; retries with no DLQ is possible', () => {
  const m = build([['q', 'Jobs', 'RabbitMQ', ['Queue']], ['d', 'Jobs dead-letter queue', 'RabbitMQ'], ['c', 'Worker', '.NET']], [['q', 'd', 'Moves failed to'], ['q', 'c', 'Delivers']]);
  assert.deepEqual(conf(m, 'dead-letter'), ['match']);
  const r = build([['q', 'Jobs', 'RabbitMQ', ['Queue']], ['c', 'Worker', '.NET']], [['q', 'c', 'Delivers', { 'd.retry': 'fixed' }]]);
  const [x] = find(r, 'dead-letter'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /dead-letter/);
  assert.deepEqual(find(build([['q', 'Jobs', 'RabbitMQ', ['Queue']], ['c', 'Worker', '.NET']], [['q', 'c', 'Delivers']]), 'dead-letter'), []);
});

test('saga: a named orchestrator calling two services matches; compensation alone is possible', () => {
  const m = build([['o', 'Order saga orchestrator', 'Temporal'], ['a', 'Payments', '.NET'], ['b', 'Stock', '.NET']], [['o', 'a', 'Charges'], ['o', 'b', 'Reserves']]);
  assert.deepEqual(conf(m, 'saga'), ['match']);
  const c = build([['a', 'Payments', '.NET'], ['b', 'Stock', '.NET']], [['a', 'b', 'Compensates by releasing stock']]);
  const [x] = find(c, 'saga'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /coordinates|sequence/);
  assert.deepEqual(find(build([['a', 'Payments', '.NET'], ['b', 'Stock', '.NET']], [['a', 'b', 'Calls']]), 'saga'), []);
});

test('cqrs: separate command and query stores match; a read model alone is possible', () => {
  const els = [['c', 'Order commands', '.NET'], ['q', 'Order queries', '.NET'], ['w', 'Write DB', 'SQL', ['Database']], ['r', 'Read DB', 'Mongo', ['Database']]];
  assert.deepEqual(conf(build(els, [['c', 'w', 'Writes'], ['q', 'r', 'Reads']]), 'cqrs'), ['match']);
  assert.deepEqual(conf(build(els, [['c', 'w', 'Writes'], ['q', 'w', 'Reads']]), 'cqrs'), ['possible']);
  const [x] = find(build([['p', 'Order projection', '.NET']]), 'cqrs'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /write side/);
  assert.deepEqual(find(build([['a', 'Orders', '.NET']]), 'cqrs'), []);
});

test('event sourcing: an event store matches; a store named for events is possible', () => {
  assert.deepEqual(conf(build([['e', 'Order event store', 'EventStoreDB', ['Database']]]), 'event-sourcing'), ['match']);
  const [x] = find(build([['e', 'Events DB', 'SQL', ['Database']]]), 'event-sourcing'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /append-only/);
  assert.deepEqual(find(build([['e', 'Orders DB', 'SQL', ['Database']]]), 'event-sourcing'), []);
});

test('load levelling: a buffer-described queue matches; a queue behind a sync caller is possible; a topic is not', () => {
  const els = [['w', 'Web', 'React'], ['p', 'Intake API', '.NET'], ['q', 'Intake queue', 'Service Bus', ['Queue']], ['c', 'Processor', '.NET']];
  const sync = [['w', 'p', 'Submits'], ['p', 'q', 'Enqueues'], ['q', 'c', 'Delivers']];
  const [poss] = find(build(els, sync), 'load-levelling'); assert.equal(poss.confidence, 'possible'); assert.match(poss.missing[0], /absorb bursts/);
  assert.deepEqual(conf(build(els, [['w', 'p', 'Submits'], ['p', 'q', 'Buffers spikes'], ['q', 'c', 'Delivers']]), 'load-levelling'), ['match']);
  assert.deepEqual(find(build([['p', 'Intake API', '.NET'], ['q', 'Intake topic', 'SNS topic', ['Queue']], ['c', 'Processor', '.NET']], [['p', 'q', 'Sends'], ['q', 'c', 'Delivers']]), 'load-levelling'), []);
});

test('api gateway: routes to two services matches; named but routing to one is possible', () => {
  const els = [['g', 'API Gateway', 'Kong'], ['a', 'Orders', '.NET'], ['b', 'Users', '.NET'], ['w', 'Web', 'React']];
  assert.deepEqual(conf(build(els, [['w', 'g', 'Calls'], ['g', 'a', 'Routes'], ['g', 'b', 'Routes']]), 'api-gateway'), ['match']);
  const [x] = find(build(els, [['w', 'g', 'Calls'], ['g', 'a', 'Routes']]), 'api-gateway'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /two backend/);
  assert.deepEqual(find(build(els.slice(1), [['w', 'a', 'Calls']]), 'api-gateway'), []);
  assert.deepEqual(find(build([['g', 'LLM Gateway', 'LiteLLM'], ['a', 'Agent', '.NET']], [['a', 'g', 'Calls']]), 'api-gateway'), []);
});

test('bff: named backend for frontend with a caller matches; without a caller is possible', () => {
  assert.deepEqual(conf(build([['w', 'Mobile app', 'Swift'], ['b', 'Mobile BFF', '.NET']], [['w', 'b', 'Calls']]), 'bff'), ['match']);
  const [x] = find(build([['b', 'Mobile BFF', '.NET']]), 'bff'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /client/);
  assert.deepEqual(find(build([['b', 'Orders', '.NET']]), 'bff'), []);
});

test('cache-aside: service on cache and store is possible, matches when the miss path is named', () => {
  const els = [['s', 'Catalogue', '.NET'], ['c', 'Cache', 'Redis', ['Cache']], ['d', 'Catalogue DB', 'SQL', ['Database']]];
  const [poss] = find(build(els, [['s', 'c', 'Reads'], ['s', 'd', 'Reads']]), 'cache-aside'); assert.equal(poss.confidence, 'possible'); assert.match(poss.missing[0], /invalidates/);
  assert.deepEqual(conf(build(els, [['s', 'c', 'Reads first'], ['s', 'd', 'Reads on cache miss, then populates']]), 'cache-aside'), ['match']);
  assert.deepEqual(find(build([els[0], els[1]], [['s', 'c', 'Reads']]), 'cache-aside'), []);
});

test('circuit breaker: only from named evidence, or a fallback as possible', () => {
  assert.deepEqual(conf(build([['a', 'Api', '.NET + Polly'], ['b', 'Vendor client', '.NET']], [['a', 'b', 'Calls']]), 'circuit-breaker'), ['match']);
  assert.deepEqual(conf(build([['a', 'Api', '.NET'], ['b', 'Vendor', '']], [['a', 'b', 'Calls with Polly circuit breaker']]), 'circuit-breaker'), ['match']);
  const [x] = find(build([['a', 'Api', '.NET'], ['b', 'Vendor', '']], [['a', 'b', 'Calls, with a fallback to cache']]), 'circuit-breaker'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /circuit breaker/);
  assert.deepEqual(find(build([['a', 'Api', '.NET'], ['b', 'Vendor', '']], [['a', 'b', 'Calls']]), 'circuit-breaker'), []);
});

test('retry with backoff: backoff matches, fixed is possible, none is nothing', () => {
  const r = p => build([['a', 'Api', '.NET'], ['b', 'Vendor', '']], [['a', 'b', 'Calls', p]]);
  const [m1] = find(r({ 'd.retry': 'backoff' }), 'retry-backoff'); assert.equal(m1.confidence, 'match'); assert.match(m1.missing[0], /retry.max/);
  assert.equal(find(r({ 'd.retry': 'backoff', 'd.retry.max': 3 }), 'retry-backoff')[0].missing, undefined);
  const [m2] = find(r({ 'd.retry': 'fixed' }), 'retry-backoff'); assert.equal(m2.confidence, 'possible'); assert.match(m2.missing[0], /growing delay/);
  assert.deepEqual(find(r({ 'd.retry': 'none' }), 'retry-backoff'), []);
});

test('anti-corruption layer: translating adapter to an external matches; plain adapter is possible', () => {
  const ext = ['x', 'Vendor', '', ['External']];
  assert.deepEqual(conf(build([['s', 'Orders', '.NET'], ['a', 'Vendor anti-corruption layer', '.NET'], ext], [['s', 'a', 'Calls'], ['a', 'x', 'Calls']]), 'acl'), ['match']);
  const [p] = find(build([['s', 'Orders', '.NET'], ['a', 'Vendor adapter', '.NET'], ext], [['s', 'a', 'Calls'], ['a', 'x', 'Calls']]), 'acl'); assert.equal(p.confidence, 'possible'); assert.match(p.missing[0], /translates/);
  assert.deepEqual(find(build([['s', 'Orders', '.NET'], ext], [['s', 'x', 'Calls']]), 'acl'), []);
});

test('strangler: named facade matches; a router to legacy and new is possible; legacy alone is nothing', () => {
  assert.deepEqual(conf(build([['f', 'Strangler facade', 'YARP'], ['l', 'Legacy app', '.NET'], ['n', 'New orders', '.NET']], [['f', 'l', 'Routes'], ['f', 'n', 'Routes']]), 'strangler'), ['match']);
  const [x] = find(build([['f', 'Edge router', 'YARP'], ['l', 'Legacy app', '.NET'], ['n', 'New orders', '.NET']], [['f', 'l', 'Routes'], ['f', 'n', 'Routes']]), 'strangler'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /replacing/);
  assert.deepEqual(find(build([['l', 'Legacy app', '.NET'], ['n', 'New orders', '.NET']], [['n', 'l', 'Calls']]), 'strangler'), []);
});

test('database per service vs shared database', () => {
  const els = [['a', 'Orders', '.NET'], ['b', 'Billing', '.NET'], ['da', 'Orders DB', 'SQL', ['Database']], ['db', 'Billing DB', 'SQL', ['Database']]];
  const own = build(els, [['a', 'da', 'Writes'], ['b', 'db', 'Writes']]);
  assert.deepEqual(conf(own, 'db-per-service'), ['match']); assert.deepEqual(find(own, 'shared-database'), []);
  const shared = build([els[0], els[1], els[2]], [['a', 'da', 'Writes'], ['b', 'da', 'Writes']]);
  const [s] = find(shared, 'shared-database'); assert.equal(s.confidence, 'match'); assert.equal(P.entry('shared-database').antiPattern, true);
  assert.match(P.describe(s), /anti-pattern/); assert.deepEqual(find(shared, 'db-per-service'), []);
  const ro = build([els[0], els[1], els[2]], [['a', 'da', 'Writes orders'], ['b', 'da', 'Reads orders for reports']]);
  const [r] = find(ro, 'shared-database'); assert.equal(r.confidence, 'possible'); assert.match(r.missing[0], /only reads/);
  assert.deepEqual(find(build([els[0], els[2]], [['a', 'da', 'Writes']]), 'db-per-service'), []);
});

test('sidecar: named matches, a bare Envoy is possible', () => {
  assert.deepEqual(conf(build([['s', 'Orders', '.NET'], ['c', 'Dapr sidecar', 'Dapr']], [['s', 'c', 'Calls']]), 'sidecar'), ['match']);
  const [x] = find(build([['e', 'Envoy', 'Envoy proxy']]), 'sidecar'); assert.equal(x.confidence, 'possible'); assert.match(x.missing[0], /beside a service/);
  assert.deepEqual(find(build([['s', 'Orders', '.NET']]), 'sidecar'), []);
});

test('every possible match says what is missing, and elements are ids of the model', () => {
  const fixtures = ['sample-registry/model/workspace.dsl'].map(f => Core.parse(require('fs').readFileSync(require('path').join(__dirname, '..', f), 'utf8')));
  for (const m of fixtures) for (const x of P.match(m)) {
    assert.ok(x.evidence.length && x.elements.every(i => m.elements.has(i)));
    if (x.confidence === 'possible') assert.ok(x.missing && x.missing.length, x.pattern);
  }
});

test('forElement orders match before possible', () => {
  const m = [{ pattern: 'a', confidence: 'possible', elements: ['x'] }, { pattern: 'b', confidence: 'match', elements: ['x'] }, { pattern: 'c', confidence: 'match', elements: ['y'] }];
  assert.deepEqual(P.forElement(m, 'x').map(z => z.pattern), ['b', 'a']);
});

// ---------------------------------------------------------------- principles
test('the principles table covers every rule id that exists, so a new rule fails here until it has one', () => {
  const ids = [...Core.RULES.map(r => r.code), 'DC000'];
  for (const id of ids) { const p = P.principleFor(id); assert.ok(p && p.principle && /\?$/.test(p.ask), `${id} needs an entry in PRINCIPLES (renderer/patterns.js)`); }
  assert.deepEqual(Object.keys(P.PRINCIPLES).filter(k => !ids.includes(k)), [], 'no entry for a rule that does not exist');
  for (const [cat] of V.STRIDE) assert.ok(P.strideFor(cat), cat);
  for (const [id] of V.OWASP_ASI) assert.ok(P.owaspFor(id), id);
  assert.equal(P.principleFor('ZZ999'), null);
});

test('rule messages are untouched by principles (command-line parity compares them)', () => {
  const m = Core.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'sample-registry/model/workspace.dsl'), 'utf8'));
  for (const d of Core.check(m)) assert.deepEqual(Object.keys(d).filter(k => /principle|ask/.test(k)), []);
});

// ---------------------------------------------------------------- review
test('review output has a Patterns section and principle on findings and threats', () => {
  const m = build([['p', 'Orders', '.NET', [], { 'd.zone': 'a' }], ['t', 'Orders topic', 'Azure Service Bus topic', ['Queue']], ['s1', 'Billing', '.NET', [], { 'd.zone': 'b' }], ['s2', 'Shipping', '.NET']], [['p', 't', 'Publishes'], ['t', 's1', 'Delivers'], ['t', 's2', 'Delivers'], ['p', 's1', 'Calls']]);
  const r = R.generate(Core, m, Core.check(m), { date: '2026-12-03' });
  assert.ok(r.designPatterns.some(x => x.id === 'pubsub' && x.confidence === 'match' && x.tradeoff && x.question));
  assert.match(r.markdown, /## Patterns in this design/); assert.match(r.markdown, /Publish\/subscribe/);
  assert.ok(r.findings.length && r.findings.every(f => f.principle && f.ask), 'findings carry the principle');
  assert.match(r.markdown, /Principle and the question to ask/);
  assert.ok(r.threats.length && r.threats[0].stride.find(s => s.category === 'Spoofing').ask.includes('Who can call this'));
  assert.match(r.markdown, /Senior question/);
  const empty = R.generate(Core, build([['a', 'Web', 'React']]), []);
  assert.match(empty.markdown, /No catalogue patterns are visible/);
});
