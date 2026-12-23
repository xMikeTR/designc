// decisions: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { NO_PRESETS } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('a decision card on an accept decision offers the next step, and the TODO is replaced once the card is approved', async () => {
  const { reg } = copyRegistry('sample-registry');
  // accept decisions only: a fix/build decision is a receipt and is never offered a checker.
  const dec = (id, checks) => `id: ${id}\nstatus: bound\neffect: accept\nrequirement: DEMO-1234\nbinds: [Bookings DB]\nresolves: [DC009]\nstatement: "${id} statement"\n${checks}\n`;
  fs.writeFileSync(path.join(reg, 'decisions/D-0003.yaml'), dec('D-0003', 'checks:\n  - "TODO ./checks/occ.sh: writers use rowversion"'));
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), dec('D-0002', 'checks: []'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  // red until built: a check with no green result is a warning (folded under Worth a look), not a blocker
  const warn = page.locator('[data-a="togglewarn"][aria-expanded="false"]');
  if (await warn.count()) await warn.click();
  await openSettled(page);
  const todo = page.locator('#sbBody .item', { hasText: 'D-0003' }).first();
  await expect(todo.getByRole('button', { name: 'Write the check' })).toBeVisible();
  await expect(todo.getByRole('button', { name: 'Run check' })).toHaveCount(0);
  await expect(page.locator('#sbBody .item', { hasText: 'D-0002' }).first().getByRole('button', { name: 'Draft a check' })).toBeVisible();
  // Approving the card (its apply is what the Approve button runs) replaces the TODO; then the check can run.
  await page.evaluate(async () => {
    const card = WRITERS.write_check({ decision: 'D-0003', script: '#!/usr/bin/env bash\n[ -f decisions/D-0003.yaml ] || { echo "missing"; exit 1; }\nexit 0\n', summary: 'x' });
    await card.apply();
  });
  await expect.poll(() => fs.readFileSync(path.join(reg, 'decisions/D-0003.yaml'), 'utf8')).toMatch(/bash \.\/checks\/occ\.sh/);
  await expect(todo.getByRole('button', { name: 'Run check' })).toBeVisible();
  await expect(todo.getByRole('button', { name: 'Write the check' })).toHaveCount(0);
  // set_check fills a decision that has none.
  await page.evaluate(async () => { await WRITERS.set_check({ decision: 'D-0002', check: 'bash ./checks/b.sh', summary: 'x' }).apply(); });
  await expect.poll(() => fs.readFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'utf8')).toMatch(/^checks:\n  - "?bash \.\/checks\/b\.sh/m);
});

// S1c/K2: an accept or business decision with no runnable check can be offered a draft (on request, never on bind); one card, one approval.
// The agent is e2e/mock-checker-agent.js (no model); the real presets are switched off or refused by the shim.
// Bound decisions with nothing open sit under a folded Settled group; open every folded group so the cards show.
async function openSettled(page) {
  for (let i = 0; i < 6; i++) {
    const t = page.locator('#sbBody [data-gtoggle][data-gopen="0"]');
    if (!(await t.count())) break;
    await t.first().click();
  }
}

// effect accept: a fix/build decision is a receipt that never gets a checker, so the check journeys use an accept decision.
function checkerRegistry({ agent, body, summary = 'Passes when: the decision file names its id.\nFails when: the model text is missing.' }) {
  const { reg } = copyRegistry('sample-registry');
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'id: D-0002\nstatus: bound\nkind: technical\neffect: accept\nrequirement: DEMO-1234\nbinds: [Bookings DB]\nresolves: [DC009]\nstatement: "Writers use rowversion"\nchecks: []\nrationale: "why"\n');
  const cfgFile = path.join(reg, 'designc.json');
  const mock = agent ? { mock: { label: 'Mock checker', command: 'node', args: [path.join(__dirname, 'mock-checker-agent.js')], env: { MOCK_DECISION: 'D-0002', MOCK_SCRIPT_BODY: body, MOCK_SUMMARY: summary } } } : {};
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), acpAgents: { ...NO_PRESETS, ...mock } }, null, 2));
  return reg;
}

