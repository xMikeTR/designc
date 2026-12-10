// The design review of a work item (renderer/design-review.js): what counts as a structural change, and the findings it lists.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');
const Landing = require('../renderer/landing.js');
const DR = require('../renderer/design-review.js');
const Work = require('../renderer/work.js');
const review = require('../renderer/canvas/review.js');

const dsl = ({ extra = '', rels = '', api = '' } = {}) => `workspace "W" {
  model {
    reseller = person "Reseller"
    sys = softwareSystem "Bookings" {
      api = container "Bookings API" "Prices a booking" "ASP.NET Core" { ${api} }
      db = container "Bookings DB" "Stores" "PostgreSQL" "Database"
      ${extra}
    }
    pay = softwareSystem "Payments" "External" "External" { properties { "d.zone" "partner" } }
    reseller -> api "Requests a booking" "HTTPS" { properties { "d.interaction" "sync" } }
    api -> db "Reads and writes" "SQL"
    ${rels}
  }
}`;
const parse = t => Core.parse(t);
const BEFORE = parse(dsl());
const facts = { code: { types: [] }, endpoints: [{ id: 'e1', container: 'Bookings API', route: '/bookings', method: 'GET', node: 'Bookings API/GET /bookings', component: null, handler: null }] };
const idx = m => Landing.buildIndex(m, facts);
const layer = (changes, path = []) => ({ item: 'W-1', author: 'human', status: 'approved', entry: null, path, changes });

test('structure: no landing and no earlier model claims nothing', () => {
  const r = DR.structure({ landing: null, index: null, before: null, after: BEFORE });
  assert.equal(r.structural, false);
  assert.deepEqual(r.reasons, []);
  assert.deepEqual(r.known, { landing: false, model: false });
});

test('structure: a landing that changes only code inside existing containers is not structural', () => {
  const r = DR.structure({ landing: layer([{ node: 'Bookings API', what: 'price rounding' }]), index: idx(BEFORE), before: BEFORE, after: BEFORE });
  assert.equal(r.structural, false);
  assert.equal(r.known.landing, true);
});

test('structure: a new container or a new endpoint in the landing is structural, a new type is not', () => {
  const i = idx(BEFORE);
  const c = DR.structure({ landing: layer([{ node: 'Quotes API', what: 'new service' }]), index: i, after: BEFORE });
  assert.equal(c.structural, true);
  assert.equal(c.reasons[0].kind, 'element');
  assert.match(c.reasons[0].text, /new container, Quotes API/);
  const e = DR.structure({ landing: layer([{ node: 'Bookings API/POST /bookings', what: 'create' }]), index: i, after: BEFORE });
  assert.equal(e.structural, true);
  assert.match(e.reasons[0].text, /new endpoint, POST \/bookings, on Bookings API/);
  const t = DR.structure({ landing: layer([{ node: 'Bookings API/PriceCalculator', what: 'a new helper type' }]), index: i, after: BEFORE });
  assert.equal(t.structural, false, 'code level, not design level');
});

test('structure: a path step between two containers with no relationship is a new call; with one it is not', () => {
  const m = parse(dsl({ extra: 'q = container "Quotes API" "Quotes" "Node"' }));
  const path = to => [{ stage: 'api', node: 'Bookings API' }, { stage: 'store', node: to }];
  const call = DR.structure({ landing: layer([{ node: 'Quotes API', what: 'x' }], path('Quotes API')), index: idx(m), after: m });
  assert.ok(call.reasons.some(r => r.kind === 'relationship' && /call from Bookings API to Quotes API/.test(r.text)));
  const none = DR.structure({ landing: layer([{ node: 'Bookings DB', what: 'x' }], path('Bookings DB')), index: idx(m), after: m });
  assert.equal(none.structural, false, 'Bookings API already relates to Bookings DB');
});

