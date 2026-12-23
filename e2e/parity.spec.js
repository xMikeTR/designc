// parity: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { shot } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('a legacy spec is drafted by the agent and copied as a new spec by the person @critical', async () => {
  test.setTimeout(90000);
  const { reg } = copyRegistry('fixtures/ui-project');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../app', acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'legacy' } } } }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Draft the legacy invoices screen');
  await page.locator('#agSend').click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('Draft legacy spec invoices');
  expect(fs.existsSync(path.join(reg, 'ui/legacy/invoices.json'))).toBe(false);
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/legacy/invoices.json'))).toBe(true);
  // No agent tool writes ui/specs: only the person's button does, byte for byte, and it never overwrites.
  expect(fs.existsSync(path.join(reg, 'ui/specs/invoices.json'))).toBe(false);
  const led = () => { try { return fs.readFileSync(path.join(reg, 'ledger/designc.jsonl'), 'utf8'); } catch { return ''; } }, ledgerBefore = led();
  const row = page.locator('#sbBody .item').filter({ hasText: 'invoices' });
  await row.getByRole('button', { name: 'Copy as new spec' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'ui/specs/invoices.json'))).toBe(true);
  expect(fs.readFileSync(path.join(reg, 'ui/specs/invoices.json'), 'utf8')).toBe(fs.readFileSync(path.join(reg, 'ui/legacy/invoices.json'), 'utf8'));
  expect(led()).toBe(ledgerBefore);
  await expect(page.locator('#sbBody .uidiff')).toContainText('nothing');
  await expect(page.locator('#sbBody .item').filter({ hasText: 'invoices' }).getByRole('button', { name: 'Copy as new spec' })).toBeDisabled();
});

test('user can see legacy parity and what it holds a work item to @critical', async () => {
  const { reg } = copyRegistry('fixtures/parity-registry');
  // Shots are not in git, so make the scratch copy's deterministic: the new app's shot is here, the legacy one is not.
  const shots = path.join(reg, 'parity/shots');
  fs.mkdirSync(shots, { recursive: true });
  for (const f of fs.readdirSync(shots)) if (f.endsWith('.png')) fs.rmSync(path.join(shots, f));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');
  fs.writeFileSync(path.join(shots, '3dc21ad15244b718a33419c6912edcffbfa06980a6085abd1104c52d01a0956a.png'), png);
  session = await launch(reg);
  const { page } = session;
  // The requirement says where it is on the way to proven parity, and the one next step (display only).
  await page.getByRole('button', { name: 'Design' }).click();
  await expect(page.locator('#sbBody').getByText('parity: described · Automate 1 of 2 test scenarios in a parity scenario')).toBeVisible();
  // The work item names parity as done_when, and its card says what each scenario last gave.
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const special = page.locator('#special');
  await expect(special.getByText('tags-apply pass at 1111111 · tags-list fail at 1111111')).toBeVisible();
  await special.getByRole('button', { name: 'Show parity' }).first().click();
  // The Parity view: the failing scenario, its finding, and the two shots side by side for looking only.
  await page.locator('#sbBody').getByText('tags-list', { exact: true }).click();
  await expect(special.getByRole('heading', { name: /^tags-list/ })).toBeVisible();
  // It names the test scenario it proves, from the requirement's page (display only).
  await expect(special.getByText('Proves: QT-1-ts-01 Tags are listed (requirement QT-1)')).toBeVisible();
  await expect(special.getByRole('cell', { name: /^step 1: column "Inception" is date:dddd-0d-dd/ })).toBeVisible();
  await expect(special.getByRole('listitem').filter({ hasText: 'legacy shows date:dd/0d/dddd' })).toContainText('fail');
  await expect(special.getByRole('img', { name: 'New app screenshot' })).toHaveAttribute('src', /^data:image\/png;base64,/);
  await expect(special.getByText('Not on this machine (shots are not in git).')).toBeVisible();
  // QA bugs on the scenario's screen, matched against the recordings: how many were caught, and why the rest were not.
  await expect(special.getByRole('heading', { name: /^QA bugs/ })).toBeVisible();
  await expect(special.getByText('Caught 1', { exact: true })).toBeVisible();
  await expect(special.getByRole('row').filter({ hasText: 'TAG-5' })).toContainText('Captured but not flagged');
  // Compare types the recorder's line into the Terminal and stops: no report is rewritten until the person presses Enter.
  const report = path.join(reg, 'parity/reports/tags-list.json');
  const before = fs.readFileSync(report, 'utf8');
  await special.getByRole('button', { name: 'Compare new app', exact: true }).click();
  await expect(page.locator('#termBody')).toContainText('parity-record.js');
  await expect(page.locator('#termBody')).toContainText('tags-list');
  expect(fs.readFileSync(report, 'utf8')).toBe(before);
});

