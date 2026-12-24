// send off: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, makeFakeAz, makeFakeGh, readLedger, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

// F2 H1: an Azure DevOps-looking origin that pushes to a local bare repo (insteadOf), and the fake az that answers for it.
function sendOffRemote(reg, dir) {
  const { execFileSync } = require('child_process');
  const az = makeFakeAz(), bare = path.join(dir, 'origin.git');
  fs.mkdirSync(bare); execFileSync('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: bare });
  execFileSync('git', ['remote', 'add', 'origin', az.remote], { cwd: reg });
  execFileSync('git', ['config', `url.${bare}.insteadOf`, az.remote], { cwd: reg });
  return { az, bare };
}

// C5, F2 H1: send off a two-unit change. Every blocker is cleared from the section, then Send off freezes one handover on the branch, merges the
// branch, opens a registry PR (fake az) and records change_sent with the PR and the pushed commit. Nothing is merged: the branch stays and the
// change reads "sent, awaiting build". Sending again after another commit pushes it and reports the PR updated.
test('user sends off a two-unit change as one handover; it is pushed with a PR and waits for the build', async () => {
  test.setTimeout(240000);
  const { execFileSync } = require('child_process');
  const yaml = require('js-yaml');
  const { reg, dir } = copyRegistry('fixtures/parity-registry');
  fs.mkdirSync(path.join(reg, 'changes'), { recursive: true }); fs.mkdirSync(path.join(reg, 'landings'), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  fs.mkdirSync(path.join(reg, 'asbuilt')); fs.writeFileSync(path.join(reg, 'asbuilt/workspace.dsl'), fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8').replace('"ASP.NET Core" {\n', '"ASP.NET Core" {\n        ctl = component "BookingsController" "Takes the request" "C#"\n')); // what is built: the model before the change, with one component
  fs.cpSync(path.join(__dirname, 'fixtures/ready-registry/acceptance'), path.join(reg, 'acceptance'), { recursive: true });
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\n  - item: W-parity\nstatus: open\n');
  // Both units land on a node that is not on the map yet: a new element.
  fs.writeFileSync(path.join(reg, 'landings/W-parity.yaml'), yaml.dump({ item: 'W-parity', author: 'human', status: 'proposed', entry: null, path: [], changes: [{ node: 'Bookings API/TagsFilter', what: 'filter tags', requirement: 'QT-1' }], principle: null, proposed: {}, correction: {}, approved: {} }));
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.risk" "low"', '"d.risk" "medium"'));
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');

  const { az, bare } = sendOffRemote(reg, dir);
  session = await launch(reg, { az });
  const { page } = session;
  const dialogs = []; page.on('dialog', d => dialogs.push(d.message())); // launch() already accepts them
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  await expect(pm).toBeVisible();
  const send = pm.getByRole('button', { name: 'Send off' });
  await expect(send).toBeDisabled();
  await pm.getByRole('button', { name: 'Approve the design' }).click();
  await expect(pm.locator('[data-pm="review"]')).toContainText('approved');
  await expect.poll(() => pm.locator('[data-pm-blockers] li').evaluateAll(l => l.map(x => x.dataset.blocker)), { timeout: 15000 }).toEqual([]);
  await expect(send).toBeEnabled();

  await send.click();
  await expect(page.getByText(/^Sent: orders as handover \d{8}-[0-9a-f]{8}\. PR opened at https:\/\/dev\.azure\.com\/org\/proj\/_git\/registry\/pullrequest\/42\. Awaiting build; change\/orders stays\./)).toBeVisible({ timeout: 60000 });
  expect(dialogs.join('\n')).toMatch(/Send off change orders\?[\s\S]*2 units in build order: QT-1, W-parity/);

  // Git: still on the branch, nothing merged, the freeze and the record on it, and the branch pushed to the remote.
  expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('change/orders');
  expect(git('log', '--merges', '--format=%H')).toBe('');
  const rec = yaml.load(fs.readFileSync(path.join(reg, 'changes/orders.yaml'), 'utf8'));
  expect(rec.status).toBe('sent');
  const ho = fs.readdirSync(path.join(reg, 'handovers'));
  expect(ho).toEqual([rec.handover]);
  const manifest = yaml.load(fs.readFileSync(path.join(reg, 'handovers', rec.handover, 'handover.yaml'), 'utf8'));
  expect(manifest.change).toBe('orders');
  expect(manifest.work_item).toBeUndefined();
  expect(manifest.units.map(u => [u.id, u.kind, u.order])).toEqual([['QT-1', 'requirement', 1], ['W-parity', 'item', 2]]);
  expect(manifest.units[0].touches).toEqual(['Bookings API/TagsFilter']);
  // The pushed head is the record commit (the ledger line of change_sent is committed after, and goes with the next push).
  const led = readLedger(reg, 'designc.jsonl');
  const sent = led.filter(e => e.kind === 'change_sent');
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({ change: 'orders', handover: rec.handover, pr: `${az.remote}/pullrequest/42` });
  expect(sent[0].merge_commit).toBeUndefined();
  expect(execFileSync('git', ['rev-parse', 'change/orders'], { cwd: bare, encoding: 'utf8' }).trim()).toBe(sent[0].commit);
  expect(git('rev-parse', 'HEAD~1')).toBe(sent[0].commit);
  const hv = led.filter(e => e.kind === 'handover');
  expect(hv.map(e => [e.handover, e.change, e.units])).toEqual([[rec.handover, 'orders', ['QT-1', 'W-parity']]]);
  expect(git('status', '--porcelain')).toBe('');
  const prCalls = az.calls().filter(c => c[0] === 'repos' && c[2] !== 'show'); // the Approve on PR pane's read-only look at the PR (pr show) is not part of the send
  expect(prCalls.map(c => c.slice(0, 3).join(' '))).toEqual(['repos pr list', 'repos pr create']);
  expect(prCalls[1]).toEqual(['repos', 'pr', 'create', '--source-branch', 'change/orders', '--target-branch', 'main', '--title', `Design change orders (handover ${rec.handover})`, '--description', expect.stringContaining('Units in build order: QT-1, W-parity.'), '--detect', 'true', '--output', 'json']);

  // The change shows "sent, awaiting build" with the PR link, not merged.
  await expect(pm.locator('[data-pm-sent]')).toContainText('Sent, awaiting build');
  await expect(pm.locator('[data-pm-pr]')).toHaveAttribute('href', `${az.remote}/pullrequest/42`);
  await expect(pm.getByRole('button', { name: 'Send off again' })).toBeVisible();

  // Sending again after one more commit pushes it and finds the active PR: updated, no second create.
  fs.writeFileSync(path.join(reg, 'notes.txt'), 'one more\n'); git('add', '-A'); git('commit', '-q', '-m', 'one more commit');
  await expect(pm.getByRole('button', { name: 'Approve the design' })).toBeVisible({ timeout: 15000 }); // a new commit needs a new approval
  await pm.getByRole('button', { name: 'Approve the design' }).click();
  await expect(pm.getByRole('button', { name: 'Send off again' })).toBeEnabled({ timeout: 15000 });
  await pm.getByRole('button', { name: 'Send off again' }).click();
  await expect(page.getByText(/^PR updated: orders \(handover \d{8}-[0-9a-f]{8}\) is pushed to the open PR/)).toBeVisible({ timeout: 60000 });
  await expect.poll(() => az.calls().filter(c => c[0] === 'repos' && c[2] === 'create').length).toBe(1);
  await expect.poll(() => execFileSync('git', ['rev-parse', 'change/orders'], { cwd: bare, encoding: 'utf8' }).trim()).toBe(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'change_sent').pop().commit);
});

// F2 H2: the Factory parks the run at a checkpoint (a row in the registry's pipeline ledger, as its projector writes it). The change shows the
// checkpoint with the unit, the findings and the resume command; after a design fix, Send off again updates the same PR and re-freezes the same
// handover folder (a new name would break the Factory's resume).
test('a Factory checkpoint shows the failed unit and resume command; fixing the design and sending again keeps the PR and the handover name', async () => {
  test.setTimeout(240000);
  const { execFileSync } = require('child_process');
  const yaml = require('js-yaml');
  const { reg, dir } = copyRegistry('fixtures/parity-registry');
  fs.mkdirSync(path.join(reg, 'changes'), { recursive: true }); fs.mkdirSync(path.join(reg, 'landings'), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  fs.mkdirSync(path.join(reg, 'asbuilt')); fs.writeFileSync(path.join(reg, 'asbuilt/workspace.dsl'), fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8').replace('"ASP.NET Core" {\n', '"ASP.NET Core" {\n        ctl = component "BookingsController" "Takes the request" "C#"\n')); // what is built: the model before the change, with one component
  fs.cpSync(path.join(__dirname, 'fixtures/ready-registry/acceptance'), path.join(reg, 'acceptance'), { recursive: true });
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\n  - item: W-parity\nstatus: open\n');
  fs.writeFileSync(path.join(reg, 'landings/W-parity.yaml'), yaml.dump({ item: 'W-parity', author: 'human', status: 'proposed', entry: null, path: [], changes: [{ node: 'Bookings API/TagsFilter', what: 'filter tags', requirement: 'QT-1' }], principle: null, proposed: {}, correction: {}, approved: {} }));
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.risk" "low"', '"d.risk" "medium"'));
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');

  const { az, bare } = sendOffRemote(reg, dir);
  session = await launch(reg, { az });
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  await expect(pm).toBeVisible();
  await pm.getByRole('button', { name: 'Approve the design' }).click();
  await expect.poll(() => pm.locator('[data-pm-blockers] li').evaluateAll(l => l.map(x => x.dataset.blocker)), { timeout: 15000 }).toEqual([]);
  await pm.getByRole('button', { name: 'Send off', exact: true }).click();
  await expect(page.getByText(/^Sent: orders as handover /)).toBeVisible({ timeout: 60000 });
  await expect.poll(() => yaml.load(fs.readFileSync(path.join(reg, 'changes/orders.yaml'), 'utf8')).handover).toBeTruthy();
  const handover = yaml.load(fs.readFileSync(path.join(reg, 'changes/orders.yaml'), 'utf8')).handover;
  await expect(pm.locator('[data-pm="factory"]')).toContainText('Sent, awaiting build');

  // The Factory builds, then parks at unit W-parity (rows as RegistryLedgerProjector writes them: run_started, run_ended parked with the checkpoint field and message).
  const t = Date.now();
  const row = (n, kind, o) => JSON.stringify({ schema_version: 1, event_id: `fs${n}`, ts: t + n, kind, by: 'factory-s2', system: 'factory-s2', payload: { run_id: 'run-7' }, ...o });
  const pipe = path.join(reg, 'ledger/pipeline.jsonl');
  fs.mkdirSync(path.dirname(pipe), { recursive: true });
  const runArgs = ['run', '--repo', '/work/my repo', '--registry', reg, '--azdo', '--handover', handover, '--run-id', 'run-7']; // as the Factory records them (F2 C2)
  fs.appendFileSync(pipe, row(1, 'run_started', { run: 'run-7', handover, resume: { args: runArgs } }) + '\n');
  await page.evaluate(() => onFolder(A.root));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(pm.locator('[data-pm="factory"]')).toContainText('Building');
  fs.appendFileSync(pipe, row(2, 'run_ended', { run: 'run-7', handover, status: 'parked', reason: 'unit W-parity failed its gates (tags filter test red). Earlier units stay on factory/run-7. Next: fix the design on change/orders, re-send, approve the new head on the PR, then re-run with --run-id run-7', checkpoint: { kind: 'unit', unit: 'W-parity', findings: 'unit W-parity failed its gates (tags filter test red). Earlier units stay on factory/run-7. Next: fix the design on change/orders, re-send, approve the new head on the PR, then re-run with --run-id run-7' } }) + '\n');
  await page.evaluate(() => onFolder(A.root));
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const fx = pm.locator('[data-pm="factory"]');
  await expect(fx).toHaveAttribute('data-fs-state', 'checkpoint');
  await expect(fx.locator('[data-fs-findings]')).toContainText('W-parity');
  await expect(fx.locator('[data-fs-findings]')).toContainText('tags filter test red');
  await expect(fx.locator('[data-fs-resume] code')).toHaveText(`dotnet run --project src/Factory.S2 -- run --repo '/work/my repo' --registry ${reg} --azdo --handover ${handover} --run-id run-7`); // the whole command, a space quoted
  await expect(fx.locator('[data-fs-resume]').getByRole('button', { name: 'Copy' })).toBeVisible();
  await expect(fx).toContainText('Fix the design on change/orders, then Send off again');

  // Fix the design and send again.
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.risk" "medium"', '"d.risk" "high"'));
  git('add', '-A'); git('commit', '-q', '-m', 'Fix the design');
  await expect(pm.getByRole('button', { name: 'Approve the design' })).toBeVisible({ timeout: 15000 });
  await pm.getByRole('button', { name: 'Approve the design' }).click();
  await expect(pm.getByRole('button', { name: 'Send off again' })).toBeEnabled({ timeout: 15000 });
  const before = fs.readFileSync(path.join(reg, 'handovers', handover, 'handover.yaml'), 'utf8');
  await pm.getByRole('button', { name: 'Send off again' }).click();
  await expect(page.getByText(/^PR updated: orders \(handover /)).toBeVisible({ timeout: 60000 });
  await expect.poll(() => az.calls().filter(c => c[0] === 'repos' && c[2] === 'create').length).toBe(1); // the same PR
  await expect.poll(() => yaml.load(fs.readFileSync(path.join(reg, 'changes/orders.yaml'), 'utf8')).handover).toBe(handover);
  await expect.poll(() => fs.readdirSync(path.join(reg, 'handovers'))).toEqual([handover]); // one folder, same name
  await expect.poll(() => fs.readFileSync(path.join(reg, 'handovers', handover, 'handover.yaml'), 'utf8')).not.toBe(before); // re-frozen in place with the fixed design
  const after = fs.readFileSync(path.join(reg, 'handovers', handover, 'handover.yaml'), 'utf8');
  expect(after).toContain(`id: ${handover}`);
  await expect.poll(() => execFileSync('git', ['rev-parse', 'change/orders'], { cwd: bare, encoding: 'utf8' }).trim()).toBe(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'change_sent').pop().commit);
  await expect.poll(() => git('status', '--porcelain')).toBe('');
  await expect(pm.locator('[data-pm="factory"]')).toContainText('You sent again after this');
});

// S2: the design merges before the code is built. A red-until-built check and a failing parity scenario do not stop Send off; they
// block the work item's Done instead, until the check is green and the divergence is recorded.
test('the design merges while the code is not built; then the item\'s Done is blocked by a red check until it is green', async () => {
  test.setTimeout(240000);
  const { execFileSync } = require('child_process');
  const yaml = require('js-yaml');
  const { reg, dir } = copyRegistry('fixtures/parity-registry');
  for (const d of ['changes', 'landings', 'decisions']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  const repo = path.join(dir, 'repo'), rgit = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(repo); rgit('init', '-q', '-b', 'main'); fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); rgit('add', '-A'); rgit('commit', '-q', '-m', 'the code');
  const commit = rgit('rev-parse', 'HEAD');
  fs.writeFileSync(path.join(reg, 'work/W-parity.yaml'), 'id: W-parity\nrequirement: QT-1\nelements: [Bookings API]\nrepo: ../repo\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  // A bound business decision with evidence, and a technical one resting on it with a check nobody has run: red until built.
  const dj = path.join(reg, 'designc.json');
  fs.writeFileSync(dj, JSON.stringify({ ...JSON.parse(fs.readFileSync(dj, 'utf8')), evidenceHosts: ['wiki.example.com'] }));
  fs.writeFileSync(path.join(reg, 'decisions/D-0001.yaml'), 'id: D-0001\nstatus: bound\nkind: business\nrequirement: QT-1\nbinds: []\nstatement: Tags are shown newest first.\nevidence: https://wiki.example.com/tags\npromoted_against: []\n');
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'id: D-0002\nstatus: bound\neffect: accept\nrequirement: QT-1\nrelies_on: [D-0001]\nbinds: [Bookings API]\nstatement: Tags load in under a second.\nchecks:\n  - ./checks/tags.sh\npromoted_against: []\n');
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  fs.cpSync(path.join(__dirname, 'fixtures/ready-registry/acceptance'), path.join(reg, 'acceptance'), { recursive: true });
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\n  - item: W-parity\nstatus: open\n');
  fs.writeFileSync(path.join(reg, 'landings/W-parity.yaml'), yaml.dump({ item: 'W-parity', author: 'human', status: 'proposed', entry: null, path: [], changes: [{ node: 'Bookings API/TagsFilter', what: 'filter tags', requirement: 'QT-1' }], principle: null, proposed: {}, correction: {}, approved: {} }));
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.risk" "low"', '"d.risk" "medium"'));
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');

  const { az } = sendOffRemote(reg, dir);
  session = await launch(reg, { az });
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  await expect(pm).toBeVisible();
  await expect(pm.locator('[data-pm-parity="tags-list"]')).toContainText('fail'); // code fact, listed
  await pm.getByRole('button', { name: 'Approve the design' }).click();
  await expect(pm.locator('[data-pm="review"]')).toContainText('approved');
  await expect.poll(() => pm.locator('[data-pm-blockers] li').evaluateAll(l => l.map(x => x.dataset.blocker)), { timeout: 15000 }).toEqual([]);
  const send = pm.getByRole('button', { name: 'Send off' });
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByText(/^Sent: orders as handover \d{8}-[0-9a-f]{8}\. PR opened at /)).toBeVisible({ timeout: 60000 });
  expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('change/orders'); // sent, not merged: the Factory merges after the build

  // The code is not built: the item's Built gate says what is still red.
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-parity"]');
  // The three gates read the same everywhere: Start work (the item's line), Send off (done above), Built (the item's last step).
  await expect(item.locator('[data-startline]')).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Built \(\d+\)/ })).toBeVisible();
  await item.getByRole('button', { name: 'Start', exact: true }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_pulled').map(e => e.item)).toEqual(['W-parity']);
  await item.getByRole('button', { name: 'Run gates' }).click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.kind === 'item_gate').map(e => e.outcome)).toEqual(['pass']);
  const done = async () => {
    await item.getByRole('button', { name: 'Mark built', exact: true }).click();
    await page.locator('.askcard input').fill(commit);
    await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  };
  await done();
  await expect(item).toContainText('Not built yet:');
  await expect(item).toContainText('D-0002: check not green yet');
  await expect(item).toContainText('Parity scenario tags-list fails with no divergence');
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_done')).toHaveLength(0);

  // The check goes green and the parity difference is recorded as intended: Done is recorded.
  await page.evaluate(async () => {
    await recordEvent('check', { check: './checks/tags.sh', outcome: 'pass', source: 'local', decision: 'D-0002' });
    await recordEvent('parity_divergence', { scenario: 'tags-list', requirement: 'QT-1', reason: 'the new tags page shows dates as dd.mm.yyyy' });
    await onFolder(A.root);
  });
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await done();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_done').map(e => [e.item, e.commit])).toEqual([['W-parity', commit]]);
});

test('Build shows the stage a running run is at, and keeps the old text when the pipeline reports none', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const ev = (ts, kind, o) => JSON.stringify({ schema_version: 1, event_id: `e${ts}`, ts, kind, by: 'pipeline', ...o });
  const H = '20261015-65fa159e', now = Date.now();
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), [
    ev(now - 600000, 'run_started', { run: 'old-run', handover: H }),
    ev(now - 500000, 'run_ended', { run: 'old-run', handover: H, status: 'failed', reason: 'stopped' }),
    ev(now - 300000, 'run_started', { run: 'run-a', handover: H }),
    ev(now - 290000, 'run_stage', { run: 'run-a', handover: H, stage: 'planning' }),
    ev(now - 120000, 'run_stage', { run: 'run-a', handover: H, stage: 'building', detail: 'building task 3 of 7', index: 3, total: 7 }),
  ].join('\n') + '\n');
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-act="build"]').click();
  const runs = page.locator('#buildRuns');
  const stage = runs.locator('[data-run-stage]');
  await expect(stage).toContainText('planning');
  await expect(stage.locator('[data-run-stage-chip="planning"]')).toContainText('\u2713');
  await expect(stage.locator('[data-current]')).toHaveText('building');
  await expect(stage).toContainText('building task 3 of 7');
  await expect(stage).toContainText('in this stage 2 min');
  await expect(runs.getByText('Current stage: building')).toBeVisible();
  // The run with no stage rows keeps today's text.
  await expect(runs.getByText('No task reported yet.')).toHaveCount(1);
  await expect(runs.locator('[data-run-stage]')).toHaveCount(1);
});

