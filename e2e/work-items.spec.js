// work items: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can track a work item @critical', async () => {
  const { execFileSync } = require('child_process');
  const { reg, dir } = copyRegistry('e2e/fixtures/ready-registry');
  const repo = path.join(dir, 'repo');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); git('add', '-A'); git('commit', '-q', '-m', 'first');
  git('switch', '-q', '-c', 'feature');
  fs.writeFileSync(path.join(repo, 'b.txt'), 'b\n'); git('add', '-A'); git('commit', '-q', '-m', 'the work');
  const commit = git('rev-parse', 'HEAD');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-booking.yaml'), [
    'id: W-booking', 'title: Booking endpoint', 'requirement: QT-1', 'elements: [Bookings API]', 'repo: ../repo',
    'writes: ["src/**"]', 'done_when:', '  - gate: "true"', '',
  ].join('\n'));

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-booking"]');
  await expect(item.getByText('backlog', { exact: true })).toBeVisible();

  await item.getByRole('button', { name: 'Start' }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_pulled').map(e => e.item)).toEqual(['W-booking']);

  await item.getByRole('button', { name: 'Run gates' }).click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.kind === 'item_gate').map(e => [e.gate, e.outcome, e.commit, e.dirty]))
    .toEqual([['true', 'pass', commit, false]]);

  // The gate passed, but the commit is only on a feature branch: Done is refused and says why.
  await item.getByRole('button', { name: 'Mark built', exact: true }).click();
  await page.locator('.askcard input').fill(commit);
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(item.getByText(`is not on main`, { exact: false })).toBeVisible();
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_done')).toHaveLength(0);

  // Once the commit is merged to main, Done is recorded.
  git('switch', '-q', 'main'); git('merge', '-q', '--ff-only', 'feature');
  await item.getByRole('button', { name: 'Mark built', exact: true }).click();
  await page.locator('.askcard input').fill(commit);
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_done').map(e => [e.item, e.commit])).toEqual([['W-booking', commit]]);
});

test('the Jira key button sets, refuses a bad or held key, and clears the key on a work item', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  const body = (id, extra) => `id: ${id}\ntitle: ${id}\nrequirement: QT-1\nelements: [Bookings API]\ndepends_on: []\n${extra}done_when:\n  - gate: "true"\n`;
  fs.writeFileSync(path.join(reg, 'work/W-a.yaml'), body('W-a', ''));
  fs.writeFileSync(path.join(reg, 'work/W-b.yaml'), body('W-b', 'jira: HELD-7\n'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const card = page.locator('[data-workitem="W-a"]');
  const ask = async v => { await card.getByRole('button', { name: /Jira key/ }).click(); await page.locator('.askcard input').fill(v); await page.locator('.askcard').getByRole('button', { name: 'OK' }).click(); };
  const text = () => fs.readFileSync(path.join(reg, 'work/W-a.yaml'), 'utf8');

  await ask('ABC-123');
  await expect(card.locator('[data-jira="ABC-123"]')).toBeVisible();
  expect(text()).toMatch(/^jira: ABC-123$/m);

  await ask('nope');
  await expect(page.getByText('not a Jira key like ABC-123')).toBeVisible();
  expect(text()).toMatch(/^jira: ABC-123$/m);

  await ask('HELD-7');
  await expect(page.getByText('already the ticket of work item W-b')).toBeVisible();
  expect(text()).toMatch(/^jira: ABC-123$/m);

  await ask('');
  await expect(card.locator('[data-jira]')).toHaveCount(0);
  expect(text()).not.toMatch(/^jira:/m);
});

test('a work item says what is first, with the action, then Ready to start (L2)', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const dslPath = path.join(reg, 'model/workspace.dsl'), good = fs.readFileSync(dslPath, 'utf8');
  // An unknown design property on Bookings API, the item's own element: an error that touches it.
  fs.writeFileSync(dslPath, good.replace('"d.risk" "low"', '"d.risk" "low"\n          "d.bogus" "x"'));
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'),
    'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-api"]');
  const line = item.locator('[data-startline]');
  await expect(line).toContainText('1 thing first');
  await line.locator('summary').click();
  await expect(line.getByRole('button', { name: 'Record decision' })).toBeVisible();
  await expect(item.getByRole('button', { name: 'Freeze item' })).toBeDisabled();
  // Fix the model: the line turns green.
  fs.writeFileSync(dslPath, good);
  await expect(item.locator('[data-startline="ready"]')).toContainText('Ready to start');
  // The Design gate says what it is, and that a work item can start before it is clear.
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(page.locator('#sbBody [data-gatenote]')).toContainText('You can start a work item before this is clear');
});