test('structure: the model before and after says what was added, changed or crossed', () => {
  const after = parse(dsl({ extra: 'q = container "Quotes API" "Quotes" "Node"', rels: 'api -> q "Asks for a quote" "HTTPS"' }));
  const r = DR.structure({ before: BEFORE, after });
  assert.equal(r.structural, true);
  assert.deepEqual(r.reasons.map(x => x.kind).sort(), ['element', 'relationship']);
  const tech = DR.structure({ before: BEFORE, after: parse(dsl().replace('ASP.NET Core', 'Go')) });
  assert.equal(tech.structural, true);
  assert.match(tech.reasons[0].text, /changes technology/);
  assert.equal(DR.structure({ before: BEFORE, after: parse(dsl()) }).structural, false, 'the same model');
});

test('structure: a relationship across a trust boundary and an agent are named as such', () => {
  const zoned = d => d.replace('db = container', 'db = container').replace('api = container "Bookings API" "Prices a booking" "ASP.NET Core" {', 'api = container "Bookings API" "Prices a booking" "ASP.NET Core" { properties { "d.zone" "internal" }');
  const b = parse(zoned(dsl()));
  const a = parse(zoned(dsl({ rels: 'api -> pay "Charges" "HTTPS"' })));
  const r = DR.structure({ before: b, after: a });
  assert.ok(r.reasons.some(x => x.kind === 'boundary' && /internal to partner/.test(x.text)), JSON.stringify(r.reasons));
  const ag = parse(dsl({ extra: 'bot = container "Triage Bot" "An agent" "Python" "Agent"' }));
  assert.ok(DR.structure({ before: BEFORE, after: ag }).reasons.some(x => x.kind === 'agent'));
});

test('findings: a boundary crossing without authentication or encryption gives Spoofing and Tampering, each handed to Grill-me as a model edit', () => {
  const zoned = parse(dsl({ rels: 'api -> pay "Charges" "HTTPS"' }).replace('api = container "Bookings API" "Prices a booking" "ASP.NET Core" {', 'api = container "Bookings API" "Prices a booking" "ASP.NET Core" { properties { "d.zone" "internal" }'));
  const st = DR.structure({ before: BEFORE, after: zoned });
  const fs = DR.findings(zoned, { id: 'W-1', elements: ['Bookings API'] }, { structure: st, requirement: 'QT-1' });
  const stride = fs.filter(f => f.source === 'stride');
  assert.deepEqual(stride.map(f => f.id.split(':')[1]).sort(), ['spoofing', 'tampering']);
  assert.equal(stride[0].convert.tool, undefined);
  assert.match(stride[0].convert.grill, /d\.(authenticated|encrypted).*model edit.*d\.why.*accept decision/);
  assert.match(stride[0].convert.grill, /Requirement QT-1/);
  assert.ok(stride.every(f => f.principle && f.ask));
  // With authentication and encryption declared there is no evidence of a gap, so no finding.
  const safe = parse(dsl({ rels: 'api -> pay "Charges" "HTTPS" { properties { "d.authenticated" "yes" "d.encrypted" "yes" } }' }).replace('api = container "Bookings API" "Prices a booking" "ASP.NET Core" {', 'api = container "Bookings API" "Prices a booking" "ASP.NET Core" { properties { "d.zone" "internal" }'));
  assert.equal(DR.findings(safe, { id: 'W-1', elements: ['Bookings API'] }, {}).filter(f => f.source === 'stride').length, 0);
});

test('findings: blast radius names who depends on a touched element; nothing is invented for an untouched one', () => {
  const fs = DR.findings(BEFORE, { id: 'W-1', elements: ['Bookings API'] }, {});
  const blast = fs.filter(f => f.source === 'blast');
  assert.equal(blast.length, 1);
  assert.match(blast[0].title, /Bookings API misbehaves/);
  assert.ok(blast[0].convert.grill);
  assert.deepEqual(DR.findings(BEFORE, { id: 'W-1', elements: ['Reseller'] }, {}), [], 'nobody depends on a person');
  assert.deepEqual(DR.findings(BEFORE, { id: 'W-1', elements: [] }, {}), []);
});

