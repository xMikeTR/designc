// The owner's rule: no file over 1000 lines. The e2e specs and their helpers are split by area so none grows back into one huge file.
const { test } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const DIR = path.join(__dirname, '..', 'e2e');
const MAX = 1000;
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]);

test(`no e2e file passes ${MAX} lines`, () => {
  for (const f of walk(DIR).filter(f => f.endsWith('.js'))) {
    const lines = fs.readFileSync(f, 'utf8').split('\n').length - 1;
    assert.ok(lines <= MAX, `${path.relative(DIR, f)} has ${lines} lines (max ${MAX}): split it by area into a new e2e/<area>.spec.js`);
  }
});