test('a frozen work item says when the design moved under it', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'),
    'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-api"]');
  await expect(item.getByText('Ready to start')).toBeVisible();
  await item.getByRole('button', { name: 'Freeze item' }).click();
  await expect(item.getByText('Design unchanged for this item since it was frozen.')).toBeVisible();
  const ids = fs.readdirSync(path.join(reg, 'handovers'));
  expect(ids).toHaveLength(1);
  expect(readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'handover').map(e => e.item)).toEqual(['W-api']);

  // The model changes under the frozen item: it says so and offers Freeze again.
  const model = path.join(reg, 'model', 'workspace.dsl');
  fs.writeFileSync(model, fs.readFileSync(model, 'utf8').replace('"ASP.NET Core"', '"ASP.NET Core 9"'));
  await expect(item.getByText('The design moved since this item was frozen', { exact: false })).toBeVisible({ timeout: 15000 });
  await expect(item.getByText('Bookings API changed since the design was frozen.')).toBeVisible();
  await expect(item.getByRole('button', { name: 'Freeze again' })).toBeVisible();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_recheck').map(e => e.stale)).toEqual([false, true]);
});

test('the work digest names what needs a person and what failed', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work', 'W-api.yaml'),
    'id: W-api\ntitle: Bookings API\nrequirement: QT-1\nelements: [Bookings API]\ndone_when:\n  - gate: "true"\n');
  const ev = (ts, kind, o) => JSON.stringify({ schema_version: 1, event_id: `e${ts}`, ts, kind, by: 'pipeline', ...o });
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), [
    ev(2, 'item_awaiting_human', { item: 'W-api', reason: 'Review the schema change' }),
    ev(1, 'item_gate', { item: 'W-api', gate: 'true', outcome: 'fail', source: 'pipeline', commit: 'a'.repeat(40), dirty: false, exit_code: 1 }),
  ].join('\n') + '\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await expect(page.getByText('Needs a decision (1)')).toBeVisible();
  await expect(page.getByText('W-api is waiting for a person: Review the schema change')).toBeVisible();
  await expect(page.locator('[data-digestempty]').filter({ hasText: 'Failed a gate' })).toBeVisible(); // empty sections fold into one line
  await page.locator('[data-workitem="W-api"]').getByRole('button', { name: 'Start' }).click();
  await expect(page.getByText('Needs a decision (1)')).toHaveCount(0);
  await expect(page.getByText('Failed a gate (1)')).toBeVisible();
  await expect(page.getByText('W-api: gate "true" failed at aaaaaaa')).toBeVisible();
});