test('user can see the parity scorecard and draft a scenario for a missing item', async () => {
  const { reg } = copyRegistry('fixtures/parity-registry');
  // The legacy app's UI graph as Extract would have written it (the reference itself is not needed to read it).
  const cfgPath = path.join(reg, 'designc.json');
  const cfg = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  cfg.references = { legacy: { kind: 'legacy', path: '../designc-legacy', label: 'Legacy app' } };
  cfg.ui = { screens: { tags: { legacy: ['src/tags/**'] }, reports: { legacy: ['src/reports/**'] }, settings: { legacy: ['src/settings/**'] }, audit: { legacy: ['src/audit/**'] } } };
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
  fs.mkdirSync(path.join(reg, 'asbuilt'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'fixtures/parity-legacy/ui-graph.json'), path.join(reg, 'asbuilt/ui-legacy.json'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Parity', exact: true }).click();
  const special = page.locator('#special');
  // One line: the passing tags-apply proves the tags screen, its search box and its two buttons; the rest nothing proves yet.
  await expect(special.getByRole('heading', { name: 'Parity scorecard' })).toBeVisible();
  await expect(special.getByText('parity: 4/13 matched · 0 dropped · 9 missing · 0 beyond')).toBeVisible();
  // The screen expands to its items, each with its bucket and why.
  await special.locator('[data-ps-screen="tags"] summary').click();
  const row = special.locator('[data-ps-item]').filter({ hasText: 'button "Import"' });
  await expect(row).toContainText('missing');
  await expect(special.locator('[data-ps-item]').filter({ hasText: 'button "Export"' })).toContainText('matched');
  // Draft a scenario writes only on the click, and opens the file for review.
  const file = path.join(reg, 'parity/scenarios/tags-import.yaml');
  expect(fs.existsSync(file)).toBe(false);
  await row.getByRole('button', { name: 'Draft a scenario' }).click();
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  const text = fs.readFileSync(file, 'utf8');
  expect(text).toContain('screen: tags');
  expect(text).toContain('click: { role: button, name: "Import" }');
  // Nothing else was written: no decision, no recording.
  expect(fs.existsSync(path.join(reg, 'decisions'))).toBe(false);
});

test('user can record the QA bugs as escapes, once', async () => {
  const { reg } = copyRegistry('fixtures/system3-registry');
  session = await launch(reg);
  const { page } = session;
  const lines = () => fs.readFileSync(path.join(reg, 'ledger/designc.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  const before = lines().length;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await page.locator('#special').getByRole('button', { name: 'Show parity' }).first().click();
  const special = page.locator('#special');
  await expect(special.getByRole('heading', { name: /^QA bugs/ })).toBeVisible();
  await special.getByRole('button', { name: 'Record QA escapes' }).click();
  await expect.poll(() => lines().length).toBe(before + 5);
  await expect(page.locator('#toasts .toast').filter({ hasText: 'Recorded 5 QA escapes' })).toBeVisible();
  const mine = lines().filter(e => String(e.id).startsWith('qa-bordereaux-'));
  expect(mine.map(e => e.id).sort()).toEqual(['qa-bordereaux-BDX-1', 'qa-bordereaux-BDX-2', 'qa-bordereaux-BDX-3', 'qa-bordereaux-BDX-4', 'qa-bordereaux-BDX-5']);
  expect(mine.find(e => e.id === 'qa-bordereaux-BDX-1')).toMatchObject({ kind: 'escape', screen: 'bordereaux', bucket: 'caught', caught_by: 'parity' });
  expect(JSON.stringify(mine)).not.toContain('Inception dates show year first');
  // The bug with no where and kind needs triage: it is not recorded. A second press adds nothing.
  await special.getByRole('button', { name: 'Record QA escapes' }).click();
  await expect(page.locator('#toasts .toast').filter({ hasText: '5 already recorded' })).toBeVisible();
  expect(lines().length).toBe(before + 5);
});

test('Improve shows time to signal, escape rate and review veto and recovery per screen', async () => {
  const { reg } = copyRegistry('fixtures/system3-registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Improve', exact: true }).click();
  const s3 = page.locator('[data-system3]');
  await expect(s3).toBeVisible();
  await s3.getByLabel('Screen').selectOption('bordereaux');
  const row = s3.locator('tr[data-s3stage="ui-visual"]');
  await expect(row).toContainText('10 s (n=1)');
  await expect(row).toContainText('67% (2 of 3)');
  await expect(s3.locator('[data-s3="review-veto"]')).toContainText('1 of 1 (100%)');
  await expect(s3.locator('[data-s3="review-recovery"]')).toContainText('1 of 1 (100%)');
  await s3.getByLabel('Screen').selectOption('summary');
  await expect(s3.locator('[data-s3="review-veto"]')).not.toContainText('1 of 1');
});

test('user can accept or dismiss a swept Jira issue @critical', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'inbox'));
  for (const [k, t] of [['ZZ-1', 'Accept me'], ['ZZ-2', 'Dismiss me']]) {
    fs.writeFileSync(path.join(reg, 'inbox', `${k}.yaml`), `id: ${k}\ntitle: ${JSON.stringify(t)}\njira: {"type": "Story", "labels": ["lbl-a"], "components": []}\ntarget: { jira: ${k} }\nswept: 2026-11-05\n`);
  }
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const inbox = page.locator('[data-inbox]');
  await expect(inbox.getByText('Accept me')).toBeVisible();

  // Dismiss moves the entry out of the way, never deletes it.
  await inbox.locator('li', { hasText: 'Dismiss me' }).getByRole('button', { name: 'Dismiss' }).click();
  await expect(inbox.getByText('Dismiss me')).toHaveCount(0);
  expect(fs.existsSync(path.join(reg, 'inbox/dismissed/ZZ-2.yaml'))).toBe(true);
  expect(fs.existsSync(path.join(reg, 'inbox/ZZ-2.yaml'))).toBe(false);

  // Accept goes through New item: the person confirms the title, and the item targets the Jira issue.
  await inbox.locator('li', { hasText: 'Accept me' }).getByRole('button', { name: 'Accept' }).click();
  await page.locator('.askcard input').fill('Accept me');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => fs.readdirSync(path.join(reg, 'work')).filter(f => f.endsWith('.yaml')).length).toBe(1);
  const file = fs.readdirSync(path.join(reg, 'work')).find(f => f.endsWith('.yaml'));
  expect(fs.readFileSync(path.join(reg, 'work', file), 'utf8')).toMatch(/^target: \{ jira: "ZZ-1" \}$/m);
  // Back on the Work tab, the accepted issue is gone from the inbox and the new item is in the backlog.
  await page.getByRole('tab', { name: /^WK Work/ }).click();
  await expect(page.locator('[data-workitem]')).toHaveCount(1);
  await expect(page.locator('[data-inbox]')).toHaveCount(0);
});