test('findings: a performance item gets a capacity estimate that converts to a proposed quality scenario, only with a requirement and a quote', () => {
  const item = { id: 'W-2', kind: 'performance', elements: ['Bookings API'] };
  const cap = DR.findings(BEFORE, item, { review, requirement: 'QT-1', concern: 'Bookings must be priced within 2 seconds.' }).find(f => f.source === 'capacity');
  assert.equal(cap.convert.tool, 'mint_quality_scenario');
  assert.equal(cap.convert.args.proposed, true);
  assert.equal(cap.convert.args.artifact, 'Bookings API');
  assert.equal(cap.convert.args.quote, 'Bookings must be priced within 2 seconds.');
  assert.match(cap.title, /default assumptions/);
  const noQuote = DR.findings(BEFORE, item, { review, requirement: 'QT-1', concern: null }).find(f => f.source === 'capacity');
  assert.ok(noQuote.convert.grill, 'no page sentence to quote: Grill-me asks instead of minting');
  assert.ok(DR.findings(BEFORE, item, { review }).some(f => f.source === 'question' && f.convert.grill));
  assert.equal(DR.findings(BEFORE, { ...item, kind: 'feature' }, { review }).filter(f => f.source === 'capacity').length, 0);
});

test('judgement: accepted and dismissed need a reason, converted does not; every finding must be judged to record', () => {
  const fs = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.equal(DR.unjudged(fs, {}).length, 3);
  const j = { a: { verdict: 'converted' }, b: { verdict: 'accepted', reason: '' }, c: { verdict: 'dismissed', reason: 'internal only' } };
  assert.deepEqual(DR.unjudged(fs, j).map(f => f.id), ['b']);
  assert.equal(DR.judgementProblem({ verdict: 'maybe' }), 'not judged');
  assert.equal(DR.unjudged(fs, { ...j, b: { verdict: 'accepted', reason: 'known' } }).length, 0);
});

test('state and event: structural requires, performance offers, recording clears both', () => {
  assert.deepEqual(DR.stateOf({ structural: true }), { required: true, offered: false, recorded: false, applies: true });
  assert.deepEqual(DR.stateOf({ performance: true }), { required: false, offered: true, recorded: false, applies: true });
  assert.equal(DR.stateOf({ structural: true, recorded: true }).required, false);
  assert.equal(DR.stateOf({}).applies, false);
  const ev = DR.eventOf({ id: 'W-1' }, { structural: true, reasons: [{ text: 'x' }] }, [{ id: 'a', source: 'lint' }], { a: { verdict: 'dismissed', reason: 'ok' } }, 'reviewed');
  assert.deepEqual(ev, { item: 'W-1', outcome: 'reviewed', structural: true, basis: ['x'], findings: [{ id: 'a', source: 'lint', verdict: 'dismissed', reason: 'ok' }] });
  assert.deepEqual(DR.eventOf({ id: 'W-1' }, null, [], {}, 'not_needed').findings, []);
});

test('Work.reviewGate: one blocking clause for a structural item with no recorded review, none otherwise', () => {
  const g = Work.reviewGate({ id: 'W-1' }, { structural: true, recorded: false });
  assert.equal(g.clauses.length, 1);
  assert.equal(g.clauses[0].kind, 'design_review');
  assert.deepEqual(g.clauses[0].next, { action: 'review', label: 'Review the design of W-1', item: 'W-1' });
  assert.equal(Work.reviewGate({ id: 'W-1' }, { structural: true, recorded: true }).clauses.length, 0);
  assert.equal(Work.reviewGate({ id: 'W-1' }, { structural: false, recorded: false }).clauses.length, 0);
  assert.equal(Work.reviewGate({ id: 'W-1' }, null).clauses.length, 0);
});