test('a pipeline needs-decision in the gate is answered once, or marked resolved', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'nd1', ts: 1, kind: 'needs_decision',
    by: 'pipeline', id: 'ND-0001', question: 'Which retry policy?', status: 'open', element: 'Bookings/Bookings API' }) + '\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  const sidebar = page.locator('#sbBody');
  await expect(sidebar.locator('.clause').getByText('open needs-decision ND-0001: Which retry policy?')).toBeVisible();
  // Work counts it on its icon and answers it in place, like the gate.
  await expect(page.locator('#badge-work')).toHaveText('1');
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const digest = page.locator('#special');
  await expect(digest.getByText('Which retry policy?')).toBeVisible();
  await expect(digest.getByRole('button', { name: 'Answer with a decision' })).toBeVisible();
  await expect(digest.getByRole('button', { name: 'Mark resolved' })).toBeVisible();
  await page.getByRole('button', { name: 'Design' }).click();
  // Answering asks first, so a stray click or Cancel writes nothing.
  await sidebar.getByRole('button', { name: 'Answer with a decision' }).first().click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  expect(fs.existsSync(path.join(reg, 'decisions')) ? fs.readdirSync(path.join(reg, 'decisions')) : []).toEqual([]);
  // The draft binds the element by its name, not the pipeline's elements.json id.
  await sidebar.getByRole('button', { name: 'Answer with a decision' }).first().click();
  await page.locator('.askbox').getByRole('textbox').fill('Retry twice with jitter');
  await page.locator('.askbox').getByRole('button', { name: 'OK' }).click();
  // Then the command that proves it, so the decision can pass its check once bound; a description is asked again.
  await expect(page.locator('.askbox')).toContainText('What command proves it');
  await page.locator('.askbox').getByRole('textbox').fill('Model: retries are bounded');
  await page.locator('.askbox').getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('.askbox')).toContainText('description, not a command');
  await page.locator('.askbox').getByRole('textbox').fill('python3 checks/retry.py');
  await page.locator('.askbox').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'decisions')) ? fs.readdirSync(path.join(reg, 'decisions')) : []).toEqual(['retry-twice-with-jitter.yaml']);
  const answered = fs.readFileSync(path.join(reg, 'decisions', 'retry-twice-with-jitter.yaml'), 'utf8');
  expect(answered).toMatch(/^binds: \[Bookings API\]$/m);
  expect(answered).toMatch(/^  - "python3 checks\/retry.py"$/m);
  // Answering with a decision closes the question, so the gate no longer offers it.
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'needs_decision_resolved').map(e => e.id)).toEqual(['ND-0001']);
  await expect(sidebar.getByRole('button', { name: 'Mark resolved' })).toHaveCount(0);
  // A question that needs no decision is closed from the gate itself.
  fs.appendFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'nd2', ts: 2, kind: 'needs_decision',
    by: 'pipeline', id: 'ND-0002', question: 'Which log level?', status: 'open' }) + '\n');
  await expect(sidebar.locator('.clause').getByText('open needs-decision ND-0002: Which log level?', { exact: true })).toBeVisible();
  await sidebar.getByRole('button', { name: 'Mark resolved' }).first().click();
  await page.locator('.askbox').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'needs_decision_resolved').map(e => e.id)).toEqual(['ND-0001', 'ND-0002']);
  await expect(sidebar.getByRole('button', { name: 'Mark resolved' })).toHaveCount(0);
  await expect(page.locator('#badge-work')).toHaveText('');
});