// S8: Done on a repo item that fixed a Jira bug offers "Record as escape": which check now stops it. A parity-only item is asked nothing.
// Scripted only: the dialogs are answered by the test, no agent runs.
test('Done on a fixed Jira bug records an escape with its countermeasure, and a parity-only fix is not asked', async () => {
  const { execFileSync } = require('child_process');
  const { reg, dir } = copyRegistry('e2e/fixtures/ready-registry');
  const repo = path.join(dir, 'repo');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); git('add', '-A'); git('commit', '-q', '-m', 'the fix');
  const commit = git('rev-parse', 'HEAD');
  fs.mkdirSync(path.join(reg, 'parity/scenarios'), { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'fixtures/parity-registry/parity/scenarios/tags-list.yaml'), path.join(reg, 'parity/scenarios/tags-list.yaml'));
  fs.mkdirSync(path.join(reg, 'work'));
  const work = (id, evidence) => fs.writeFileSync(path.join(reg, `work/${id}.yaml`), [`id: ${id}`, `title: Fix for ${id}`, 'requirement: QT-1', 'elements: [Bookings API]', 'repo: ../repo',
    'writes: ["src/**"]', 'evidence:', `  - ${evidence}`, 'done_when:', '  - gate: "true"', ''].join('\n'));
  work('W-esc', '{ jira: RE-501 }');
  work('W-par', '{ parity: tags-list, step: 1 }');

  session = await launch(reg);
  const { page } = session;
  const asked = [];
  page.on('dialog', d => asked.push(d.message()));
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const done = async id => {
    const item = page.locator(`[data-workitem="${id}"]`);
    await item.getByRole('button', { name: 'Start' }).click();
    await item.getByRole('button', { name: 'Run gates' }).click();
    await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.kind === 'item_gate' && e.item === id).map(e => e.outcome)).toEqual(['pass']);
    await item.getByRole('button', { name: 'Mark built', exact: true }).click();
    await page.locator('.askcard input').fill(commit);
    await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
    await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_done' && e.item === id).length).toBe(1);
  };

  await done('W-esc');
  await expect.poll(() => asked.filter(m => /Record RE-501 as an escape/.test(m)).length).toBe(1);
  await page.locator('.askcard').getByRole('button', { name: 'Test', exact: true }).click();
  await page.locator('.askcard input').fill('fares-total.test.js');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'escape').length).toBe(1);
  const rows = readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'escape');
  expect(rows[0]).toMatchObject({ source: 'designc-done', ref: { kind: 'jira', id: 'RE-501' }, description: 'W-esc: Fix for W-esc', element: 'Bookings API',
    payload: { item: 'W-esc', countermeasure: 'test', gate: 'fares-total.test.js', reference: 'RE-501' } });
  expect(rows[0].id).toMatch(/^E-[0-9a-f]{8}$/);
  expect(rows[0].caught_by).toBeUndefined();
  fs.writeFileSync(path.join(__dirname, '..', 'test-results', 's8-escape.json'), JSON.stringify(rows[0], null, 2));

  await done('W-par');
  expect(asked.filter(m => /as an escape/.test(m))).toHaveLength(1);
  await expect(page.locator('.askcard')).toHaveCount(0);
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'escape')).toHaveLength(1);
});