test('a work item shows what Factory would refuse, live, and clears it when fixed (R2)', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const fake = path.join(APP, 'e2e', 'fixtures', 'fake-factory-check.js');
  const answer = o => fs.writeFileSync(path.join(reg, '.fake-check.json'), JSON.stringify(o));
  answer({ ok: false, errors: [{ code: 'REFERENCE_UNBOUND', element: 'wpf', message: "Reference 'wpf' has no folder on this machine.", fix: 'Add wpf under references in designc.json.' }], warnings: [{ code: 'NO_AGENT_CONTRACT', message: 'Agent X has no compiled contract.', fix: '' }] });
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', dispatch: { check: `node "${fake}" check` } }));
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'),
    'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-api"]');
  await expect(item.locator('[data-startline="first"]')).toContainText('1 thing first');
  await item.locator('[data-startline] summary').click();
  const row = item.locator('[data-factoryrow="REFERENCE_UNBOUND"]');
  await expect(row).toContainText('Factory would refuse:');
  await expect(row).toContainText('Add wpf under references in designc.json.');
  await expect(row.getByRole('button', { name: 'Open Settings, references' })).toBeVisible();
  await expect(item.locator('[data-factorycheck="warning"]')).toContainText('no compiled contract');
  // A Factory error stops the freeze, like designc's own.
  await expect(item.getByRole('button', { name: 'Freeze item' })).toBeDisabled();
  // Fix it: the design changes (a new draft, so a new answer), Factory now agrees.
  answer({ ok: true, errors: [], warnings: [] });
  const dslPath = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dslPath, fs.readFileSync(dslPath, 'utf8') + '\n// touched\n');
  await expect(item.locator('[data-startline="ready"]')).toContainText('Ready to start');
  await expect(item.locator('[data-factoryrow]')).toHaveCount(0);
  await expect(item.getByRole('button', { name: 'Freeze item' })).toBeEnabled();
});

