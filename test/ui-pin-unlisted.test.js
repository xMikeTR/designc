// loadUi (renderer/app.js, a classic script): a pin that names a registry this machine does not list must not be read,
// because the read logs "<registry> is not listed" in the terminal on every load. The gate still gets an unknown (null).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SRC = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'app.js'), 'utf8');
const grab = name => { const m = new RegExp(`\\nasync function ${name}\\([^)]*\\) \\{[\\s\\S]*?\\n\\}\\n`).exec(SRC); assert.ok(m, name); return m[0]; };

function run({ listed, pinRegistry }) {
  const read = [];
  const host = {
    registries: async () => listed.map(key => ({ key, exists: true })),
    registryList: async (reg, dir) => { read.push(reg); if (!listed.includes(reg)) throw new Error(`${reg} is not listed`); return dir === 'ui/components' ? [{ path: 'c.json', text: '{}' }] : []; },
    list: async d => (d === 'ui/pack/components' ? [{ path: 'ui/pack/components/c.json', text: '{}' }] : []),
    uiPreviewHashes: async () => ({}), uiSpecHash: async () => 'h',
  };
  const ctx = vm.createContext({
    host, textOf: () => undefined, jsyaml: { load: () => null }, console,
    Ui: { latestPin: () => ({ pack: 'p', registry: pinRegistry }) },
    A: { ledger: [], uiImages: {} },
  });
  vm.runInContext(grab('uiSource') + grab('loadUi').replace(/\n  \/\/ The page pictures[\s\S]*$/, '\n}\n') + '\nthis.loadUi = loadUi;', ctx);
  return { read, A: ctx.A, go: () => ctx.loadUi() };
}

test('a pin naming a registry that is not listed here is not read, and its source is an unknown', async () => {
  const t = run({ listed: ['local-ui'], pinRegistry: 'other-ui' });
  await t.go();
  assert.ok(!t.read.includes('other-ui'), 'no read of the unlisted registry');
  assert.ok(Object.prototype.hasOwnProperty.call(t.A.ui.sources, 'p'));
  assert.equal(t.A.ui.sources.p, null);
});

test('a pin naming a listed registry is still read', async () => {
  const t = run({ listed: ['local-ui', 'other-ui'], pinRegistry: 'other-ui' });
  await t.go();
  assert.ok(t.read.includes('other-ui'));
  assert.notEqual(t.A.ui.sources.p, null);
});