test('user can see the feature map in Work and what is wrong with a feature file @critical', async () => {
  test.setTimeout(90000);
  const { reg } = copyRegistry('fixtures/scenario-registry');
  session = await launch(reg);
  const { page } = session;
  // The two seeds are listed (read only: one row each, with its counts), and give no problems.
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const section = page.locator('[data-features]');
  await expect(section.locator('[data-feature="orders-browse"]')).toContainText('1 journey, 2 entry points');
  await expect(section.locator('[data-feature="orders-tag"]')).toContainText('Tag orders in bulk');
  await page.getByRole('button', { name: /^Problems/ }).click();
  const panel = page.locator('#panelBody');
  await expect(panel.locator('.pfile', { hasText: 'features/' })).toHaveCount(0);
  // A feature that leaves the app in a state its spec does not have: an FM002 row under that file.
  const bad = path.join(reg, 'features/orders-bad.yaml');
  fs.writeFileSync(bad, fs.readFileSync(path.join(reg, 'features/orders-browse.yaml'), 'utf8').replace('id: orders-browse', 'id: orders-bad').replace('state: ready', 'state: ghost').replace('proves:\n      ui: { state: ready', 'proves:\n      ui: { state: ghost'));
  await expect(panel.locator('.pfile', { hasText: 'features/orders-bad.yaml' })).toBeVisible();
  await expect(panel.locator('.prow', { hasText: 'FM002' }).first()).toContainText('orders-bad');
  await expect(panel.locator('.prow', { hasText: 'FM002' }).first()).toContainText('"ghost"');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(page.locator('[data-feature="orders-bad"]')).toContainText('problem');
  // Deleting the file clears the row and the list entry.
  fs.rmSync(bad);
  await expect(panel.locator('.pfile', { hasText: 'features/orders-bad.yaml' })).toHaveCount(0);
  await expect(page.locator('[data-feature="orders-bad"]')).toHaveCount(0);
  // A file that is not YAML is listed by path as unreadable and shows a row.
  fs.writeFileSync(path.join(reg, 'features/broken.yaml'), 'id: [\n');
  await expect(page.locator('[data-feature-bad="features/broken.yaml"]')).toContainText('cannot be read');
  await expect(panel.locator('.pfile', { hasText: 'features/broken.yaml' })).toBeVisible();
});

test('Improve shows the lead time per requirement, from seeded ledger events (R3)', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'),
    'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  const H = 3600000, t0 = Date.parse('2026-12-01T09:00:00Z');
  const line = (kind, dt, f) => JSON.stringify({ schema_version: 1, event_id: `lt-${kind}-${dt}`, ts: t0 + dt * H, kind, by: 'e2e', ...f });
  fs.writeFileSync(path.join(reg, 'ledger', 'designc.jsonl'), [
    line('handover', 24, { handover: 'h-lt', revision: 'r1', item: 'W-api', commit: null, dirty: false }),
    line('item_done', 72, { item: 'W-api', commit: null, evidence: [] }),
  ].join('\n') + '\n');
  fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), [
    line('run_started', 25, { run: 'r-1', handover: 'h-lt' }),
    line('run_ended', 26, { run: 'r-1', handover: 'h-lt', status: 'failed', reason: 'refused' }),
    line('run_ended', 48, { run: 'r-2', handover: 'h-lt', status: 'succeeded' }),
  ].join('\n') + '\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Improve', exact: true }).click();
  const lt = page.locator('[data-leadtime]');
  await expect(lt).toBeVisible();
  const row = lt.locator('[data-lt-row="QT-1"]');
  await expect(row).toBeVisible();
  await expect(row.locator('[data-lt-stage="frozen"]')).toHaveText('—');   // the first stage with a time has nothing before it
  await expect(row.locator('[data-lt-stage="ended"]')).toHaveText('24h');   // frozen at 24 h, run ended at 48 h
  await expect(row.locator('[data-lt-stage="built"]')).toHaveText('24h');
  await expect(row.locator('[data-lt-total]')).toHaveText('2d');
  await expect(row.locator('[data-lt-loops]')).toHaveText('1');
  await expect(lt.locator('[data-lt-summary]')).toContainText('Median 2d');
});
