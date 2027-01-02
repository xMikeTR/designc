// DC015: two people can start the same job for the same item (a relationship into a long job, reachable by a person, with no guard).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../renderer/core.js');

const run = (text) => Core.check(Core.parse(text)).filter(f => f.code === 'DC015');
const model = ({ job = '', start = '', people = ['clerk = person "Clerk"'], links = ['clerk -> web "uses"'], extra = '' } = {}) => `workspace { model {
  ${people.join('\n  ')}
  shop = softwareSystem "Shop" {
    web = container "Web"
    imp = container "Import job" { ${job ? `properties { ${job} }` : ''} }
    ${extra}
  }
  ${links.join('\n  ')}
  web -> imp "starts" { ${start ? `properties { ${start} }` : ''} }
} }`;

test('DC015: a person reaching a relationship into a job, with no guard, is a warning on that relationship', () => {
  const f = run(model());
  assert.equal(f.length, 1);
  assert.equal(f[0].sev, 'warning');
  assert.equal(f[0].msg, 'two Clerks can start "Import job" for the same item');
  assert.match(f[0].hint, /d\.idempotent: yes with d\.idempotency\.key/);
  assert.match(f[0].hint, /d\.guard: single-run/);
  assert.equal(f[0].loc.kind, 'relationship');
  assert.deepEqual(f[0].loc.names, ['Web', 'Import job']);
});

test('DC015: an explicit d.kind job is a job whatever its name, and a plain service is not', () => {
  const named = model({ job: '"d.kind" "job"' }).replace(/Import job/g, 'Cruncher');
  assert.equal(run(named).length, 1);
  assert.equal(run(named.replace('"d.kind" "job"', '')).length, 0);
});

test('DC015: silent with d.idempotent: yes on the job or on the starting relationship', () => {
  assert.equal(run(model({ job: '"d.idempotent" "yes"' })).length, 0);
  assert.equal(run(model({ start: '"d.idempotent" "yes"' })).length, 0);
  assert.equal(run(model({ job: '"d.idempotent" "no"' })).length, 1);
});

test('DC015: silent with a single-run guard on the job or on the starting relationship', () => {
  assert.equal(run(model({ job: '"d.guard" "single-run"' })).length, 0);
  assert.equal(run(model({ start: '"d.guard" "single-run"' })).length, 0);
});

test('DC015: silent when no person reaches the start (a scheduler starts it)', () => {
  const t = model({ people: [], links: ['sched = softwareSystem "Scheduler"', 'sched -> shop.web "ticks"'] });
  assert.equal(run(t).length, 0);
});

test('DC015: a person who starts the job directly counts, and a person is named once however many paths', () => {
  const t = `workspace { model {
    clerk = person "Clerk"
    shop = softwareSystem "Shop" { imp = container "Nightly import job" }
    clerk -> imp "starts"
  } }`;
  assert.equal(run(t).length, 1);
});

test('DC015: several persons name the first and count the rest', () => {
  const t = model({ people: ['clerk = person "Clerk"', 'boss = person "Manager"', 'audit = person "Auditor"'], links: ['clerk -> web "uses"', 'boss -> web "uses"', 'audit -> web "uses"'] });
  const f = run(t);
  assert.equal(f.length, 1);
  assert.equal(f[0].msg, 'two Clerks and 2 more can start "Import job" for the same item');
});

test('DC015: an async call into the element is a feed, not a start', () => {
  const t = model({ start: '"d.interaction" "async"' });
  assert.equal(run(t).length, 0);
});

test('DC015: a suppressed finding is marked suppressed', () => {
  const f = run(model({ start: '"d.suppress" "DC015: one clerk per shift"' }));
  assert.equal(f.length, 1);
  assert.ok(f[0].suppressed);
});