test('a bug QA reports becomes an item; Grill-me explains why it happened; Done records the escape classified from the approved cause', async () => {
  test.setTimeout(120000);
  const { execFileSync } = require('child_process');
  const yaml = require('js-yaml');
  const { reg, dir } = copyRegistry('e2e/fixtures/ready-registry');
  const repo = path.join(dir, 'repo');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(repo); git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'fix\n'); git('add', '-A'); git('commit', '-q', '-m', 'the fix');
  const commit = git('rev-parse', 'HEAD');
  const cfg = path.join(reg, 'designc.json');
  fs.writeFileSync(cfg, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfg, 'utf8')), acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'cause' } } } }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  // New bug: what is wrong, expected, actual, then where (no requirement: the part of the design).
  await page.locator('#special [data-work="newbug"]').click();
  const ask = page.locator('.askcard');
  await ask.locator('input').fill('A booking with no traveller is accepted'); await ask.getByRole('button', { name: 'OK' }).click();
  await ask.locator('input').fill('it is refused'); await ask.getByRole('button', { name: 'OK' }).click();
  await ask.locator('input').fill('it is saved with no traveller'); await ask.getByRole('button', { name: 'OK' }).click();
  await page.locator('.askbox').getByRole('button', { name: 'None: it is not about one requirement' }).click();
  await page.locator('.askbox').getByRole('button', { name: 'Bookings API' }).click();
  await ask.getByRole('button', { name: 'OK' }).click(); // the title, prefilled with what is wrong
  const wdir = path.join(reg, 'work');
  await expect.poll(() => fs.existsSync(wdir) && fs.readdirSync(wdir).length).toBe(1);
  const file = path.join(wdir, fs.readdirSync(wdir)[0]);
  let item = yaml.load(fs.readFileSync(file, 'utf8'));
  expect([item.requirement, item.elements, item.evidence]).toEqual([undefined, ['Bookings API'], [{ bug: 'A booking with no traveller is accepted', expected: 'it is refused', actual: 'it is saved with no traveller' }]]);
  // The person checks the scope (repo and gate), as the item file asks.
  fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace(/^# repo: .*$/m, 'repo: ../repo').replace('gate: "TODO a command that exits 0 when this is done"', 'gate: "true"'));
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.evaluate(() => openSpecial('special:work')); // back to the Work tab (New item opened the file beside it)
  const card = page.locator(`#special [data-workitem="${item.id}"]`);
  await card.getByRole('button', { name: 'Why did this happen?' }).click();
  // A cause citing a file that does not exist is refused before any card; the real one comes as a card with the item diff.
  await expect(page.locator('#agent')).toContainText('do not exist in the registry or the codebase: docs/nowhere.md');
  const agcard = page.locator('#agent .agcard');
  await expect(agcard).toContainText('Should have been caught by acceptance');
  await agcard.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => (yaml.load(fs.readFileSync(file, 'utf8')).cause || {}).origin).toBe('spec_gap');
  await expect(card).toContainText('cause: spec_gap');
  // Start, gates, Done: one confirm records the escape and its classification from the approved cause.
  await card.getByRole('button', { name: 'Start' }).click();
  await card.getByRole('button', { name: 'Run gates' }).click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.kind === 'item_gate').map(e => e.outcome)).toEqual(['pass']);
  await card.getByRole('button', { name: 'Mark built', exact: true }).click();
  await page.locator('.askcard input').fill(commit);
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'escape_classified').map(e => [e.caught_by, e.origin])).toEqual([['acceptance', 'spec_gap']]);
  const esc = readLedger(reg, 'designc.jsonl').find(e => e.kind === 'escape');
  expect([esc.payload.countermeasure, esc.payload.gate, esc.payload.reference, esc.ref]).toEqual(['test', 'rejects a booking with no traveller', item.id, undefined]);
});

// F1: an item has a kind. designc suggests it, one click confirms it, and the kind decides the one Next step.
test('a work item titled with "bug": confirm the suggested kind, then Next asks for a repro test', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-bug.yaml'), [
    'id: W-bug', 'title: Fix the bug in booking totals', 'reason: "totals are wrong"', 'elements: [Bookings API]',
    'done_when:', '  - gate: "true"', '',
  ].join('\n'));
  session = await launch(reg);
  const { page } = session;
  // No built-in agent (claude, codex, gemini, copilot) is offered in e2e mode: a click must never start a paid agent.
  expect(await page.evaluate(() => window.host.acpAgents())).toEqual({});
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-bug"]');
  await expect(item.locator('[data-kindnext]')).toHaveCount(0);
  await item.getByRole('button', { name: 'Looks like a bug: confirm' }).click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'work/W-bug.yaml'), 'utf8')).toContain('\nkind: bug\n');
  expect(fs.readFileSync(path.join(reg, 'work/W-bug.yaml'), 'utf8')).toBe(['id: W-bug', 'title: Fix the bug in booking totals', 'kind: bug', 'reason: "totals are wrong"', 'elements: [Bookings API]', 'done_when:', '  - gate: "true"', ''].join('\n'));
  await expect(item.locator('[data-kind="bug"]')).toBeVisible();
  await expect(item.getByRole('button', { name: /Looks like/ })).toHaveCount(0);
  // Freezing a bug needs its repro test; Next asks for it.
  await expect(item.getByRole('button', { name: 'Write a repro test for W-bug' })).toBeVisible();
  await item.getByRole('button', { name: 'Write a repro test for W-bug' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'test-scenarios/W-bug-repro-1.yaml'))).toBe(true);
  expect(fs.readFileSync(path.join(reg, 'test-scenarios/W-bug-repro-1.yaml'), 'utf8')).toContain('repro_of: "W-bug"');
});