async function bindD2(page) {
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await openSettled(page);
  await page.locator('#sbBody .item', { hasText: 'D-0002' }).getByRole('button', { name: 'Draft a check', exact: true }).first().click();
}

const PASSING = '#!/usr/bin/env bash\ngrep -q "id: D-0002" decisions/D-0002.yaml || { echo "decision file lost its id"; exit 1; }\nexit 0\n';

const FAILING = '#!/usr/bin/env bash\ngrep -q "no-such-text" model/workspace.dsl || { echo "model text is missing"; exit 1; }\nexit 0\n';

test('Draft a check on an accept decision drafts it; Approve and run saves, replaces and records a pass', async () => {
  test.setTimeout(90000);
  const reg = checkerRegistry({ agent: true, body: PASSING });
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await bindD2(page);
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('Passes when');
  await expect(card).toContainText('Fails when');
  await expect(card.locator('pre')).toContainText('exit 1');
  // Nothing is written or run before the person approves.
  expect(fs.existsSync(path.join(reg, 'checks/D-0002.sh'))).toBe(false);
  expect(fs.readFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'utf8')).toMatch(/^checks: \[\]$/m);
  expect(readLedger(reg, 'checks.jsonl').filter(e => e.decision === 'D-0002')).toEqual([]);
  await card.getByRole('button', { name: 'Approve and run' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'checks/D-0002.sh'))).toBe(true);
  await expect.poll(() => fs.readFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'utf8')).toMatch(/bash \.\/checks\/D-0002\.sh/);
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.decision === 'D-0002').map(e => e.outcome)).toEqual(['pass']);
  await expect(page.locator('#toasts .toast').filter({ hasText: 'D-0002: the new check passed' })).toBeVisible();
});

test('a drafted check that fails is shown as failed and is never auto-fixed', async () => {
  test.setTimeout(90000);
  const reg = checkerRegistry({ agent: true, body: FAILING });
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await bindD2(page);
  const card = page.locator('#agent .agcard');
  await card.getByRole('button', { name: 'Approve and run' }).click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.decision === 'D-0002').map(e => e.outcome)).toEqual(['fail']);
  await expect(page.locator('#toasts .toast').filter({ hasText: 'the new check FAILED' })).toBeVisible();
  expect(fs.readFileSync(path.join(reg, 'checks/D-0002.sh'), 'utf8')).toBe(FAILING);
  await page.waitForTimeout(1500);
  expect(readLedger(reg, 'checks.jsonl').filter(e => e.decision === 'D-0002').length).toBe(1);
  // Red until built: at design a failing check is a warning (folded under Worth a look); it blocks at merge.
  const warn = page.locator('[data-a="togglewarn"][aria-expanded="false"]');
  if (await warn.count()) await warn.click();
  await expect(page.locator('#sbBody .clause', { hasText: 'D-0002: check not green yet (expected until built)' })).toBeVisible();
  // K4: the Design card says so too: amber "to build", not a red "failing" (it never passed).
  await openSettled(page);
  const tag = page.locator('#sbBody .item', { hasText: 'D-0002' }).locator('.tag.warning', { hasText: 'to build' });
  await expect(tag).toBeVisible();
  await expect(tag).toHaveAttribute('title', "Red until it's built. Blocks only at merge");
  await expect(page.locator('#sbBody .item', { hasText: 'D-0002' }).locator('.tag.fail')).toHaveCount(0);
});

test('with no agent, Draft a check says why and the button stays', async () => {
  const reg = checkerRegistry({ agent: false });
  session = await launch(reg);
  const { page } = session;
  await bindD2(page);
  await expect(page.locator('#toasts .toast').filter({ hasText: 'No agent is set up to draft the check for D-0002' })).toBeVisible();
  await expect(page.locator('#sbBody .item', { hasText: 'D-0002' }).getByRole('button', { name: 'Draft a check' }).first()).toBeVisible();
});

