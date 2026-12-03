const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Core = require('../renderer/core.js');
const D = require('../renderer/canvas/dsl-edit.js');
const SRC = fs.readFileSync(path.join(__dirname, 'fares.dsl'), 'utf8');
const ok = text => { const m = Core.parse(text); assert.deepEqual(m.errors, [], 'DSL must still parse:\n' + text); return m; };
const byName = (m, n) => [...m.elements.values()].find(e => e.name === n);

test('locate lines up with Core.parse', () => {
  const loc = D.locate(SRC), m = Core.parse(SRC);
  assert.equal(loc.elements.length, m.elements.size);
  assert.deepEqual(loc.elements.map(e => e.id), [...m.elements.keys()]);
  assert.equal(loc.relationships.length, m.rels.length);
  assert.ok(loc.model && loc.model.open && loc.model.close);
});

test('add a container inside a system', () => {
  const r = D.addElement(SRC, { kind: 'container', name: 'Booking Agent', technology: 'MAF', tags: ['Agent'], parent: 'fares', props: { 'd.agent.autonomy': 'approve-writes' } });
  const m = ok(r.text); const el = byName(m, 'Booking Agent');
  assert.equal(el.parent, 'fares'); assert.equal(el.technology, 'MAF'); assert.ok(el.tags.has('Agent'));
  assert.equal(el.props['d.agent.autonomy'], 'approve-writes'); assert.equal(r.ident, 'bookingAgent');
});

test('people and systems go before the first relationship', () => {
  const r = D.addElement(SRC, { kind: 'person', name: 'Reseller' });
  const m = ok(r.text); const reseller = byName(m, 'Reseller');
  assert.ok(reseller.line < Math.min(...m.rels.map(x => x.line)));
});

test('adding a container to a system without a body creates the body', () => {
  const r = D.addElement(SRC, { kind: 'container', name: 'Vendor API', parent: 'catVendor' });
  const m = ok(r.text); assert.equal(byName(m, 'Vendor API').parent, 'catVendor');
  const src2 = 'workspace { model {\n  s = softwareSystem "S"\n} }';
  const m2 = ok(D.addElement(src2, { kind: 'container', name: 'C', parent: 's' }).text);
  assert.equal(byName(m2, 'C').parent, 's');
});

test('relationships get identifiers added when missing', () => {
  const src = 'workspace {\n  model {\n    softwareSystem "Legacy Core"\n    a = softwareSystem "A"\n  }\n}\n';
  const r = D.addRelationship(src, { src: 'a', dst: 'Legacy Core', description: 'Reads', props: { 'd.interaction': 'sync' } });
  const m = ok(r.text); assert.equal(r.dst, 'legacyCore');
  const rel = m.rels.find(x => x.src === 'a'); assert.equal(rel.dst, 'legacyCore'); assert.equal(rel.props['d.interaction'], 'sync');
});

