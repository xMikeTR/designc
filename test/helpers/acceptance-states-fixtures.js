// A neutral model, screen spec and acceptance criterion for the page-state tests (test/acceptance-states*.test.js). No real names.
const Core = require('../../renderer/core.js');

const DSL = `workspace "Q" {
  model {
    s = softwareSystem "Shop" {
      ui = container "Items List" {
        tags "UI"
      }
      api = container "Items API"
    }
    ui -> api "calls" {
      properties {
        d.interaction "sync"
      }
    }
  }
}
`;
const model = Core.parse(DSL);

// The screen spec: one source, the five states of a list page, and a state only the user reaches (saving).
const screen = (over = {}) => ({
  screen: 'items-list', component: 'Items List', status: 'bound', template: 'list',
  data: { items: { shape: 'table', source: 'GET /api/items', sample: [{ Ref: 'R-100', Owner: 'Ada' }, { Ref: 'R-101', Owner: 'Ada' }, { Ref: 'S-200', Owner: 'Bo' }, { Ref: 'S-201', Owner: 'Cy' }] } },
  slots: { header: [{ id: 'hdr', component: 'PageHeader', props: { title: 'Items' } }, { id: 'save', component: 'Button', props: { label: 'Save' }, locator: { role: 'button', name: 'Save' } }] },
  states: {
    loading: { initial: true, pending: ['items'] },
    ready: {},
    empty: { data: { items: [] } },
    error: { failed: ['items'], error: 'Items could not be loaded' },
    staging: { unsaved: true },
    saving: { pending: ['items'] },
    failed: { failed: ['items'], error: 'Save failed. Your changes are kept', unsaved: true },
  },
  transitions: [
    { from: 'loading', to: 'ready', on: { event: 'data arrives' } },
    { from: 'loading', to: 'error', on: { event: 'request fails' } },
    { from: 'ready', to: 'empty', on: { event: 'no items' } },
    { from: 'ready', to: 'staging', on: { event: 'stage' } },
    { from: 'staging', to: 'saving', on: { click: { role: 'button', name: 'Save' } } },
    { from: 'saving', to: 'failed', on: { event: 'save fails' } },
  ],
  ...over,
});
const specs = (s = screen()) => [{ path: `ui/specs/${s.screen}.json`, text: JSON.stringify(s) }];

const locators = { none: { role: 'status', name: 'No items yet' }, busy: { role: 'status', name: 'Loading items' } };
const caseOf = (state, extra = {}) => ({ state, given: `the ${state} state`, then: `${state} shows`, ...extra });
const criterion = (cases, extra = {}) => ({ id: 'AC-1', requirement: 'R-1', element: 'Shop/Items List', _path: 'acceptance/AC-1.yaml', _text: 'id: AC-1\n', states: ['ready', 'loading', 'empty', 'error'], locators, cases, ...extra });
// The four page states; empty and loading carry a check of their own (what a person approved), ready and error have none.
const four = () => criterion([caseOf('ready'), caseOf('loading', { uses: ['busy'] }), caseOf('empty', { uses: ['none'] }), caseOf('error')]);

module.exports = { model, screen, specs, criterion, four, caseOf, locators };