test('binding a fix decision with no check starts no draft and offers no check button', async () => {
  const reg = checkerRegistry({ agent: true, body: PASSING });
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'id: D-0002\nstatus: minted\nkind: technical\neffect: fix\nrequirement: DEMO-1234\nbinds: [Bookings DB]\nresolves: [DC009]\nstatement: "Writers use rowversion"\nchecks: ["TODO leftover"]\nrationale: "why"\n');
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await openSettled(page);
  const item = page.locator('#sbBody .item', { hasText: 'D-0002' });
  await expect(item.getByRole('button', { name: /Draft a check|Write the check/ })).toHaveCount(0);
  await item.getByRole('button', { name: 'Bind', exact: true }).first().click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'utf8')).toMatch(/^status: bound/m);
  await page.waitForTimeout(1500);
  await expect(page.locator('#agent .agcard')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Draft a check|Write the check/ })).toHaveCount(0);
  expect(fs.existsSync(path.join(reg, 'checks/D-0002.sh'))).toBe(false);
});

// K3: an old TODO check on a decision moves into the model: the agent proposes an acceptance case, the person approves one card,
// and only then is the artifact written and that one TODO removed.
test('Move to the model: a decision with a TODO shows the button; approving the card writes the acceptance case and removes the TODO', async () => {
  test.setTimeout(90000);
  const { reg } = copyRegistry('sample-registry');
  fs.writeFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'id: D-0002\nstatus: bound\nkind: technical\neffect: fix\nrequirement: DEMO-1234\nbinds: [Bookings DB]\nresolves: [DC009]\nstatement: "Writers use rowversion"\nchecks:\n  - "TODO writers use rowversion"\n  - "bash ./checks/keep.sh"\nrationale: "why"\n');
  const call = { name: 'move_check_to_model', arguments: { decision: 'D-0002', todo: 'TODO writers use rowversion', target: 'acceptance', summary: 'A user sees the conflict.', proposal: { requirement: 'DEMO-1234', element: 'Bookings DB', verified_by: ['api'], cases: [{ given: 'two writers update one booking', when: 'the second saves a stale copy', then: 'the API answers 409' }] } } };
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), acpAgents: { ...NO_PRESETS, mock: { label: 'Mock checker', command: 'node', args: [path.join(__dirname, 'mock-checker-agent.js')], env: { MOCK_CALL: JSON.stringify(call) } } } }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await openSettled(page);
  await expect(page.getByRole('button', { name: 'Move TODO checks to the model (1)' })).toBeVisible();
  await page.locator('#sbBody .item', { hasText: 'D-0002' }).getByRole('button', { name: 'Move to the model', exact: true }).first().click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('Removes');
  await expect(card).toContainText('TODO writers use rowversion');
  const before = fs.readFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'utf8');
  expect(before).toContain('TODO writers use rowversion');
  await card.getByRole('button', { name: /Approve/ }).click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'utf8')).not.toContain('TODO writers use rowversion');
  const after = fs.readFileSync(path.join(reg, 'decisions/D-0002.yaml'), 'utf8');
  expect(after).toContain('bash ./checks/keep.sh');
  const made = fs.readdirSync(path.join(reg, 'acceptance')).filter(f => fs.readFileSync(path.join(reg, 'acceptance', f), 'utf8').includes('the API answers 409'));
  expect(made.length).toBe(1);
  await expect(page.getByRole('button', { name: /Move TODO checks to the model/ })).toHaveCount(0);
});

