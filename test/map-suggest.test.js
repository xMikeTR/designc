// Likely elements for a requirement without a model call (renderer/map-suggest.js): conservative, never ticked, usable on a big model.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const MapSuggest = require('../renderer/map-suggest.js');

const MODEL = [
  { name: 'Shop', kind: 'softwareSystem', container: '' },
  { name: 'Orders API', kind: 'container', container: 'Shop' },
  { name: 'Payment Gateway', kind: 'container', container: 'Shop' },
  { name: 'API', kind: 'container', container: 'Shop' },
  { name: 'Web', kind: 'container', container: 'Shop' },
  { name: 'Basket', kind: 'component', container: 'Orders API' },
  { name: 'Invoices', kind: 'component', container: 'Orders API' },
];
const names = r => r.map(x => x.name);

test('the title names an element: suggested first, with the reason', () => {
  const r = MapSuggest.suggest({ id: 'R-1', title: 'Customer pays the basket with a card' }, MODEL);
  assert.deepEqual(names(r), ['Basket']);
  assert.match(r[0].reason, /title/);
});

test('every significant word of a name in the title is enough; a generic word alone is not', () => {
  assert.deepEqual(names(MapSuggest.suggest({ title: 'Send the payment through the gateway' }, MODEL)), ['Payment Gateway']);
  assert.deepEqual(names(MapSuggest.suggest({ title: 'Call the gateway' }, MODEL)), [], 'only the generic word of the name');
});

test('short or generic names are not over-suggested: "API", "Web" and "Shop" match nothing on their own', () => {
  assert.deepEqual(names(MapSuggest.suggest({ title: 'A web API for it' }, MODEL)), []);
  assert.deepEqual(names(MapSuggest.suggest({ title: 'The API' }, [{ name: 'API' }, { name: 'Service' }, { name: 'UI' }])), []);
  assert.deepEqual(names(MapSuggest.suggest({ title: 'Go to the web app' }, [{ name: 'Web App' }])), [], 'a name made only of generic words');
});

test('the page adds reasons: a single word must appear twice, a multi-word name once', () => {
  const page = '<html><body><p>The Invoices list shows invoices. Orders API is called.</p></body></html>';
  const r = MapSuggest.suggest({ title: 'Billing screen' }, MODEL, { page });
  assert.deepEqual(names(r).sort(), ['Invoices', 'Orders API']);
  assert.match(r.find(x => x.name === 'Invoices').reason, /2 times on its page/);
  assert.deepEqual(names(MapSuggest.suggest({ title: 'Billing screen' }, MODEL, { page: 'One invoices mention.' })), [], 'one mention of a single word is chance');
});

test('mapped elements are never suggested again; same-named elements are one ambiguous candidate listing where each sits', () => {
  const els = [...MODEL, { name: 'Basket', kind: 'component', container: 'Mobile' }];
  const r = MapSuggest.suggest({ title: 'Edit the basket' }, els, { mapped: [] });
  assert.equal(r.length, 1);
  assert.deepEqual([r[0].ambiguous, r[0].containers], [true, ['Orders API', 'Mobile']]);
  assert.deepEqual(MapSuggest.suggest({ title: 'Edit the basket' }, els, { mapped: ['Basket'] }), []);
});

test('no match, no title, no page and an empty model are all quiet', () => {
  assert.deepEqual(MapSuggest.suggest({ title: 'Something unrelated' }, MODEL), []);
  assert.deepEqual(MapSuggest.suggest({}, MODEL), []);
  assert.deepEqual(MapSuggest.suggest({ title: 'Edit the basket' }, []), []);
  assert.deepEqual(MapSuggest.suggest({ title: 'Edit the basket' }, undefined), []);
  assert.deepEqual(MapSuggest.groups({ title: 'x' }, []), []);
});

test('groups: mapped first (ticked), likely matches next, the rest by container; a mapped name the model lost stays listed', () => {
  const g = MapSuggest.groups({ title: 'Edit the basket' }, MODEL, { mapped: ['Invoices', 'Gone'] });
  assert.deepEqual(g.slice(0, 2).map(x => x.key), ['mapped', 'likely']);
  assert.deepEqual(g[0].items.map(i => [i.name, i.mapped]), [['Invoices', true], ['Gone', true]]);
  assert.equal(g[0].items[1].reason, 'not in the model');
  assert.deepEqual(g[1].items.map(i => [i.name, i.mapped]), [['Basket', false]], 'a suggestion is never ticked in advance');
  const rest = g.slice(2);
  assert.ok(rest.every(x => x.key === 'other'));
  assert.deepEqual(rest.map(x => x.title), ['Shop', 'Top level'], 'grouped by container, sorted');
  const all = g.flatMap(x => x.items.map(i => i.name));
  assert.equal(new Set(all).size, all.length, 'each name once');
});

test('change: what saving would add and remove, and the list it writes keeps what stays first', () => {
  assert.deepEqual(MapSuggest.change(['A', 'B'], ['B', 'C']), { add: ['C'], remove: ['A'], names: ['B', 'C'] });
  assert.deepEqual(MapSuggest.change([], ['X', 'X']), { add: ['X'], remove: [], names: ['X'] });
  assert.deepEqual(MapSuggest.change(['A'], ['A']), { add: [], remove: [], names: ['A'] });
});
