const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');

const dsl = `workspace "Bookings" {
  model {
    u = person "Traveller"
    s = softwareSystem "Bookings" {
      api = container "Bookings API" "" "C#" {
        properties {
          d.code "./src/Api/**, src/Shared/"
          d.risk medium
        }
        calc = component "Fares" {
          properties {
            d.code "src/Api/Fares/**"
            d.risk high
          }
        }
        rates = component "Rates"
      }
      db = container "Bookings DB"
    }
    u -> api "prices a booking"
    api -> db "reads"
    api -> db "writes"
  }
}`;

const behaviour = [
  { path: 'behaviour/b.p', text: 'machine B { start state S { entry { announce BookingSaved; announce BookingPriced; } } }' },
  { path: 'behaviour/a.p', text: 'machine A { start state S { entry { announce BookingRequested; announce BookingSaved; } } }' },
];

test('handoverElements: every element by hierarchical id, code and risk only where declared', () => {
  const h = Core.handoverElements(dsl, behaviour);
  assert.equal(h.schema, 'designc.handover.elements/1');
  assert.deepEqual(h.elements, [
    { id: 'Traveller', name: 'Traveller', kind: 'person' },
    { id: 'Bookings', name: 'Bookings', kind: 'softwareSystem' },
    { id: 'Bookings/Bookings API', name: 'Bookings API', kind: 'container', code: ['src/Api/**', 'src/Shared'], risk: 'medium' },
    { id: 'Bookings/Bookings API/Fares', name: 'Fares', kind: 'component', code: ['src/Api/Fares/**'], risk: 'high' },
    { id: 'Bookings/Bookings API/Rates', name: 'Rates', kind: 'component', code: ['src/Api/**', 'src/Shared'], risk: 'medium', code_from: 'Bookings/Bookings API' },
    { id: 'Bookings/Bookings DB', name: 'Bookings DB', kind: 'container' },
  ]);
});

test('handoverElements: relationships by id, one per pair', () => {
  assert.deepEqual(Core.handoverElements(dsl, behaviour).relationships, [
    { from: 'Traveller', to: 'Bookings/Bookings API' },
    { from: 'Bookings/Bookings API', to: 'Bookings/Bookings DB' },
  ]);
});

test('handoverElements: events are the names announced in behaviour, by file path, each once', () => {
  assert.deepEqual(Core.handoverElements(dsl, behaviour).events, ['BookingRequested', 'BookingSaved', 'BookingPriced']);
  assert.deepEqual(Core.handoverElements(dsl, []).events, []);
});

test('handoverElements: a model that does not parse, or a code area that is not a path pattern, is refused', () => {
  assert.throws(() => Core.handoverElements('workspace { model { x = container } }', []), /handover/);
  assert.throws(() => Core.handoverElements(dsl.replace('src/Api/Fares/**', '/abs/**'), []), /Fares.*absolute path/);
});

test('docs/handover-elements.example.json is what handoverElements writes for this model, and names the schema', () => {
  const read = f => JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'docs', f), 'utf8'));
  assert.deepEqual(read('handover-elements.example.json'), Core.handoverElements(dsl, behaviour));
  assert.equal(read('handover-elements.schema.json').properties.schema.const, Core.handoverElements(dsl, behaviour).schema);
});

// ---- L7: a container or component with no d.code of its own works in its container's code area
const inherit = `workspace "Loss" { model {
  u = person "Clerk"
  s = softwareSystem "Loss" {
    api = container "API" { properties { d.code "src/Api/**" d.risk high d.repo Api }
      pages = component "Pages"
      ep = component "Endpoints" { component "Inner" }
    }
    ui = container "UI"
    other = container "Other" { properties { d.code "src/Other/**" d.risk low } }
  }
  u -> ui "uses"
} }`;

test('L7: a component with no code of its own carries its container\'s code and risk, and code_from names it', () => {
  const by = Object.fromEntries(Core.handoverElements(inherit).elements.map(e => [e.id, e]));
  assert.deepEqual([by['Loss/API/Pages'].code, by['Loss/API/Pages'].risk, by['Loss/API/Pages'].code_from, by['Loss/API/Pages'].repo], [['src/Api/**'], 'high', 'Loss/API', 'Api']);
  assert.equal(by['Loss/API/Endpoints/Inner'].code_from, 'Loss/API', 'the nearest ancestor that declares d.code, not the parent');
  assert.equal(by['Loss/API'].code_from, undefined, 'an element that declares d.code is not inherited');
  assert.equal(by['Loss/UI'].code, undefined, 'no ancestor declares code: nothing to inherit');
  assert.equal(by['Loss/UI'].risk, undefined);
});

test('L7: a person and a software system never inherit, and an element with its own code keeps it', () => {
  const m = `workspace { model { u = person "U"  s = softwareSystem "S" { properties { d.code "src/**" d.risk low } c = container "C" { c2 = component "K" { properties { d.code "src/K/**" d.risk high } } } } } }`;
  const by = Object.fromEntries(Core.handoverElements(m).elements.map(e => [e.id, e]));
  assert.equal(by.U.code, undefined);
  assert.equal(by.S.code_from, undefined);
  assert.deepEqual([by['S/C'].code, by['S/C'].code_from], [['src/**'], 'S']);
  assert.deepEqual([by['S/C/K'].code, by['S/C/K'].risk, by['S/C/K'].code_from], [['src/K/**'], 'high', undefined]);
});

test('L7: dependencies keep every relationship on the container, and list an inheriting component with its container\'s allows', () => {
  const m = inherit.replace('u -> ui "uses"', 'u -> ui "uses"\n  pages -> other "reads"');
  const deps = Core.handoverDependencies(m, Core.handoverElements(m));
  const row = id => deps.elements.find(e => e.element === id);
  assert.deepEqual(row('Loss/API').allows, ['Loss/Other']);
  assert.deepEqual(row('Loss/API/Pages').allows, ['Loss/Other']);
  assert.deepEqual(row('Loss/API/Pages').code, ['src/Api/**']);
});

test('L7: freezing an item is refused when an in-scope container or component has no code area, own or inherited', () => {
  const req = [{ path: 'requirements/R-1.yaml', text: 'id: R-1\ntitle: x\nversion: 1\nelements: []\n' }];
  const plan = els => Core.handoverPlan({ date: '2026-12-11', now: '2026-12-11T10:00:00Z', by: 'm', model: { path: 'model/workspace.dsl', text: inherit }, requirements: req, item: { id: 'W', requirement: ['R-1'], elements: els } });
  assert.doesNotThrow(() => plan(['Pages', 'Endpoints']));
  assert.throws(() => plan(['Pages', 'UI']), /no code area, own or inherited from its container: 'Loss\/UI'\./);
  const doc = JSON.parse(plan(['Pages']).files.find(f => f.path.endsWith('/elements.json')).text);
  assert.equal(doc.elements.find(e => e.name === 'Pages').in_scope, true);
});

test('L6b: uncodedElements names the in-scope containers and components with no code area, own or inherited', () => {
  const m = Core.parse(inherit);
  assert.deepEqual(Core.uncodedElements(m, ['Pages', 'Endpoints', 'Inner', 'API']), []);
  assert.deepEqual(Core.uncodedElements(m, ['Pages', 'UI', 'Clerk']), [{ id: 'Loss/UI', name: 'UI' }], 'a person is never asked for code');
  assert.deepEqual(Core.uncodedElements(m, ['Loss/UI']).map(e => e.id), ['Loss/UI'], 'a hierarchical label matches too');
});
