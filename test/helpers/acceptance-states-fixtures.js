// A neutral model, screen spec and acceptance criterion for the page-state tests (test/acceptance-states*.test.js). No real names.
const Core = require('../../renderer/core.js');
const Ui = require('../../renderer/ui.js');
const AT = require('../../renderer/acceptance-trees.js');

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

const locators = { busy: { role: 'status', name: 'Loading items' } };
const caseOf = (state, extra = {}) => ({ state, given: `the ${state} state`, then: `${state} shows`, ...extra });
const criterion = (cases, extra = {}) => ({ id: 'AC-1', requirement: 'R-1', element: 'Shop/Items List', _path: 'acceptance/AC-1.yaml', _text: 'id: AC-1\n', states: ['ready', 'loading', 'empty', 'error'], locators, cases, ...extra });
// The four page states; loading carries a check of its own (what a person wrote), the other three are left to what the approved pictures show.
const four = () => criterion([caseOf('ready'), caseOf('loading', { uses: ['busy'] }), caseOf('empty'), caseOf('error')]);

// The approved pictures' accessibility trees of the screen (what Playwright writes next to each picture). Loading shows nothing readable.
const HEAD = '- heading "Items" [level=1]\n- button "Save"\n';
const trees = () => ({
  ready: HEAD + '- table:\n' + [['R-100', 'Ada'], ['R-101', 'Ada'], ['S-200', 'Bo'], ['S-201', 'Cy']].map(([a, b]) => `  - row "${a} ${b}":\n    - cell "${a}"\n    - cell "${b}"`).join('\n') + '\n',
  loading: HEAD,
  empty: HEAD + '- text: No items yet Items appear here when they are added.\n',
  error: HEAD + '- alert: Items could not be loaded\n',
});
// The same trees as the approval of the screen's previews covers them: {ui, ledger, texts} for AcceptanceTrees.usable.
const approval = (texts = trees(), over = {}) => {
  const previews = { 'items-list': Object.fromEntries(Object.entries(texts).map(([k, v]) => [`${k}.aria.yml`, Ui.sha256(v)])) };
  const specHashes = { 'items-list': 'spec-hash-1' };
  const ledger = [{ kind: 'ui_preview_rendered', screen: 'items-list', _ts: 1 }, { kind: 'ui_preview_approved', screen: 'items-list', _ts: 2, files: previews['items-list'], spec: 'spec-hash-1' }];
  return { ui: { previews, specHashes }, ledger, texts: { 'items-list': texts }, ...over };
};
const approved = (texts) => AT.usable(approval(texts));

module.exports = { model, screen, specs, criterion, four, caseOf, locators, trees, approval, approved };
