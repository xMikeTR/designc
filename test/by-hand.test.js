const { test } = require('node:test');
const assert = require('node:assert/strict');
const yaml = require('js-yaml');
const Core = require('../renderer/core.js');
const ByHand = require('../renderer/by-hand.js');
const Decisions = require('../renderer/decisions.js');
const Records = require('../renderer/records.js');
const Work = require('../renderer/work.js');
const D = require('../renderer/canvas/dsl-edit.js');

const dsl = `workspace "Bookings" {
  model {
    reseller = person "Reseller"
    s = softwareSystem "Bookings" {
      ui = container "Booking UI" "" "React" "UI"
      api = container "Bookings API" "" "C#"
    }
    reseller -> ui "Uses" "HTTPS" {
      properties {
        d.authenticated "yes"
      }
    }
    ui -> api "Calls" "HTTPS"
  }
}`;
const fill = st => ({ given: `a reseller, ${st}`, when: '', then: `${st} shows` });
const base = (o = {}) => ({ id: 'AC-9', requirement: 'R-1', element: 'x', cases: { ready: fill('ready'), loading: fill('loading'), empty: fill('empty'), error: fill('error') }, locators: [], ...o });

// ---------------------------------------------------------------- B3
test('suggested_edit: the first d.* pair is key and value, d.why is the reason, junk leaves them empty', () => {
  assert.deepEqual(ByHand.parseSuggested('d.availability: 99.9; d.why: payments must stay up'), { key: 'd.availability', value: '99.9', why: 'payments must stay up' });
  assert.deepEqual(ByHand.parseSuggested('set d.rto = "4h"\nd.why: restore drill'), { key: 'd.rto', value: '4h', why: 'restore drill' });
  assert.deepEqual(ByHand.parseSuggested('make it more reliable'), { key: '', value: '', why: '' });
  assert.deepEqual(ByHand.parseSuggested(undefined), { key: '', value: '', why: '' });
});
test('modelEditFrom prefills d.why as "Chosen by the user. <answer>"', () => {
  const f = ByHand.modelEditFrom({ element: 'Bookings API', suggested_edit: 'd.scaling: stateless', answer: 'We run three copies.' });
  assert.deepEqual(f, { element: 'Bookings API', key: 'd.scaling', value: 'stateless', why: 'Chosen by the user. We run three copies.' });
  assert.equal(ByHand.modelEditFrom({}).why, 'Chosen by the user.');
});
test('validateModelEdit: every field is needed, d.why is not a property to pick, unknown keys are refused', () => {
  const keys = ['d.scaling', 'd.rto'];
  assert.deepEqual(ByHand.validateModelEdit({ element: 'e', key: 'd.scaling', value: 'stateless', why: 'because' }, keys), []);
  assert.equal(ByHand.validateModelEdit({ element: '', key: '', value: '', why: '' }, keys).length, 4);
  assert.match(ByHand.validateModelEdit({ element: 'e', key: 'd.why', value: 'v', why: 'w' }, keys)[0], /d\.why/);
  assert.match(ByHand.validateModelEdit({ element: 'e', key: 'scaling', value: 'v', why: 'w' }, keys)[0], /start with d\./);
  assert.match(ByHand.validateModelEdit({ element: 'e', key: 'd.nope', value: 'v', why: 'w' }, keys)[0], /not a property/);
});
test('the model write: property and d.why land on an element that had no identifier, in one text', () => {
  let text = dsl;
  const el = [...Core.parse(text).elements.values()].find(e => e.name === 'Bookings API');
  const id = D.ensureIdent(text, el.ident || { line: el.line, name: el.name }); text = id.text;
  const tgt = { kind: 'element', ref: id.ident };
  text = D.setProperty(text, tgt, 'd.scaling', 'stateless').text;
  text = D.setProperty(text, tgt, 'd.why', ByHand.whyText('Three copies.')).text;
  const out = [...Core.parse(text).elements.values()].find(e => e.name === 'Bookings API');
  assert.equal(out.props['d.scaling'], 'stateless');
  assert.equal(out.props['d.why'], 'Chosen by the user. Three copies.');
});

// ---------------------------------------------------------------- B4
test('findingDraft: a decision with item, accept, the finding as its statement; nothing learned is refused', () => {
  assert.deepEqual(ByHand.findingDraft({ item: 'W-1', learned: ' ' }).errors, ['Say what you learned.']);
  const d = ByHand.findingDraft({ item: 'W-1', learned: 'Batching halves the cost.', means: 'Use batches.', elements: ['Bookings API'] });
  const r = Decisions.draft(d, []);
  const rec = yaml.load(r.text);
  assert.equal(rec.item, 'W-1'); assert.equal(rec.effect, 'accept'); assert.equal(rec.statement, 'Batching halves the cost.'); assert.equal(rec.rationale, 'Use batches.');
  assert.deepEqual(rec.binds, ['Bookings API']);
  assert.deepEqual(Records.validate ? Records.validate('decision', rec) : [], [], 'the record validator accepts item');
  assert.equal(Work.findingsOf({ id: 'W-1' }, [{ ...rec, status: 'minted' }]).length, 1, 'the spike now has its finding');
  assert.equal(yaml.load(Decisions.draft({ ...d, status: 'bound' }, []).text).status, 'bound');
  assert.equal(yaml.load(Decisions.draft({ statement: 'x' }, []).text).status, 'minted');
  assert.equal(yaml.load(Decisions.draft({ statement: 'x' }, []).text).item, undefined, 'no item unless given');
});