test('a configured Factory check that fails says so once and never blocks (R2)', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const fake = path.join(APP, 'e2e', 'fixtures', 'fake-factory-check.js');
  // No .fake-check.json: the fake exits 2 like a usage error.
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', dispatch: { check: `node "${fake}" check` } }));
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'),
    'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-api"]');
  await expect(item.locator('[data-factorycheck="unavailable"]')).toContainText('Factory check unavailable: the command was refused');
  await expect(item.locator('[data-startline="ready"]')).toContainText('Ready to start');
  await expect(item.getByRole('button', { name: 'Freeze item' })).toBeEnabled();
});

test('an unconfigured Factory check shows nothing on the work item (R2)', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'),
    'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-api"]');
  await expect(item.locator('[data-startline="ready"]')).toContainText('Ready to start');
  await page.waitForTimeout(3500); // longer than the 2 s debounce: nothing may appear later either
  await expect(item.locator('[data-factorycheck]')).toHaveCount(0);
  await expect(item.getByRole('button', { name: 'Freeze item' })).toBeEnabled();
});

// Approve on PR. A change that was sent and waits for approval on a GitHub registry PR (fake gh). The button opens a confirm with the PR and the
// commit, and posts the exact comment the Factory reads. Nothing real is touched: gh is a stand-in whose PR lives in a file.
const APPROVE_HEAD = '0123456789abcdef0123456789abcdef01234567', APPROVE_MOVED = 'fedcba9876543210fedcba9876543210fedcba98';