test('set, update and remove properties on elements', () => {
  let t = D.setProperty(SRC, { kind: 'element', ref: 'bookings' }, 'd.owner', 'Fares team').text;   // no body yet
  assert.equal(byName(ok(t), 'Bookings DB').props['d.owner'], 'Fares team');
  t = D.setProperty(t, { kind: 'element', ref: 'bookings' }, 'd.owner', 'Platform').text;
  assert.equal(byName(ok(t), 'Bookings DB').props['d.owner'], 'Platform');
  t = D.setProperty(t, { kind: 'element', ref: 'bookings' }, 'd.owner', '').text;
  const q = byName(ok(t), 'Bookings DB'); assert.equal(q.props['d.owner'], undefined);
  assert.ok(!/bookings = container[^\n]*\{\s*properties \{\s*\}/.test(t), 'empty properties block removed');
  t = D.setProperty(SRC, { kind: 'element', ref: 'api' }, 'd.instances', '4').text;
  assert.equal(byName(ok(t), 'Fares API').props['d.instances'], '4');
});

test('set properties on relationships, found by line', () => {
  const m = Core.parse(SRC); const rel = m.rels.find(r => r.src === 'escalations' && r.dst === 'bookings');
  let t = D.setProperty(SRC, { kind: 'relationship', ref: { line: rel.line, src: 'escalations', dst: 'bookings' } }, 'd.concurrency', 'optimistic').text;
  const m2 = ok(t); assert.equal(m2.rels.find(r => r.src === 'escalations' && r.dst === 'bookings').props['d.concurrency'], 'optimistic');
  const r0 = m.rels.find(r => r.src === 'portal');
  t = D.setProperty(SRC, { kind: 'relationship', ref: { line: r0.line } }, 'd.encrypted', 'yes').text;
  assert.equal(ok(t).rels.find(r => r.src === 'portal').props['d.encrypted'], 'yes');
});

test('header fields', () => {
  let t = D.setField(SRC, { kind: 'element', ref: 'bookings' }, 'name', 'Booking Store').text;
  assert.ok(byName(ok(t), 'Booking Store'));
  t = D.setField(SRC, { kind: 'element', ref: 'traveller' }, 'description', 'Prices risks').text;
  assert.equal(byName(ok(t), 'Traveller').description, 'Prices risks');
  t = D.setField(SRC, { kind: 'element', ref: 'surcharge' }, 'technology', 'F# 9').text;
  assert.equal(byName(ok(t), 'Surcharge Engine').technology, 'F# 9');
  const rel = Core.parse(SRC).rels.find(r => r.src === 'api' && r.dst === 'surcharge');
  t = D.setField(SRC, { kind: 'relationship', ref: { line: rel.line } }, 'description', 'Rates the layer').text;
  assert.equal(ok(t).rels.find(r => r.src === 'api' && r.dst === 'surcharge').description, 'Rates the layer');
});

test('delete an element removes its relationships; delete a system removes its children', () => {
  let t = D.deleteElement(SRC, 'escalations').text; let m = ok(t);
  assert.equal(byName(m, 'Escalation Worker'), undefined);
  assert.ok(!m.rels.some(r => r.src === 'escalations' || r.dst === 'escalations'));
  assert.equal(m.rels.length, Core.parse(SRC).rels.length - 2);
  t = D.deleteElement(SRC, 'fares').text; m = ok(t);
  assert.deepEqual([...m.elements.values()].map(e => e.name).sort(), ['Traveller', 'Weather Feed Vendor']);
  assert.equal(m.rels.length, 0);
});

test('delete a relationship', () => {
  const rel = Core.parse(SRC).rels.find(r => r.src === 'catAdapter');
  const m = ok(D.deleteRelationship(SRC, { line: rel.line }).text);
  assert.ok(!m.rels.some(r => r.src === 'catAdapter'));
});

test('tags', () => {
  const t = D.addTag(SRC, 'surcharge', 'Agent').text;
  const el = byName(ok(t), 'Surcharge Engine'); assert.ok(el.tags.has('Agent')); assert.equal(el.technology, 'F#');
  assert.ok(byName(ok(D.addTag(SRC, 'traveller', 'VIP').text), 'Traveller').tags.has('VIP'));
});

test('comments and formatting survive edits', () => {
  const src = '// header comment\nworkspace "X" {\n  model {\n    # people\n    u = person "U"   // trailing\n    s = softwareSystem "S"\n    u -> s "Uses"\n  }\n}\n';
  const t = D.setProperty(src, { kind: 'element', ref: 's' }, 'd.owner', 'Team A').text;
  assert.ok(t.includes('// header comment') && t.includes('# people') && t.includes('// trailing'));
  const t2 = D.addElement(t, { kind: 'person', name: 'Admin' }).text; ok(t2);
  assert.ok(t2.indexOf('admin = person') < t2.indexOf('u -> s'));
});

test('snippets get a unique prefix', () => {
  const snip = { elements: '{p}_agent = softwareSystem "Agent {p}"', relationships: '{p}_agent -> fares "Uses"' };
  let r = D.insertSnippet(SRC, snip, 'rag'); ok(r.text); assert.equal(r.prefix, 'rag');
  r = D.insertSnippet(r.text, snip, 'rag'); const m = ok(r.text); assert.equal(r.prefix, 'rag2');
  assert.ok(byName(m, 'Agent rag2'));
});

test('identFor avoids keywords and collisions', () => {
  assert.equal(D.identFor('Bookings DB', new Set()), 'bookingsDB');
  assert.equal(D.identFor('Bookings DB', new Set(['bookingsDB'])), 'bookingsDB2');
  assert.equal(D.identFor('model', new Set()), 'model2');
  assert.equal(D.identFor('3rd party', new Set()), 'e3rdParty');
});

test('a property added to a one-line properties block goes inside it', () => {
  const src = 'workspace "W" {\n  model {\n    a = softwareSystem "A"\n    b = softwareSystem "B"\n    a -> b "Calls" {\n      properties { "d.interaction" "sync" }\n    }\n  }\n}\n';
  const rel = Core.parse(src).rels[0];
  let t = D.setProperty(src, { kind: 'relationship', ref: { line: rel.line, src: 'a', dst: 'b' } }, 'd.tool.effect', 'read').text;
  let m = ok(t);
  assert.equal(m.rels[0].props['d.tool.effect'], 'read'); assert.equal(m.rels[0].props['d.interaction'], 'sync');
  t = D.setProperty(t, { kind: 'relationship', ref: { line: rel.line, src: 'a', dst: 'b' } }, 'd.tool.effect', 'write').text;
  m = ok(t); assert.equal(m.rels[0].props['d.tool.effect'], 'write');
  assert.equal((t.match(/d\.tool\.effect/g) || []).length, 1);
});

test('readBack says whether a property landed inside the block', () => {
  const landed = 'workspace "W" {\n  model {\n    a = softwareSystem "A"\n    b = softwareSystem "B"\n    a -> b "Calls" {\n      properties { "d.interaction" "sync" "d.tool.effect" "read" }\n    }\n  }\n}\n';
  const stray = 'workspace "W" {\n  model {\n    a = softwareSystem "A"\n    b = softwareSystem "B"\n    a -> b "Calls" {\n      "d.tool.effect" "read"\n      properties { "d.interaction" "sync" }\n    }\n  }\n}\n';
  const tgt = { kind: 'relationship', ref: { line: 5, src: 'a', dst: 'b' } };
  assert.equal(D.readBack(landed, tgt, 'd.tool.effect', 'read'), true);
  assert.equal(D.readBack(stray, tgt, 'd.tool.effect', 'read'), false);
  assert.equal(D.readBack(landed, tgt, 'd.interaction', ''), false);
  assert.equal(D.readBack(stray, tgt, 'd.approval', ''), true);
});

// ---------------------------------------------------------------- details snippet, completion context, move into
const MOVE = `workspace "W" {
  model {
    u = person "User"
    a = softwareSystem "A" {
      // the web tier
      web = container "Web" "Serves pages" "React" "UI" {
        properties {
          "d.store" "no"
        }
        page = component "Page" "A page" "TSX"
      }
      api = container "Api" "Multi line
   description" "ASP.NET"
    }
    b = softwareSystem "B" {
    }
    c = softwareSystem "C"
    u -> web "Uses"
    api -> web "Calls" "HTTP"
  }
}
`;

test('detailsSnippet puts a tab stop on every header string, with the current value as its placeholder', () => {
  const s = D.detailsSnippet(MOVE, 'web');
  assert.deepEqual(s.fields, ['name', 'description', 'technology', 'tags']);
  assert.equal(s.template, '"${1:Web}" "${2:Serves pages}" "${3:React}" "${4:UI}"$0');
  assert.equal(MOVE.slice(s.start, s.end), '"Web" "Serves pages" "React" "UI"');
  const p = D.detailsSnippet(MOVE, 'u');   // a person has no technology
  assert.equal(p.template, '"${1:User}" "${2:}" "${3:}"$0');
  const c = D.detailsSnippet(MOVE, 'c');
  assert.equal(MOVE.slice(c.start, c.end), '"C"');
  // an element with no strings still gets a snippet, after the keyword
  const bare = 'workspace { model {\n  s = softwareSystem\n} }';
  const b = D.detailsSnippet(bare, 's');
  assert.ok(b.template.startsWith(' ')); assert.equal(b.start, b.end);
});

test('detailsSnippet escapes snippet syntax and quotes in the current values', () => {
  const src = 'workspace { model {\n  s = softwareSystem "A \\"q\\" $x }" "d\\\\e"\n} }';
  const s = D.detailsSnippet(src, 's');
  assert.equal(s.template, '"${1:A \\\\"q\\\\" \\$x \\}}" "${2:d\\\\\\\\e}" "${3:}"$0');
});

test('detailsSnippet finds an element by line and name when it has no identifier', () => {
  const src = 'workspace { model {\n  softwareSystem "Anon" "d"\n} }';
  assert.equal(D.detailsSnippet(src, { line: 2, name: 'Anon' }).name, 'Anon');
  assert.throws(() => D.detailsSnippet(src, 'nope'), /not found/);
});

test('stringContext names the field and the word being typed', () => {
  const at = (needle, extra = 0) => MOVE.indexOf(needle) + extra;
  let c = D.stringContext(MOVE, at('"UI"', 3));   // after "UI"
  assert.equal(c.field, 'tags'); assert.equal(c.prefix, 'UI'); assert.equal(c.el.ident, 'web');
  c = D.stringContext(MOVE, at('"React"', 3));
  assert.equal(c.field, 'technology'); assert.equal(c.prefix, 'Re');
  assert.equal(D.stringContext(MOVE, at('"Serves pages"', 2)).field, 'description');
  assert.equal(D.stringContext(MOVE, at('u -> web')), null);
  assert.equal(D.stringContext(MOVE, at('"Uses"', 2)), null, 'a relationship string is not an element field');
});

test('stringContext in a tag list starts at the last comma and skips the space', () => {
  const src = 'workspace { model {\n  s = softwareSystem "S" "d" "External, Da"\n  t = softwareSystem "T" "d" "A,B"\n} }';
  const c = D.stringContext(src, src.indexOf('Da') + 2);
  assert.equal(c.prefix, 'Da'); assert.equal(src.slice(c.from, c.to), 'Da');
  const d = D.stringContext(src, src.indexOf('"A,B"') + 3);   // right after the comma, nothing typed yet
  assert.equal(d.prefix, ''); assert.equal(D.stringContext(src, src.indexOf('"A,B"') + 1).prefix, '');
});

test('stringContext tolerates a string that is not closed yet', () => {
  const src = 'workspace { model {\n  s = container "S" "d" "Rea';
  const c = D.stringContext(src, src.length);
  assert.equal(c.field, 'technology'); assert.equal(c.prefix, 'Rea');
});

test('usedVocabulary lists the tags and technologies already in the model', () => {
  const v = D.usedVocabulary(MOVE);
  assert.deepEqual(v.tags, ['UI']); assert.deepEqual(v.technologies, ['React', 'TSX', 'ASP.NET']);
});

test('legalParents lists only the kinds a thing may sit in, and never where it is', () => {
  assert.deepEqual(D.legalParents(MOVE, 'api').map(p => p.ident), ['b', 'c']);
  assert.deepEqual(D.legalParents(MOVE, 'page').map(p => p.ident), ['api']);
  assert.deepEqual(D.legalParents(MOVE, 'a'), []); assert.deepEqual(D.legalParents(MOVE, 'u'), []);
});

test('moveInto moves a container with its children, properties and comment into another system', () => {
  const r = D.moveInto(MOVE, 'web', 'b'); const m = ok(r.text);
  assert.equal(m.elements.get('web').parent, 'b'); assert.equal(m.elements.get('page').parent, 'web');
  assert.equal(m.elements.get('web').props['d.store'], 'no');
  assert.equal(m.rels.length, 2);
  assert.deepEqual(r.warnings, []);
  assert.ok(r.text.includes(`    b = softwareSystem "B" {
      // the web tier
      web = container "Web" "Serves pages" "React" "UI" {
        properties {
          "d.store" "no"
        }
        page = component "Page" "A page" "TSX"
      }
    }`), r.text);
  assert.ok(!/softwareSystem "A" \{\n\s*\/\/ the web tier/.test(r.text));
});

test('moveInto the last child leaves the old parent with an empty body', () => {
  const r = D.moveInto(MOVE, 'api', 'b'); const m = ok(r.text);
  assert.equal(m.elements.get('api').parent, 'b');
  assert.equal(m.elements.get('web').parent, 'a');
});

test('moveInto a parent with no body, and one with an empty one-line body, gives it a body', () => {
  let m = ok(D.moveInto(MOVE, 'web', 'c').text); assert.equal(m.elements.get('web').parent, 'c');
  const one = MOVE.replace('softwareSystem "B" {\n    }', 'softwareSystem "B" { }');
  const r = D.moveInto(one, 'web', 'b'); m = ok(r.text);
  assert.equal(m.elements.get('web').parent, 'b'); assert.match(r.text, /softwareSystem "B" \{\n      \/\/ the web tier/);
});

test('moveInto keeps a multi-line description byte for byte', () => {
  const r = D.moveInto(MOVE, 'api', 'b'); const m = ok(r.text);
  assert.equal(m.elements.get('api').description, 'Multi line\n   description');
  assert.ok(r.text.includes('"Multi line\n   description"'));
});

test('moveInto a component into another container re-indents it one level', () => {
  const r = D.moveInto(MOVE, 'page', 'api'); const m = ok(r.text);
  assert.equal(m.elements.get('page').parent, 'api');
  assert.ok(r.text.includes('      api = container "Api" "Multi line\n   description" "ASP.NET" {\n        page = component "Page" "A page" "TSX"\n      }'), r.text);
});

test('moveInto refuses what the model does not allow', () => {
  assert.throws(() => D.moveInto(MOVE, 'web', 'u'), /goes into a softwareSystem/);
  assert.throws(() => D.moveInto(MOVE, 'web', 'api'), /goes into a softwareSystem/);
  assert.throws(() => D.moveInto(MOVE, 'page', 'b'), /goes into a container/);
  assert.throws(() => D.moveInto(MOVE, 'a', 'b'), /stays at the top/);
  assert.throws(() => D.moveInto(MOVE, 'u', 'b'), /stays at the top/);
  assert.throws(() => D.moveInto(MOVE, 'web', 'a'), /already inside/);
  assert.throws(() => D.moveInto(MOVE, 'web', 'ghost'), /new parent was not found/);
  assert.throws(() => D.moveInto(MOVE, 'ghost', 'b'), /element not found/);
});

test('moveInto refuses an element that shares its line with other statements', () => {
  const src = MOVE.replace('    c = softwareSystem "C"\n', '    c = softwareSystem "C" { x = container "X" }\n');
  assert.throws(() => D.moveInto(src, 'x', 'b'), /shares its line/);
});

test('moveInto keeps relationships that name the element by identifier, and the ones inside its block', () => {
  const src = MOVE.replace('page = component "Page" "A page" "TSX"', 'page = component "Page" "A page" "TSX" {\n          -> api "Loads"\n        }');
  const r = D.moveInto(src, 'web', 'b'); const m = ok(r.text);
  assert.equal(m.rels.length, 3); assert.ok(m.rels.some(x => x.src === 'page' && x.dst === 'api'));
  assert.ok(m.rels.some(x => x.src === 'u' && x.dst === 'web'));
});

test('moveInto reports relationships that name the element by a dotted path', () => {
  const src = MOVE.replace('u -> web "Uses"', 'u -> a.web "Uses"');
  const r = D.moveInto(src, 'web', 'b');
  assert.equal(r.warnings.length, 1); assert.match(r.warnings[0], /a\.web/);
});

test('moveInto keeps tab indentation and the order of everything else', () => {
  const src = MOVE.replace(/^( +)/gm, m => '\t'.repeat(m.length / 2));
  const r = D.moveInto(src, 'api', 'b'); ok(r.text);
  assert.ok(r.text.includes('\t\tb = softwareSystem "B" {\n\t\t\tapi = container'), r.text);
  assert.ok(r.text.indexOf('u = person') < r.text.indexOf('a = softwareSystem') && r.text.indexOf('b = softwareSystem') < r.text.indexOf('c = softwareSystem'));
});