// ---------------------------------------------------------------- B5
test('validateAcceptance: empty required fields are named, forbidden is needed behind a sign-in, locators come in pairs', () => {
  assert.deepEqual(ByHand.validateAcceptance(base()), []);
  assert.ok(ByHand.validateAcceptance(base({ id: 'AC-' })).some(p => /id/.test(p)));
  assert.ok(ByHand.validateAcceptance(base({ requirement: '', element: '' })).length >= 2);
  const missing = base(); missing.cases.error = { given: '', when: '', then: '' };
  assert.deepEqual(ByHand.validateAcceptance(missing), ['error: say what is given.', 'error: say what must be true then.']);
  assert.ok(ByHand.validateAcceptance(base(), { forbidden: true }).some(p => /^forbidden: say what is given/.test(p)));
  assert.ok(ByHand.validateAcceptance(base({ locators: [{ role: 'button', name: '' }] })).some(p => /both the role and the name/.test(p)));
  assert.ok(ByHand.validateAcceptance(base({ locators: [{ role: 'blob', name: 'x' }] })).some(p => /not a role/.test(p)));
  assert.ok(ByHand.validateAcceptance(base(), { taken: ['AC-9'] }).some(p => /already used/.test(p)));
  assert.deepEqual(ByHand.validateAcceptance(base({ locators: [{ role: '', name: '' }] })), [], 'an empty locator row is just not used');
});
test('acceptanceYaml: no TODO, passes the gate, and with a sign-in boundary needs forbidden', () => {
  const model = Core.parse(dsl), el = [...model.elements.values()].find(e => e.name === 'Booking UI');
  const run = (f, forbidden) => { const text = ByHand.acceptanceYaml(f, { elementPath: 'Bookings/Booking UI', forbidden }); assert.doesNotMatch(text, /TODO/);
    return Core.acceptanceClauses({ model, acceptance: [yaml.load(text)], requirements: [{ id: 'R-1', elements: ['Booking UI'] }], decisions: [] }).map(c => c.text); };
  const f = base({ element: el.id, locators: [{ role: 'heading', name: 'My bookings' }, { role: 'button', name: 'Cancel booking' }] });
  assert.deepEqual(run(f, false), ['AC-9: no case for state forbidden'], 'behind a sign-in the gate wants forbidden, and the form says so');
  f.cases.forbidden = { given: 'not signed in', when: 'opens it', then: 'sees the sign-in page' };
  assert.deepEqual(run(f, true), []);
  const t = ByHand.acceptanceYaml(f, { elementPath: 'Bookings/Booking UI', forbidden: true }), rec = yaml.load(t);
  assert.deepEqual(rec.states, ['ready', 'loading', 'empty', 'error', 'forbidden']);
  assert.deepEqual(rec.locators, { myBookings: { role: 'heading', name: 'My bookings' }, cancelBooking: { role: 'button', name: 'Cancel booking' } });
  assert.equal(rec.cases.find(c => c.state === 'ready').when, undefined, 'an empty when is left out');
  assert.equal(rec.cases.find(c => c.state === 'forbidden').when, 'opens it');
});
test('acceptanceYaml quotes what the person typed, so colons and quotes cannot break the file', () => {
  const f = base({ element: 'x' }); f.cases.ready = { given: 'a "quoted": value # not a comment', when: '', then: 'x: y' };
  const rec = yaml.load(ByHand.acceptanceYaml(f, { elementPath: 'A/B' }));
  assert.equal(rec.cases[0].given, 'a "quoted": value # not a comment'); assert.equal(rec.element, 'A/B');
});

// ---------------------------------------------------------------- the gate and a spike's finding
test('gate: a finding recorded on a spike (item:, resolves nothing) never blocks; the same decision on anything else, or with resolves, still does', () => {
  const model = Core.parse(dsl);
  const g = (decisions, spikes) => Core.gate({ model, diags: [], decisions, requirements: [], ledger: [], spikes }).clauses.filter(c => c.kind === 'decision').map(c => c.text);
  const finding = { id: 'f1', status: 'minted', kind: 'technical', effect: 'accept', item: 'W-1', binds: [], resolves: [], statement: 'learned x', rationale: 'r' };
  assert.deepEqual(g([finding], ['W-1']), [], 'the agent path writes the same record (mint_decision with item): it is exempt too');
  assert.deepEqual(g([{ ...finding, status: 'bound' }], ['W-1']), []);
  assert.ok(g([finding], []).length, 'item names no spike: a normal minted accept still blocks');
  assert.ok(g([{ ...finding, item: undefined }], ['W-1']).length, 'no item: still blocks');
  assert.ok(g([{ ...finding, resolves: ['DC006'] }], ['W-1']).length, 'it answers a finding: it is an exception like any other');
});
test('locators with names that share no ASCII are not "listed twice"', () => {
  assert.deepEqual(ByHand.validateAcceptance(base({ locators: [{ role: 'button', name: '預約' }, { role: 'button', name: '取消' }] })), []);
  assert.ok(ByHand.validateAcceptance(base({ locators: [{ role: 'button', name: 'Save' }, { role: 'link', name: ' save ' }] })).some(p => /twice/.test(p)));
});
test('acceptanceYaml quotes the id', () => {
  assert.equal(yaml.load(ByHand.acceptanceYaml(base({ id: 'AC-1.2' }), { elementPath: 'A' })).id, 'AC-1.2');
  assert.match(ByHand.acceptanceYaml(base({ id: '123' }), { elementPath: 'A' }), /^id: "123"$/m);
});