// R5: propose_requirement_draft shows one card with a row per part. Nothing is written until a part is accepted and Apply is pressed.
// Scripted agent (MOCK_CALL), no model. Not run by the author of this spec: the orchestrator runs e2e.
test('Draft a requirement: the card starts with nothing accepted, and Apply writes only the accepted part', async () => {
  test.setTimeout(90000);
  const { reg } = copyRegistry('sample-registry');
  const acc = { kind: 'acceptance', element: 'Bookings DB', verified_by: ['api'], cases: [{ given: 'two writers update one booking', when: 'the second saves a stale copy', then: 'the API answers 409' }] };
  const call = { name: 'propose_requirement_draft', arguments: { requirement: 'DEMO-1234', summary: 'conflict handling', parts: [acc] } };
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), acpAgents: { ...NO_PRESETS, mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, 'mock-checker-agent.js')], env: { MOCK_CALL: JSON.stringify(call) } } } }, null, 2));
  const mine = () => (fs.existsSync(path.join(reg, 'acceptance')) ? fs.readdirSync(path.join(reg, 'acceptance')) : []).filter(f => fs.readFileSync(path.join(reg, 'acceptance', f), 'utf8').includes('the API answers 409'));
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Draft DEMO-1234');
  await page.locator('#agSend').click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('Acceptance criterion');
  await expect(card).toContainText('not decided');
  await expect(card.getByRole('button', { name: /Apply accepted parts/ })).toBeDisabled();
  expect(mine().length).toBe(0);
  await card.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(card.getByRole('button', { name: /Apply accepted parts/ })).toBeEnabled();
  expect(mine().length).toBe(0);
  await card.getByRole('button', { name: /Apply accepted parts/ }).click();
  await expect.poll(() => mine().length).toBe(1);
});

test('a decision card says how many options were considered, and says nothing when there are none', async () => {
  const { reg } = copyRegistry('sample-registry');
  const dec = (id, extra) => `id: ${id}\nstatus: bound\neffect: fix\nrequirement: DEMO-1234\nbinds: [Bookings DB]\nresolves: [DC009]\nstatement: "${id} statement"\n${extra}checks: []\n`;
  fs.writeFileSync(path.join(reg, 'decisions/D-0005.yaml'), dec('D-0005', 'options: [a, b]\n'));
  fs.writeFileSync(path.join(reg, 'decisions/D-0006.yaml'), dec('D-0006', ''));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  await openSettled(page);
  await expect(page.locator('#sbBody .item', { hasText: 'D-0005' }).first()).toContainText('2 options considered');
  await expect(page.locator('#sbBody .item', { hasText: 'D-0006' }).first()).not.toContainText('option');
});

test('a P criterion runs from the Design sidebar and its result lands in the ledger', async () => {
  // dotnet and p are stand-ins on PATH (the real toolchain is the selfcheck's job): they prove the click, the trusted runner, the folder
  // it runs in and the ledger event, without needing .NET on the machine that runs e2e.
  const { reg, dir } = copyRegistry('sample-registry');
  const bin = path.join(dir, 'fake-bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'dotnet'), '#!/bin/sh\necho 8.0.0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'p'), '#!/bin/sh\npwd >> "$(dirname "$0")/p-ran-in"\necho "p $*"\nexit 0\n', { mode: 0o755 });
  fs.mkdirSync(path.join(reg, 'acceptance'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'acceptance/AC-P-1.yaml'), 'id: AC-P-1\nrequirement: DEMO-1234\nelement: "Bookings DB"\nverified_by: [p]\np: {test: tcOptimistic, events: [eCommitted]}\ncases:\n  - {state: ready, given: two writers, when: both write, then: no update is lost}\n');
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  try { session = await launch(reg); } finally { process.env.PATH = oldPath; }
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const sidebar = page.locator('#sbBody');
  await sidebar.getByRole('button', { name: 'Run P test' }).first().click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.criterion === 'AC-P-1').map(e => e.outcome)).toEqual(['pass']);
  const ev = readLedger(reg, 'checks.jsonl').find(e => e.criterion === 'AC-P-1');
  expect(ev.check).toBe('p compile && p check -tc tcOptimistic -s 1000');
  expect(ev.p_hash).toMatch(/^[0-9a-f]{14}$/);
  expect(ev.decision).toBeUndefined();
  // It ran in the folder of the project that lists the file.
  // The toolchain probe runs at the registry root; compile and check run in the folder of the project that lists the file.
  expect(fs.readFileSync(path.join(bin, 'p-ran-in'), 'utf8').split('\n').filter(Boolean).slice(-2)).toEqual([path.join(reg, 'behaviour'), path.join(reg, 'behaviour')]);
  // The run clause is gone: the criterion's requirement no longer lists "no run recorded".
  await expect(sidebar.getByText('has no run recorded yet')).toHaveCount(0);
});