function sentOnGithub() {
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('fixtures/parity-registry');
  for (const d of ['changes', 'landings']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  const gh = makeFakeGh(APPROVE_HEAD);
  git('remote', 'add', 'origin', gh.remote);
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\nstatus: sent\nhandover: 20261222-abcdef12\n');
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');
  const ledger = path.join(reg, 'ledger/designc.jsonl'); fs.mkdirSync(path.dirname(ledger), { recursive: true });
  fs.appendFileSync(ledger, JSON.stringify({ schema_version: 1, event_id: 'sent1', ts: Date.now(), kind: 'change_sent', by: 'designc', system: 'designc', change: 'orders', handover: '20261222-abcdef12', pr: gh.pr, commit: APPROVE_HEAD }) + '\n');
  return { reg, gh };
}

async function openApprove(page) {
  const fx = page.locator('#sbBody [data-pm="factory"]');
  if (!(await fx.isVisible())) await page.getByRole('button', { name: 'Design', exact: true }).click(); // that button toggles the sidebar
  await expect(fx).toContainText('Sent, awaiting build');
  await fx.getByRole('button', { name: 'Approve on PR' }).click();
  return page.locator('[data-approve-pr]');
}

test('the Factory row and the design approval show every button; nothing is cut off by a line clamp', async () => {
  const { reg, gh } = sentOnGithub();
  session = await launch(reg, { gh });
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const rows = page.locator('#sbBody .item[data-pm]');
  await expect(rows.first()).toBeVisible();
  const clipped = await rows.evaluateAll(list => list.flatMap(it => { const l2 = it.querySelector('.l2'); if (!l2) return [];
    const box = l2.getBoundingClientRect();
    return [...l2.querySelectorAll('button')].filter(b => { const r = b.getBoundingClientRect(); return r.bottom > box.bottom + 1 || r.height === 0; }).map(b => `${it.dataset.pm}: ${b.textContent}`); }));
  expect(clipped).toEqual([]);
  const cut = await rows.evaluateAll(list => list.filter(it => { const l2 = it.querySelector('.l2'); return l2 && l2.scrollHeight > l2.clientHeight + 1; }).map(it => it.dataset.pm));
  expect(cut).toEqual([]);
});

test('user approves the registry PR from the app: the confirm shows the PR and commit, and posts exactly /approve <sha> <reason>', async () => {
  const { reg, gh } = sentOnGithub();
  session = await launch(reg, { gh });
  const { page } = session;
  const dlg = await openApprove(page);
  await expect(dlg).toContainText('PR 7');
  await expect(dlg).toContainText('Registry change orders');
  await expect(dlg.locator('a')).toHaveAttribute('href', gh.pr);
  await expect(dlg.locator('[data-ap-commit] code')).toHaveText(APPROVE_HEAD);
  await expect(dlg).toContainText('Do not merge, complete or set auto-merge');
  await expect(dlg.locator('[data-ap-line]')).toHaveText('/approve 0123456789ab <reason>'); // the copyable fallback
  if (process.env.DESIGNC_SHOTS) await shotAt2x(session.app, page, path.join(process.env.DESIGNC_SHOTS, 'approve-on-pr-confirm.png'));
  expect(gh.posted()).toEqual([]);
  await dlg.getByLabel('Reason').fill('Design matches the ticket');
  await dlg.getByRole('button', { name: 'Post approval' }).click();
  await expect(page.getByText(/Approved 0123456 on PR 7/)).toBeVisible();
  expect(gh.posted()).toEqual(['/approve 0123456789ab Design matches the ticket']);
});

test('approve on PR: the pane shows what the PR says: not approved, then approved for the sent commit, and an older commit is said plainly', async () => {
  const { reg, gh } = sentOnGithub();
  session = await launch(reg, { gh });
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const row = page.locator('#sbBody [data-pr-approval]');
  await expect(row).toHaveAttribute('data-pr-approval-state', 'none');
  await expect(row).toContainText('No approval on the PR yet for 0123456');
  // An approval for another commit: said plainly, not counted.
  gh.set({ comments: [{ author: { login: 'lead' }, body: '/approve fedcba987654 looked fine earlier' }] });
  await row.getByRole('button', { name: 'Check again' }).click();
  await expect(row).toHaveAttribute('data-pr-approval-state', 'older');
  await expect(row).toContainText('another commit');
  // The approval for the sent commit: who and which commit.
  gh.set({ comments: [{ author: { login: 'lead' }, body: '/approve fedcba987654 looked fine earlier' }, { author: { login: 'reviewer' }, body: '/approve 0123456789ab Design matches the ticket' }] });
  await row.getByRole('button', { name: 'Check again' }).click();
  await expect(row).toHaveAttribute('data-pr-approval-state', 'approved');
  await expect(row).toContainText('Approved by reviewer for 0123456');
  if (process.env.DESIGNC_SHOTS) { await row.scrollIntoViewIfNeeded(); await shotAt2x(session.app, page, path.join(process.env.DESIGNC_SHOTS, 'approve-on-pr-pane.png')); }
});

test('approve on PR: a PR that moved while the confirm was open is not approved; the new commit is shown and asked again', async () => {
  const { reg, gh } = sentOnGithub();
  session = await launch(reg, { gh });
  const { page } = session;
  const dlg = await openApprove(page);
  await expect(dlg.getByLabel('Reason')).toBeVisible(); // the confirm has read the PR at the first commit
  gh.set({ headRefOid: APPROVE_MOVED });
  await dlg.getByLabel('Reason').fill('ok');
  await dlg.getByRole('button', { name: 'Post approval' }).click();
  // Nothing was posted; the sent commit no longer matches, so the next confirm says so and offers no post.
  await expect(page.locator('[data-approve-pr]')).toContainText('moved from 0123456 to fedcba9');
  expect(gh.posted()).toEqual([]);
});

test('approve on PR: a PR that is already merged, or already approved at that commit, is said so and nothing is posted', async () => {
  const { reg, gh } = sentOnGithub();
  session = await launch(reg, { gh });
  const { page } = session;
  gh.set({ state: 'MERGED' });
  let dlg = await openApprove(page);
  await expect(dlg).toContainText('already merged');
  await expect(dlg.getByRole('button', { name: 'Post approval' })).toHaveCount(0);
  await dlg.getByRole('button', { name: 'Close' }).click();
  gh.set({ state: 'OPEN', comments: [{ author: { login: 'reviewer' }, body: '/approve 0123456 done' }] });
  dlg = await openApprove(page);
  await expect(dlg).toContainText('already approved');
  await expect(dlg.getByRole('button', { name: 'Post approval' })).toHaveCount(0);
  expect(gh.posted()).toEqual(['/approve 0123456 done']); // only the seeded one
});

// A run parked (or failed) for a reason that is not a checkpoint, then the handover was sent again: the PR has a new head to approve.
function runEnded(reg, status, resentAfter) {
  const row = (kind, ts, extra) => JSON.stringify({ schema_version: 1, event_id: `e2e-${kind}-${ts}`, ts, by: 'factory', system: 'factory', kind, handover: '20261222-abcdef12', run: 'run-9', ...extra }) + '\n';
  const t = Date.now() - (resentAfter ? 60000 : -60000);
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  fs.appendFileSync(path.join(reg, 'ledger/pipeline.jsonl'), row('run_started', t - 2000) + row('run_ended', t, { status, reason: 'waiting on a decision D-0007' }));
}

for (const status of ['parked', 'failed']) test(`approve on PR: after a ${status} run and a re-send, the pane says so and offers Approve; after approval it points to the build`, async () => {
  const { reg, gh } = sentOnGithub();
  runEnded(reg, status, true);
  session = await launch(reg, { gh });
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const fx = page.locator('#sbBody [data-pm="factory"]');
  await expect(fx).toHaveAttribute('data-fs-state', status);
  await expect(fx.locator('[data-fs-resent]')).toContainText('You sent the handover again after this run ended');
  await expect(fx.locator('[data-fs-resent]')).toContainText('approve it on the PR');
  if (process.env.DESIGNC_SHOTS || process.env.SMALL_FIXES_SHOT) await fx.screenshot({ path: path.join(process.env.SMALL_FIXES_SHOT || process.env.DESIGNC_SHOTS, `resent-${status}.png`) }).catch(() => {}); // a picture only: the pane may redraw under it
  await fx.getByRole('button', { name: 'Approve on PR' }).click();
  const dlg = page.locator('[data-approve-pr]');
  await dlg.getByLabel('Reason').fill('Fixed the design');
  await dlg.getByRole('button', { name: 'Post approval' }).click();
  await expect(page.getByText(/Approved 0123456 on PR 7/)).toBeVisible();
  expect(gh.posted()).toEqual(['/approve 0123456789ab Fixed the design']);
  await expect(fx.getByRole('button', { name: 'Approve on PR' })).toHaveCount(0);
  await expect(fx.locator('[data-fs-resent]')).toContainText('You approved it. Next: build it');
});

test('approve on PR: a run that parked with nothing sent after it shows no Approve button and no re-send note', async () => {
  const { reg, gh } = sentOnGithub();
  runEnded(reg, 'parked', false);
  session = await launch(reg, { gh });
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const fx = page.locator('#sbBody [data-pm="factory"]');
  await expect(fx).toHaveAttribute('data-fs-state', 'parked');
  await expect(fx.locator('[data-fs-resent]')).toHaveCount(0);
  await expect(fx.getByRole('button', { name: 'Approve on PR' })).toHaveCount(0);
});

test('approve on PR: a failure shows why, what to do and the comment to post by hand', async () => {
  const { reg, gh } = sentOnGithub();
  session = await launch(reg, { gh });
  const { page } = session;
  const dlg = await openApprove(page);
  gh.set({ failComment: 'HTTP 403: Resource not accessible by integration' }); // the host refuses the comment
  await dlg.getByLabel('Reason').fill('ok');
  await dlg.getByRole('button', { name: 'Post approval' }).click();
  await expect(page.locator('[data-ap-error]')).toContainText('permission');
  await expect(page.locator('[data-ap-line]')).toHaveText('/approve 0123456789ab ok');
});

// One screenshot at deviceScaleFactor 2: the window is emulated at 2x through the debugger, then captured.
async function shotAt2x(app, page, file) {
  const png = await app.evaluate(async ({ BrowserWindow }) => {
    const wc = BrowserWindow.getAllWindows()[0].webContents; wc.debugger.attach('1.3');
    const { width, height } = await wc.executeJavaScript('({ width: innerWidth, height: innerHeight })');
    await wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 2, mobile: false });
    const r = await wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png' });
    await wc.debugger.sendCommand('Emulation.clearDeviceMetricsOverride'); wc.debugger.detach();
    return r.data;
  });
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.from(png, 'base64'));
}