test('a spike is never offered Freeze; Next asks to record the finding', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-spike.yaml'), [
    'id: W-spike', 'title: Can the vendor feed carry our load', 'kind: spike', 'target: { investigation: "can the vendor feed carry our load" }',
    'done_when:', '  - checklist: "Finding written up"', '',
  ].join('\n'));
  fs.writeFileSync(path.join(reg, 'work/W-plain.yaml'), [
    'id: W-plain', 'title: Booking endpoint', 'requirement: QT-1', 'elements: [Bookings API]', 'done_when:', '  - gate: "true"', '',
  ].join('\n'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const spike = page.locator('[data-workitem="W-spike"]');
  await expect(spike.locator('[data-kind="spike"]')).toBeVisible();
  await expect(spike.getByRole('button', { name: 'Record the finding' })).toBeVisible();
  await expect(spike.getByRole('button', { name: /Freeze/ })).toHaveCount(0);
  // An item with no kind behaves as before: no Next line, and it keeps the Freeze button when it can be frozen.
  const plain = page.locator('[data-workitem="W-plain"]');
  await expect(plain.locator('[data-kindnext]')).toHaveCount(0);
  await expect(plain.getByRole('button', { name: /Freeze/ })).toHaveCount(1);
});

// F5: a work item that changes structure needs a design review before it freezes. The findings come from the model, each converts in one
// click or is accepted or dismissed with a reason, and recording the review (every finding judged) is what lifts the block.
test('an item that adds a container shows "Review the design", cannot freeze until the review is recorded, and then can', async () => {
  const yaml = require('js-yaml');
  const Landing = require('../renderer/landing.js');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  // The model has one boundary crossing with no authentication or encryption declared (Spoofing and Tampering are evidence); the gate's own
  // DC006 and DC011 warnings on it are suppressed with a reason so that the design review is the only thing between the item and its freeze.
  fs.writeFileSync(path.join(reg, 'model/workspace.dsl'), `workspace "Bookings" {
  model {
    reseller = person "Reseller" { properties { "d.zone" "internal" } }
    bookings = softwareSystem "Bookings" {
      api = container "Bookings API" "Prices a booking" "ASP.NET Core" { properties { "d.zone" "internal" "d.code" "src/**" "d.risk" "low" } }
    }
    pay = softwareSystem "Payments" "Takes the money" "External" { properties { "d.zone" "partner" } }
    reseller -> api "Requests a booking" "HTTPS" { properties { "d.interaction" "sync" } }
    api -> pay "Charges" "HTTPS" {
      properties {
        "d.interaction" "sync"
        "d.suppress" "DC006: reviewed in the design review; DC011: operation named later"
      }
    }
  }
}
`);
  // The page has no quality keyword: the quality step asks, and the person has answered No, so the review is the next step.
  fs.appendFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'quality: none\n');
  fs.mkdirSync(path.join(reg, 'pages'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'pages/QT-1.md'), '---\nid: QT-1\ntitle: A reseller can request a booking\nversion: 1\n---\n# A reseller can request a booking\n\nA reseller requests a booking.\n');
  fs.mkdirSync(path.join(reg, 'test-scenarios'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'test-scenarios/QT-1-ts-01.yaml'), 'id: QT-1-ts-01\nrequirement: QT-1\ntitle: Booked\ngiven:\n  - a reseller\nwhen:\n  - they request a booking\nthen:\n  - it is priced\nby: qa\n');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-rev.yaml'), ['id: W-rev', 'title: Price quotes in their own service', 'requirement: QT-1', 'elements: [Bookings API]', 'writes: ["src/**"]', 'done_when:', '  - gate: "true"', '  - review: landing', ''].join('\n'));
  const rec = { ...Landing.newItemRecord('W-rev'), entry: { kind: 'action', node: 'Bookings API' }, path: [{ stage: 'api', node: 'Bookings API' }],
    changes: [{ node: 'Quotes API', what: 'a new service that prices a quote', requirement: 'QT-1' }], principle: { none: 'plumbing' } };
  const text = yaml.dump(rec, { lineWidth: -1, noRefs: true });
  const ap = Landing.prepareApprove({ rec, loadedText: text, currentText: text, yaml, file: 'landings/W-rev.yaml', by: 'e2e', at: '2026-12-03T10:00:00Z', effects: { callers: [], readers: [], consumers: [], unknown: [] } });
  expect(ap.ok).toBe(true);
  fs.mkdirSync(path.join(reg, 'landings'));
  fs.writeFileSync(path.join(reg, 'landings/W-rev.yaml'), ap.text);

  session = await launch(reg);
  const { page } = session;
  await page.evaluate(row => recordEvent('landing_approved', row), ap.ledgerRow);
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'landing_approved').length).toBe(1);

  // The tracker names the review as the next step, and says why.
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const flow = page.locator('#sbBody .reqflow:has([data-req="QT-1"])');
  await expect(flow.locator('[data-flow="review"]')).toHaveText('Next: Review the design of W-rev');
  await expect(flow.locator('[data-flow="noreview"]')).toHaveCount(0); // a structural change has no "Not needed"
  await flow.locator('[data-flow="review"]').click();
  // The step is the item's wizard's, so Next opens the wizard at its design review; the card is the item's, in Work.
  await expect(page.locator('[data-wizard="W-rev"]')).toHaveAttribute('data-wizard-step', 'review');
  await page.locator('[data-wizard="W-rev"]').locator('[data-dr="open"]').click();
  await page.getByRole('button', { name: 'Work', exact: true }).click();

  // The freeze is blocked, with the one clause that says why.
  const item = page.locator('[data-workitem="W-rev"]');
  await expect(item).toContainText('its design review is not recorded');
  await expect(item.getByRole('button', { name: 'Freeze item' })).toBeDisabled();
  await expect(item.locator('[data-dr="card"]')).toContainText('the landing adds a new container, Quotes API');
  const findings = item.locator('[data-finding]');
  await expect(findings).toHaveCount(3);
  await expect(findings.filter({ hasText: 'Spoofing' })).toHaveCount(1);
  await expect(findings.filter({ hasText: 'Tampering' })).toHaveCount(1);
  await expect(findings.filter({ hasText: 'misbehaves' })).toHaveCount(1);
  await expect(item.getByRole('button', { name: 'Record the review' })).toBeDisabled();

  // A boundary finding is no longer made into a decision (decisions are exceptions): it offers Grill-me, which proposes a model edit. Not clicked here, so no agent starts.
  await expect(findings.filter({ hasText: 'Spoofing' }).getByRole('button', { name: 'Ask the agent' })).toBeVisible();
  await expect(findings.filter({ hasText: 'Spoofing' }).getByRole('button', { name: 'Make it a decision' })).toHaveCount(0);

  // Dismissing needs a reason; the last finding is accepted with one. Nothing here starts an agent.
  await findings.filter({ hasText: 'Tampering' }).getByRole('button', { name: 'Dismiss' }).click();
  await page.locator('.askcard input').fill('   ');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(findings.filter({ hasText: 'Tampering' }).locator('[data-dr-verdict]')).toHaveCount(0); // a blank reason judges nothing
  await findings.filter({ hasText: 'Tampering' }).getByRole('button', { name: 'Dismiss' }).click();
  await page.locator('.askcard input').fill('the link is a private peering');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(item.getByRole('button', { name: 'Record the review' })).toBeDisabled();
  await findings.filter({ hasText: 'misbehaves' }).getByRole('button', { name: 'Accept' }).click();
  await page.locator('.askcard input').fill('Reseller retries');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await findings.filter({ hasText: 'Spoofing' }).getByRole('button', { name: 'Accept' }).click();
  await page.locator('.askcard input').fill('Authenticated at the gateway');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await item.getByRole('button', { name: 'Record the review' }).click();

  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'design_reviewed').map(e => [e.item, e.outcome, e.structural, e.findings.map(f => f.verdict).sort()])).toEqual([['W-rev', 'reviewed', true, ['accepted', 'accepted', 'dismissed']]]);
  await expect(item.locator('[data-dr="recorded"]')).toContainText('recorded, 3 findings judged');
  await expect(item.getByRole('button', { name: 'Freeze item' })).toBeEnabled();
  await item.getByRole('button', { name: 'Freeze item' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'handovers')) && fs.readdirSync(path.join(reg, 'handovers')).length).toBe(1);
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(flow.locator('.flowdot[title^="design reviewed"]')).toHaveText('●');
});