test('an element proves its idempotent property in the P model and the badge says so', async () => {
  // Same stand-ins as the P criterion journey: the real toolchain is the selfcheck's job.
  const { reg, dir } = copyRegistry('sample-registry');
  const bin = path.join(dir, 'fake-bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'dotnet'), '#!/bin/sh\necho 8.0.0\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'p'), '#!/bin/sh\npwd >> "$(dirname "$0")/p-ran-in"\necho "p $*"\nexit 0\n', { mode: 0o755 });
  const dslFile = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dslFile, fs.readFileSync(dslFile, 'utf8').replace('bookings = container "Bookings DB" "" "Azure SQL" "Database"', 'bookings = container "Bookings DB" "" "Azure SQL" "Database" {\n        properties {\n          "d.idempotent" "yes"\n          "d.idempotent.p" "tcIdempotent"\n        }\n      }'));
  const oldPath = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${oldPath}`;
  try { session = await launch(reg); } finally { process.env.PATH = oldPath; }
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const row = page.locator('#sbBody [data-prop]').filter({ hasText: 'Bookings DB' });
  await expect(row.locator('[data-propstatus]')).toHaveText('idempotent: declared');
  await row.getByRole('button', { name: 'Prove in model' }).click();
  await expect(row.locator('[data-propstatus]')).toHaveText('idempotent: verified in model');
  const ev = readLedger(reg, 'checks.jsonl').find(e => e.property === 'idempotent');
  expect(ev).toMatchObject({ kind: 'check', property: 'idempotent', proof: 'model', outcome: 'pass', check: 'p compile && p check -tc tcIdempotent -s 1000' });
  expect(ev.element).toMatch(/Bookings DB$/);
  expect(ev.p_hash).toMatch(/^[0-9a-f]{14}$/);
  expect(ev.decision).toBeUndefined();
  // It ran in the folder of the project that lists the file.
  expect(fs.readFileSync(path.join(bin, 'p-ran-in'), 'utf8').split('\n').filter(Boolean).slice(-2)).toEqual([path.join(reg, 'behaviour'), path.join(reg, 'behaviour')]);
});

// The same badge, in code: a ledger check on the code at a commit is "verified in code" while nothing under the element's d.code
// changed since that commit, and falls back once the code repo commits a change there. The code root is a real temp git repo.
test('a code check is verified in code until the element\'s code changes', async () => {
  const { execFileSync } = require('child_process');
  const { reg, dir } = copyRegistry('sample-registry');
  const code = path.join(dir, 'code');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: code, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(path.join(code, 'src/bookings'), { recursive: true }); fs.mkdirSync(path.join(code, 'src/other'));
  fs.writeFileSync(path.join(code, 'src/bookings/Store.cs'), 'class Store {}\n'); fs.writeFileSync(path.join(code, 'src/other/O.cs'), 'class O {}\n');
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'one');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase: '../code' }, null, 2));
  const dslFile = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dslFile, fs.readFileSync(dslFile, 'utf8').replace('bookings = container "Bookings DB" "" "Azure SQL" "Database"', 'bookings = container "Bookings DB" "" "Azure SQL" "Database" {\n        properties {\n          "d.idempotent" "yes"\n          "d.idempotent.p" "tcIdempotent"\n          "d.code" "src/bookings/**"\n          "d.risk" "low"\n        }\n      }'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const row = page.locator('#sbBody [data-prop]').filter({ hasText: 'Bookings DB' });
  const tag = row.locator('[data-propstatus]');
  await expect(tag).toHaveText('idempotent: declared');
  const id = await row.getAttribute('data-prop');
  const head = git('rev-parse', 'HEAD');
  expect((await page.evaluate(([element, commit]) => recordEvent('check', { element, property: 'idempotent', proof: 'code', check: 'dotnet test --filter Idempotent', commit, outcome: 'pass', source: 'local' }), [id, head])).ok).toBe(true);
  await expect(tag).toHaveText('idempotent: verified in code');
  // A change elsewhere in the repo is not a change to this element's code.
  fs.writeFileSync(path.join(code, 'src/other/O.cs'), 'class O { int x; }\n'); git('commit', '-qam', 'other');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.waitForTimeout(1500);
  await expect(tag).toHaveText('idempotent: verified in code');
  // A commit under d.code makes the old check say nothing about the code as it is now.
  fs.writeFileSync(path.join(code, 'src/bookings/Store.cs'), 'class Store { int x; }\n'); git('commit', '-qam', 'bookings');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(tag).toHaveText('idempotent: declared');
});

// A3: the Design sidebar sections are Needs you / Settled / Archived over the artifact index, grouped by a per-kind default.
test('a registry of 30 decisions shows what needs you first, folds the settled, hides the archived, and Supersede archives', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const put = (id, o) => fs.writeFileSync(path.join(reg, 'decisions', `${id}.yaml`),
    Object.entries({ id, statement: `Statement of ${id}`, ...o }).map(([k, v]) => `${k}: ${JSON.stringify(v)}`).join('\n') + '\n');
  fs.mkdirSync(path.join(reg, 'decisions'), { recursive: true });
  for (let i = 1; i <= 7; i++) put(`DN-${i}`, { status: 'minted', effect: 'fix', binds: i <= 4 ? ['Bookings API'] : i <= 6 ? ['Reseller'] : [] });
  for (let i = 1; i <= 16; i++) put(`DS-${String(i).padStart(2, '0')}`, { status: 'bound', effect: 'accept', binds: i <= 8 || i > 12 ? ['Bookings API'] : i <= 11 ? ['Reseller'] : [] });
  for (let i = 1; i <= 2; i++) put(`DB-${i}`, { status: 'bound', kind: 'business', requirement: 'QT-1', binds: ['QT-1'] });
  for (let i = 1; i <= 5; i++) put(`DX-${i}`, { status: 'superseded', effect: 'fix', binds: ['Bookings API'] });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  const sec = page.locator('.sec[data-sec="decisions"]'), items = sec.locator('.item'), ids = () => sec.locator('.item .id').allTextContents();
  // Header: 7 need you, 25 not archived (the 5 superseded are hidden).
  await expect(sec.locator('.sec-h')).toHaveText(/Decisions \(7 need you · 25\)/);
  // Default group is the element; no binds is "Not linked yet" and sorts first.
  await expect(sec.locator('.ghead').first()).toHaveText(/Not linked yet \(1 need you · 2\)/);
  await expect(sec.locator('.ghead', { hasText: 'Bookings API (4 need you · 16)' })).toBeVisible();
  await expect(sec.locator('.ghead', { hasText: 'Reseller (2 need you · 5)' })).toBeVisible();
  // Needs you shows only the open ones, each with its why; the settled are folded and the group with nothing open is folded.
  expect((await ids()).sort()).toEqual(['DN-1', 'DN-2', 'DN-3', 'DN-4', 'DN-5', 'DN-6', 'DN-7']);
  await expect(items.filter({ hasText: 'DN-7' }).locator('.why')).toHaveText(/minted/);
  await expect(sec.locator('.ghead', { hasText: 'QT-1 (2)' })).toBeVisible();
  // A decision with no binds sits under "Not linked yet": it is the first group's only open row.
  await expect(sec.locator('.agrp').first().locator('.item .id')).toHaveText(['DN-7']);
  // Settled expands.
  await sec.locator('.agrp', { hasText: 'Bookings API' }).locator('.ghead.sub', { hasText: 'Settled (12)' }).click();
  await expect(items).toHaveCount(7 + 12);
  expect(await ids()).toContain('DS-01');
  // Archived stays hidden until asked for.
  expect(await ids()).not.toContain('DX-1');
  await sec.getByRole('button', { name: 'show archived (5)' }).click();
  await expect(sec.locator('.archived .item')).toHaveCount(5);
  await sec.getByRole('button', { name: 'hide archived (5)' }).click();
  await expect(sec.locator('.archived')).toHaveCount(0);
  // Group by status, remembered for this registry.
  await sec.locator('select[data-groupby="decision"]').selectOption('status');
  await expect(sec.locator('.ghead', { hasText: 'minted (7 need you · 7)' })).toBeVisible();
  expect(await page.evaluate(() => Object.entries(localStorage).filter(([k]) => k.startsWith('designc.groupBy:')).map(([, v]) => v))).toEqual(['{"decision":"status"}']);
  // No grouping: one list, Needs you first, Settled folded with its count.
  await sec.locator('select[data-groupby="decision"]').selectOption('none');
  await expect(sec.locator('.gsub', { hasText: 'Needs you (7)' })).toBeVisible();
  await sec.locator('.ghead.sub', { hasText: 'Settled (18)' }).click();
  await expect(items).toHaveCount(7 + 18);
  // Supersede asks, writes status: superseded, and the row moves to Archived.
  await items.filter({ hasText: 'DS-01' }).getByRole('button', { name: 'Supersede' }).click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'decisions/DS-01.yaml'), 'utf8')).toMatch(/^status: "?superseded/m);
  await expect(sec.locator('.sec-h')).toHaveText(/Decisions \(7 need you · 24\)/);
  expect(await ids()).not.toContain('DS-01');
  await sec.getByRole('button', { name: 'show archived (6)' }).click();
  await expect(sec.locator('.archived .item', { hasText: 'DS-01' })).toBeVisible();
});

test('user records one decision for two elements that share a finding code', async () => {
  const { reg } = copyRegistry('sample-registry');
  // DC005 fires on Surcharge Engine, and on Weather Feed Adapter once its suppression is lifted: one code on 2 elements.
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').split('\n').filter(l => !l.includes('"d.suppress" "DC005')).join('\n'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design' }).click();
  const sidebar = page.locator('#sbBody');
  await sidebar.getByText(/Worth a look/).click();
  const before = fs.readdirSync(path.join(reg, 'decisions')).length;
  await sidebar.getByRole('button', { name: 'Record for all 2' }).first().click();
  const box = page.locator('.askbox[data-batch]');
  await box.locator('[data-btitle]').fill('Fine for now');
  await box.locator('[data-bshared]').fill('Agreed in review');
  await expect(box.locator('[data-bbecause]').first()).toHaveValue('Agreed in review');
  await box.getByRole('button', { name: 'Record 2 decisions' }).click();
  await expect.poll(() => fs.readdirSync(path.join(reg, 'decisions')).length).toBe(before + 2);
  const texts = ['fine-for-now', 'fine-for-now-2'].map(id => fs.readFileSync(path.join(reg, `decisions/${id}.yaml`), 'utf8'));
  expect(texts.map(t => /^binds: \[(.*)\]$/m.exec(t)[1]).sort()).toEqual(['Surcharge Engine', 'Weather Feed Adapter']);
  for (const t of texts) { expect(t).toMatch(/^resolves: \[DC005\]$/m); expect(t).toMatch(/^rationale: "Agreed in review"$/m); }
  // Those findings now have a decision: the batch button is gone and each row names its decision.
  await expect(sidebar.getByRole('button', { name: /^Record for all/ })).toHaveCount(0);
  await expect(sidebar.getByRole('button', { name: /^Fix decision fine-for-now/ })).toHaveCount(2);
});
