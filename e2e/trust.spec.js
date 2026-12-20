// Folder trust (docs/security-trust.md "Folder trust") driven through the real dialog path: trustAllFolders is OFF,
// the native message box is stubbed in the main process and its text recorded. No agent runs.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');
const TC = require('../trust-commands');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const DEC = cmd => `id: D-0002\nstatus: bound\nkind: technical\neffect: accept\nrequirement: DEMO-1234\nbinds: [Bookings DB]\nresolves: [DC009]\nstatement: "Writers use rowversion"\nchecks:\n${cmd.map(c => `  - ${c}`).join('\n')}\nrationale: "why"\n`;

// A registry whose decision D-0002 has one runnable check, and a profile with trust NOT given for everything.
function setup(state = {}) {
  const { dir, reg } = copyRegistry('sample-registry');
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), DEC(['echo first-check']));
  const ud = fs.mkdtempSync(path.join(require('os').tmpdir(), 'designc-e2e-ud-'));
  fs.writeFileSync(path.join(ud, 'state.json'), JSON.stringify(state));
  return { dir, reg, ud };
}
// Records every message box and answers with `answer` (0 is the first button, Trust).
const stub = app => app.evaluate(() => {
  global.__asked = []; global.__answer = 0;
  global.designcE2eDialog = (kind, o) => { if (kind !== 'showMessageBox') throw new Error('unexpected ' + kind); global.__asked.push({ title: o.title, message: o.message, detail: o.detail, buttons: o.buttons }); return { response: global.__answer }; };
});
const asked = app => app.evaluate(() => global.__asked);
const runCheck = async page => {
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  for (let i = 0; i < 6; i++) { const t = page.locator('#sbBody [data-gtoggle][data-gopen="0"]'); if (!(await t.count())) break; await t.first().click(); }
  await page.locator('#sbBody .item', { hasText: 'D-0002' }).getByRole('button', { name: 'Run check', exact: true }).first().dispatchEvent('click');
};
const ledgerOutcomes = reg => { const f = path.join(reg, 'ledger/checks.jsonl'); return fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(e => e.decision === 'D-0002') : []; };

test('trust: asks once on a deliberate action, lists every command, and a second action does not ask', async () => {
  const { reg, ud } = setup();
  session = await launch(reg, { userData: ud });
  const { app, page } = session;
  await stub(app);
  expect(await asked(app)).toEqual([]);                     // opening the folder asked nothing
  await runCheck(page);
  await expect.poll(() => ledgerOutcomes(reg).length).toBe(1);
  const first = await asked(app);
  expect(first).toHaveLength(1);
  expect(first[0].buttons[0]).toMatch(/Trust/);
  expect(first[0].detail).toContain('echo first-check');
  expect(first[0].detail).toContain('decisions/D-0002.yaml');
  expect(first[0].detail).toContain('p check -tc tcOptimistic');   // D-0001's command is listed too, not only the one being run
  expect(first[0].detail).toContain('decisions/D-0001.yaml');
  expect(first[0].detail).not.toMatch(/commands it can run have changed/);
  expect(ledgerOutcomes(reg)[0].outcome).toBe('pass');
  const st = JSON.parse(fs.readFileSync(path.join(ud, 'state.json'), 'utf8'));
  expect(st.trusted).toHaveLength(1);
  expect(st.trusted[0].path).toBe(reg);
  await runCheck(page);
  await expect.poll(() => ledgerOutcomes(reg).length).toBe(2);
  expect(await asked(app)).toHaveLength(1);                 // the second action did not ask
});

test('trust: a command added by a "git pull" asks again and says the commands changed', async () => {
  const { reg, ud } = setup();
  session = await launch(reg, { userData: ud });
  const { app, page } = session;
  await stub(app);
  await runCheck(page);
  await expect.poll(() => ledgerOutcomes(reg).length).toBe(1);
  expect(await asked(app)).toHaveLength(1);
  // Simulate a pull: the decision file gains a command.
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), DEC(['echo first-check', 'echo pulled-in-command']));
  await runCheck(page);
  await expect.poll(async () => (await asked(app)).length).toBe(2);
  const second = (await asked(app))[1];
  expect(second.detail).toMatch(/trusted before, but the commands it can run have changed/);
  expect(second.detail).toContain('echo pulled-in-command');
  // designc.json gaining a program changes the set too.
  await expect.poll(() => ledgerOutcomes(reg).length).toBe(3);   // the first run, then both commands
  const cfg = path.join(reg, 'designc.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), dispatch: { check: 'echo from-designc-json' } }));
  await runCheck(page);
  await expect.poll(async () => (await asked(app)).length).toBe(3);
  expect((await asked(app))[2].detail).toContain('echo from-designc-json');
});

test('trust: declining runs nothing and records nothing', async () => {
  const { reg, ud } = setup();
  session = await launch(reg, { userData: ud });
  const { app, page } = session;
  await stub(app); await app.evaluate(() => { global.__answer = 1; });
  await runCheck(page);
  await expect.poll(async () => (await asked(app)).length).toBe(1);
  await expect(page.locator('#panelBody')).toContainText('Cancelled: folder not trusted');
  expect(ledgerOutcomes(reg)).toEqual([]);
  expect(JSON.parse(fs.readFileSync(path.join(ud, 'state.json'), 'utf8')).trusted || []).toEqual([]);
});

test('trust: a trusted parent folder does not cover a child registry', async () => {
  const { dir, reg, ud } = setup();
  const fp = TC.fingerprint(TC.collect(reg));
  // Parent trusted both the old way (a bare path) and the new way (path + the very same fingerprint).
  fs.writeFileSync(path.join(ud, 'state.json'), JSON.stringify({ trusted: [dir, { path: dir, fp }] }));
  session = await launch(reg, { userData: ud });
  const { app, page } = session;
  await stub(app);
  await runCheck(page);
  await expect.poll(async () => (await asked(app)).length).toBe(1);
  await expect.poll(() => ledgerOutcomes(reg).length).toBe(1);
  const st = JSON.parse(fs.readFileSync(path.join(ud, 'state.json'), 'utf8'));
  expect(st.trusted.map(e => e.path).sort()).toEqual([dir, reg].sort());
});

test('trust: nothing asks on its own when the folder opens, reloads or changes', async () => {
  const { reg, ud } = setup();
  const errs = [];
  session = await launch(reg, { userData: ud });
  const { app, page } = session;
  app.process().stderr.on('data', d => errs.push(String(d)));
  await stub(app);
  await page.reload(); await page.getByRole('button', { name: /^Gate: / }).waitFor();
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), DEC(['echo changed']));
  await page.getByRole('button', { name: 'Source control' }).click().catch(() => {});
  await page.waitForTimeout(2500);
  expect(await asked(app)).toEqual([]);
  expect(errs.join('')).not.toMatch(/native dialog in e2e/);
  expect(JSON.parse(fs.readFileSync(path.join(ud, 'state.json'), 'utf8')).trusted || []).toEqual([]);
});