test('structure: with an item, only a change on its elements (or their parent or child) or on their relationships counts', () => {
  const after = parse(dsl({ extra: 'q = container "Quotes API" "Quotes" "Node"', rels: 'api -> q "Asks for a quote" "HTTPS"' }));
  const other = DR.structure({ before: BEFORE, after, item: { id: 'W-1', elements: ['Bookings DB'] } });
  assert.equal(other.structural, false, 'the new container and its call are not on Bookings DB: ' + JSON.stringify(other.reasons));
  const own = DR.structure({ before: BEFORE, after, item: { id: 'W-1', elements: ['Bookings API'] } });
  assert.equal(own.structural, true, 'a relationship with an end on the item');
  const child = DR.structure({ before: BEFORE, after, item: { id: 'W-1', elements: ['Bookings'] } });
  assert.equal(child.structural, true, 'a new child of the item element');
  const none = DR.structure({ before: BEFORE, after, item: { id: 'W-1', elements: [] } });
  assert.equal(none.structural, false, 'an item with no elements claims nothing from the model');
  const tech = DR.structure({ before: BEFORE, after: parse(dsl().replace('ASP.NET Core', 'Go')), item: { id: 'W-1', elements: ['Bookings DB'] } });
  assert.equal(tech.structural, false);
});

test('a list of units (a change): touched, structure and findings read the union of their elements', () => {
  const after = parse(dsl({ extra: 'q = container "Quotes API" "Quotes" "Node"', rels: 'api -> q "Asks for a quote" "HTTPS"' }));
  const units = [{ id: 'RE-1', elements: ['Bookings DB'] }, { id: 'wi-2', elements: ['Bookings API'] }];
  const names = m => ids => [...ids].map(i => m.elements.get(i).name).sort();
  assert.deepEqual(names(BEFORE)(DR.touched(BEFORE, units, null).ids), ['Bookings API', 'Bookings DB']);
  assert.deepEqual(names(BEFORE)(DR.touched(BEFORE, { id: 'x', elements: ['Bookings DB'] }, null).ids), ['Bookings DB'], 'one item still works');
  assert.deepEqual([...DR.touched(BEFORE, [], null).ids], [], 'no units, nothing touched');
  // One unit alone sees no structure change; the union does, through the second unit's element.
  assert.equal(DR.structure({ before: BEFORE, after, item: [units[0]] }).structural, false);
  const st = DR.structure({ before: BEFORE, after, item: units });
  assert.equal(st.structural, true);
  assert.equal(DR.structure({ before: BEFORE, after, item: [] }).structural, false, 'a change with no units claims nothing');
  // findings over the union: the second unit's element is seen although the first unit's has nobody depending on it.
  assert.deepEqual(DR.findings(BEFORE, [units[0]], {}), []);
  assert.deepEqual(DR.findings(BEFORE, units, {}).filter(f => f.source === 'blast').map(f => f.id), ['blast:bookings-api']);
  assert.deepEqual(DR.findings(BEFORE, [], {}), []);
});

test('evidence: no landing places nothing (so "no structural change" is only an absence); existing nodes are counted, a new node is structural', () => {
  const i = idx(BEFORE);
  assert.deepEqual(DR.structure({ landing: null, index: i, before: null, after: BEFORE }).evidence, { placed: 0, existing: 0 });
  assert.deepEqual(DR.structure({ landing: layer([]), index: i, before: null, after: BEFORE }).evidence, { placed: 0, existing: 0 }, 'an approved layer with no change places nothing');
  const own = DR.structure({ landing: layer([{ node: 'Bookings API', what: 'a' }, { node: 'Bookings DB', what: 'b' }, { node: 'Bookings API', what: 'c' }]), index: i, after: BEFORE });
  assert.equal(own.structural, false);
  assert.deepEqual(own.evidence, { placed: 2, existing: 2 }, 'distinct existing nodes');
  const added = DR.structure({ landing: layer([{ node: 'Bookings API', what: 'a' }, { node: 'Quotes API', what: 'new' }]), index: i, after: BEFORE });
  assert.equal(added.structural, true);
  assert.deepEqual(added.evidence, { placed: 2, existing: 1 });
});
