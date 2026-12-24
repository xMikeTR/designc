// change: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can start a change from a requirement, add an item and switch to main and back', async () => {
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-export.yaml'), ['id: W-export', 'title: Export the bookings', 'requirement: QT-1', 'elements: [Bookings API]', 'done_when:', '  - gate: "true"', ''].join('\n'));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');

  session = await launch(reg);
  const { page } = session;
  const chip = page.locator('#status button[data-git]');
  await expect(chip).toHaveText('main');
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(page.locator('#sbBody [data-chg-unit]')).toHaveCount(0);

  // Start change on a requirement: a branch, its record, a commit and a ledger line, all from the button.
  await page.locator('#sbBody').getByRole('button', { name: 'Start change' }).click();
  await page.locator('.askcard input').fill('orders');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(chip).toHaveText('⎇ change/orders · 1 unit');
  await expect(page.locator('#sbBody [data-chg-unit="requirement:QT-1"]')).toBeVisible();
  const started = readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'change_started');
  expect(started.map(e => [e.change, e.base])).toEqual([['orders', 'main']]);
  expect(git('show', `${started[0].commit}:changes/orders.yaml`)).toContain('requirement: QT-1');
  expect(git('status', '--porcelain')).toBe('');

  // Add item: appended to the record and committed on the branch.
  await page.locator('#sbBody').getByRole('button', { name: 'Add item' }).click();
  await page.locator('.askcard').getByRole('button', { name: /^W-export/ }).click();
  await expect(chip).toHaveText('⎇ change/orders · 2 units');
  await expect(page.locator('#sbBody [data-chg-unit="item:W-export"]')).toBeVisible();
  expect(git('show', 'change/orders:changes/orders.yaml')).toContain('item: W-export');
  expect(git('log', '--format=%s', '-n', '1', 'change/orders', '--', 'changes/orders.yaml')).toBe('Add item W-export to change orders');

  // Switch to main and back: the quick-pick names the repo it moves and needs a clean tree.
  await chip.click();
  await expect(page.locator('.askcard')).toContainText(reg);
  await page.locator('.askcard').getByRole('button', { name: /^⎇ main/ }).click();
  await expect(chip).toHaveText('main');
  expect(fs.existsSync(path.join(reg, 'changes/orders.yaml'))).toBe(false);
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(page.locator('#sbBody [data-chg-unit]')).toHaveCount(0);
  await expect(page.locator('#sbBody').getByRole('button', { name: 'Start change' })).toHaveCount(0); // QT-1 is in the open change
  await chip.click();
  await page.locator('.askcard').getByRole('button', { name: /^⎇ change\/orders · 2 units/ }).click();
  await expect(chip).toHaveText('⎇ change/orders · 2 units');
  await expect(page.locator('#sbBody [data-chg-unit]')).toHaveCount(2);
});

// C2: a change with 2 units on the code map: both layers at once, tagged with their unit, the design diff against main, the affected
// boxes; a unit clicked in the sidebar is focused; a node clicked gets a Touches menu that writes the unit's landing.
test('user can see a change with two units on the code map, focus one and add a touch from a node', async () => {
  test.setTimeout(180000);
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  for (const d of ['work', 'landings', 'changes']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  const item = (id, title) => fs.writeFileSync(path.join(reg, `work/${id}.yaml`), `id: ${id}\ntitle: ${title}\nkind: feature\nelements: [Shop.Api]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n`);
  item('W-a', 'Accept the discount code'); item('W-b', 'Keep the code');
  const landing = (id, node) => fs.writeFileSync(path.join(reg, `landings/${id}.yaml`), `item: ${id}\nauthor: human\nstatus: proposed\nentry: null\npath: []\nchanges:\n  - node: ${node}\n    what: edit here\n`);
  landing('W-a', 'Shop.Api'); landing('W-b', 'Snowflake');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - item: W-a\n  - item: W-b\nstatus: open\n');
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.risk" "low" }\n      }\n      ui', '"d.risk" "medium" }\n      }\n      ui'));
  git('add', '-A'); git('commit', '-q', '-m', 'the change');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map', exact: true }).click();
  await page.locator('[data-a="extract"]').first().click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const shape = id => page.locator(`#cmcanvas .node[data-cm="${id}"] rect, #cmcanvas .node[data-cm="${id}"] path`).first();
  // Clicking a unit opens the code map with both units drawn, each box tagged with its unit.
  await page.locator('#sbBody [data-chg-unit="item:W-a"]').click();
  await expect(page.locator('[data-rl-count]')).toHaveText(/^change\/orders: 2 touches · \d+ affected · 1 design changes$/);
  await expect(shape('e_shopapi')).toHaveAttribute('stroke', 'var(--chg)');
  await expect(shape('e_snowflake')).toHaveAttribute('stroke', 'var(--chg)');
  await expect(page.locator('[data-ly-note="e_shopapi"]')).toHaveAttribute('data-chg-tag', 'item:W-a');
  await expect(page.locator('[data-ly-note="e_snowflake"]')).toHaveAttribute('data-chg-tag', 'item:W-b');
  // W-a is focused: its box is loud, the other unit's is dimmed.
  await expect(page.locator('[data-chg-focus]')).toHaveText('W-a');
  await expect(shape('e_shopapi')).toHaveAttribute('stroke-width', '3.2'); // loud, and selected
  await expect(shape('e_snowflake')).toHaveAttribute('stroke-width', '1.2');
  await page.locator('#sbBody [data-chg-unit="item:W-b"]').click();
  await expect(page.locator('[data-chg-focus]')).toHaveText('W-b');
  await expect(shape('e_snowflake')).toHaveAttribute('stroke-width', '3.2');
  await expect(shape('e_shopapi')).toHaveAttribute('stroke-width', '1.2');
  await page.locator('[data-chg="unfocus"]').click();
  await expect(page.locator('[data-chg-focus]')).toHaveCount(0);

  // A node gets a Touches menu: W-b now also touches the UI, written to landings/W-b.yaml by the landing writer.
  await page.locator('#cmcanvas .node[data-cm="e_ui"]').click();
  await expect(page.locator('[data-chg-menu]')).toContainText('ui');
  await page.locator('[data-chg-pick]').selectOption('item:W-b');
  await page.locator('[data-chg-what]').fill('show the code');
  await page.locator('[data-chg="touch"]').click();
  await expect(page.locator('[data-chg-card]')).toContainText('landings/W-b.yaml');
  await expect(page.locator('[data-chg-card]')).toContainText('show the code');
  await expect(page.locator('[data-rl-count]')).toHaveText(/^change\/orders: 3 touches · /);
  await expect(page.locator('[data-ly-note="e_ui"]')).toHaveAttribute('data-chg-tag', 'item:W-b');
  expect(fs.readFileSync(path.join(reg, 'landings/W-b.yaml'), 'utf8')).toMatch(/node: ui\n\s+what: show the code/);
  expect(fs.readFileSync(path.join(reg, 'landings/W-a.yaml'), 'utf8')).not.toContain('show the code');
});

// C4: the pre-merge section of a change. Send off is blocked, each reason is listed; each one is fixed from the section (Rebase, Approve,
// Diverges by) or by committing the design, and the blockers clear. Send off itself is C5: the button stays disabled.
test('user sees what blocks a change before it merges (design checks only), fixes each reason and the blockers clear', async () => {
  test.setTimeout(180000);
  const { execFileSync } = require('child_process');
  const { reg, dir } = copyRegistry('fixtures/parity-registry');
  fs.mkdirSync(path.join(reg, 'changes'), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\n  - item: W-parity\nstatus: open\n');
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');
  git('checkout', '-q', 'main'); fs.writeFileSync(path.join(reg, 'NOTES.md'), 'main moved\n'); git('add', '-A'); git('commit', '-q', '-m', 'main moves');
  git('checkout', '-q', 'change/orders');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  const blockers = () => pm.locator('[data-pm-blockers] li').evaluateAll(l => l.map(x => x.dataset.blocker));
  await expect(pm).toBeVisible();
  // Blocked, with each reason named. Send off is there, and disabled. Parity and "unit has work" are code facts: listed, never blocking.
  await expect(pm.getByRole('button', { name: 'Send off' })).toBeDisabled();
  await expect.poll(async () => (await blockers()).filter(k => k !== 'gate')).toEqual(['review', 'rebase']); // (the gate: the fixture's own findings)
  await expect(pm.locator('[data-pm-checked]')).toContainText('every gap this change creates owned');
  await expect(pm.locator('[data-pm-after]')).toContainText('Code is not checked here; it blocks Built on the work items');
  await expect(page.locator('#sbBody [data-pm-head]')).toHaveText('Send off');
  await expect(pm.locator('[data-chg="sendoff"]')).toHaveText('Send off');
  await expect(pm.locator('[data-blocker="rebase"]')).toHaveText('main moved: rebase this change onto it.');
  await expect(pm.locator('[data-pm-parity="tags-list"]')).toContainText('fail');
  await expect(pm.locator('[data-blocker^="parity:"], [data-blocker^="unit:"]')).toHaveCount(0);

  // Rebase from the button: the branch goes on top of main.
  await pm.getByRole('button', { name: 'Rebase onto main' }).click();
  await expect(pm.locator('[data-pm="rebase"]')).toContainText('up to date');
  await expect(pm.locator('[data-blocker="rebase"]')).toHaveCount(0);
  await expect.poll(() => git('rev-parse', 'change/orders~1')).toBe(git('rev-parse', 'main'));

  // Each unit gets a design change on its element, committed on the branch.
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.risk" "low"', '"d.risk" "medium"'));
  git('add', '-A'); git('commit', '-q', '-m', 'the design change');
  await page.evaluate(async () => { await onFolder(A.root); await gitRefresh(); });
  await page.getByRole('button', { name: 'Design', exact: true }).click();

  // The review lists what the model asks about; Approve records change_reviewed at this commit.
  await expect(pm.locator('[data-pm-findings]')).toBeVisible();
  await expect(pm.locator('[data-blocker="review"]')).toContainText('No review approval at or after the last commit');
  await pm.getByRole('button', { name: 'Approve the design' }).click();
  await expect(pm.locator('[data-pm="review"]')).toContainText('approved');
  const reviews = () => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'change_reviewed');
  await expect.poll(() => reviews().map(e => [e.change, e.commit])).toEqual([['orders', git('log', '-1', '--format=%H', '--', 'model/workspace.dsl')]]); // the commit that was reviewed, not the ledger line after it
  expect(Array.isArray(reviews()[0].findings)).toBe(true);
  await expect.poll(() => git('status', '--porcelain')).toBe(''); // the ledger line is committed on the branch

  // The failing parity scenario: Diverges by QT-1 with a reason; it is an intended difference and no longer blocks.
  await pm.getByRole('button', { name: 'Diverges by QT-1' }).click();
  await page.locator('.askcard input').fill('the new tags page shows dates as dd.mm.yyyy');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(pm.locator('[data-pm-parity="tags-list"]')).toContainText('intended difference');
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'parity_divergence').map(e => [e.scenario, e.requirement, e.reason])).toEqual([['tags-list', 'QT-1', 'the new tags page shows dates as dd.mm.yyyy']]);

  // Only the gate may be left (the fixture's own findings, if any). Each thing that was blocking is gone, and the approval survived the ledger commits.
  await expect.poll(async () => (await blockers()).filter(k => k !== 'gate')).toEqual([]);
  await expect(pm.locator('[data-pm="review"]')).toContainText('approved');
  await expect(pm.getByRole('button', { name: 'Send off' })).toBeDisabled(); // the fixture's own gate findings remain
  // A commit after the approval makes it stale again.
  fs.writeFileSync(path.join(reg, 'NOTES.md'), 'more\n'); git('add', '-A'); git('commit', '-q', '-m', 'one more');
  await page.evaluate(async () => { await onFolder(A.root); await gitRefresh(); });
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(pm.locator('[data-blocker="review"]')).toContainText('1 changed file since the approval (NOTES.md)');
});

// C4: a rebase that conflicts stops, lists the files and resolves nothing; the section stays and Abort puts the branch back.
test('a rebase conflict lists the conflicted files with Open and Abort rebase', async () => {
  test.setTimeout(120000);
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'changes'), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  fs.writeFileSync(path.join(reg, 'NOTES.md'), 'one\n'); git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\nstatus: open\n');
  fs.writeFileSync(path.join(reg, 'NOTES.md'), 'branch\n'); git('add', '-A'); git('commit', '-q', '-m', 'the change');
  const tip = git('rev-parse', 'HEAD');
  git('checkout', '-q', 'main'); fs.writeFileSync(path.join(reg, 'NOTES.md'), 'main\n'); git('commit', '-qam', 'main moves');
  git('checkout', '-q', 'change/orders');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  await pm.getByRole('button', { name: 'Rebase onto main' }).click();
  await expect(pm.locator('[data-pm="rebase"]')).toContainText('conflict');
  await expect(pm.locator('[data-pm-conflicts] li')).toHaveText([/^NOTES\.md/]);
  await expect(pm.locator('[data-pm-agent]')).toContainText('skipped');
  await expect(pm.locator('[data-blocker="rebase"]')).toContainText('stopped on a conflict');
  expect(fs.readFileSync(path.join(reg, 'NOTES.md'), 'utf8')).toContain('<<<<<<<');
  await pm.getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('#tabs, .tabs').first()).toContainText('NOTES.md');
  await pm.getByRole('button', { name: 'Abort rebase' }).click();
  await expect(pm.locator('[data-pm="rebase"]')).toContainText('main moved');
  expect(git('rev-parse', 'HEAD')).toBe(tip);
  expect(git('rev-parse', '--abbrev-ref', 'HEAD')).toBe('change/orders');
});

// C3: the merged map. The Canvas view opens the code map with the design on it; a box added on it is written to the DSL
// (the change branch's, here) and shows yellow as a design change, dashed as planned.
test('user adds a box on the merged map and sees it planned and yellow, and in the DSL', async () => {
  test.setTimeout(180000);
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  for (const d of ['work', 'landings', 'changes']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-a.yaml'), 'id: W-a\ntitle: Add billing\nkind: feature\nelements: [Shop.Api]\nwrites: ["src/**"]\ndone_when:\n  - gate: "true"\n');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - item: W-a\nstatus: open\n');
  git('add', '-A'); git('commit', '-q', '-m', 'the change');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map', exact: true }).click();
  await page.locator('[data-a="extract"]').first().click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  await page.getByRole('button', { name: 'Canvas', exact: true }).click();   // the alias: the merged map, not the classic canvas
  await expect(page.locator('[data-mm-legend]')).toBeVisible({ timeout: 15000 });
  await page.locator('[data-mm="add"]').click();
  await page.locator('.askcard input').fill('Billing');
  await page.locator('.askcard button.primary').click();
  const billing = page.locator('#cmcanvas .node', { hasText: 'Billing' });
  await expect(billing).toHaveCount(1, { timeout: 15000 });
  await expect(billing.locator('rect, path').first()).toHaveAttribute('stroke-dasharray', '6 3');
  await expect(billing.locator('rect, path').first()).toHaveAttribute('stroke', 'var(--chg)');
  await expect(page.locator('[data-mm-counts]')).toContainText('1 planned');
  await expect.poll(() => page.evaluate(() => A.modelText), { timeout: 15000 }).toMatch(/container "Billing"/);   // the model buffer, as the canvas writes it
  await page.getByRole('button', { name: 'DSL', exact: true }).click();
  await expect(page.locator('#tabs .tab.active')).toContainText('workspace.dsl');
  await expect.poll(() => page.evaluate(() => editor.getValue())).toMatch(/container "Billing"/);
});

// C6: a screen is touched in a change; the journey through it becomes a gate in the pre-merge section, blocks it, and clears when the
// Factory records a passing feature_result. Invented fixtures only.
test('user touches a screen in a change, sees its journey gate the pre-merge, and the gate clears once the journey passes', async () => {
  test.setTimeout(180000);
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('fixtures/ui-registry', { codebase: 'fixtures/ui-app', siblings: ['fixtures/ui-legacy'] });
  for (const d of ['work', 'landings', 'changes', 'features', 'ledger']) fs.mkdirSync(path.join(reg, d), { recursive: true });
  fs.writeFileSync(path.join(reg, 'work/W-a.yaml'), 'id: W-a\ntitle: Search tags\nkind: feature\nelements: [Tags Web]\ndone_when:\n  - gate: "true"\n');
  fs.writeFileSync(path.join(reg, 'features/tags-search.yaml'),
    'id: tags-search\ntitle: Search tags\nintent: A user searches the tags list.\nscreens: [tags]\nentry_points:\n  - id: deep-link\n    via: { goto: { path: /tags } }\n' +
    'journeys:\n  - id: find\n    from: tags:ready\n    steps:\n      - entry\n    proves:\n      ui: { state: ready }\n');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('checkout', '-q', '-b', 'change/tags');
  fs.writeFileSync(path.join(reg, 'changes/tags.yaml'), 'id: tags\nbase: main\nunits:\n  - item: W-a\nstatus: open\n');
  git('add', '-A'); git('commit', '-q', '-m', 'the change');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map', exact: true }).click();
  await page.locator('[data-a="extract"]').first().click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  // Nothing touched yet: no journey is listed.
  await expect(pm).toBeVisible();
  await expect(pm.locator('[data-pm-journey]')).toHaveCount(0);

  // The ui level lists the screen as a node; "Touches" writes the unit's landing.
  await page.locator('[data-level="ui"]').click();
  await expect(page.locator('[data-chg-screen="tags"]')).toHaveAttribute('data-chg-state', 'plain');
  await page.locator('[data-chg-what]').fill('search by name');
  await page.locator('[data-chg="touch"]').click();
  await expect(page.locator('[data-chg-card]')).toContainText('landings/W-a.yaml');
  await expect(page.locator('[data-chg-screen="tags"]')).toHaveAttribute('data-chg-state', 'touched');
  expect(fs.readFileSync(path.join(reg, 'landings/W-a.yaml'), 'utf8')).toMatch(/node: ui:tags\n\s+what: search by name/);
  await expect(page.locator('[data-chg-journey="tags-search/find"]')).toHaveAttribute('data-mode', 'gate');

  // The journey gates the item's Done, not the design merge: pre-merge lists it and does not block on it.
  await expect(pm.locator('[data-pm-journey="tags-search/find"]')).toHaveAttribute('data-mode', 'gate');
  await expect(pm.locator('[data-blocker^="journey:"]')).toHaveCount(0);

  // The Factory runs it and records the result: the row shows it passing.
  fs.appendFileSync(path.join(reg, 'ledger/pipeline.jsonl'), JSON.stringify({ schema_version: 1, event_id: 'fr1', ts: 5, kind: 'feature_result', by: 'factory',
    feature: 'tags-search', commit: 'a'.repeat(40), outcome: 'pass', journeys: [{ journey: 'find', entry: null, outcome: 'pass' }] }) + '\n');
  await page.evaluate(async () => { await onFolder(A.root); await gitRefresh(); });
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  await expect(pm.locator('[data-pm-journey="tags-search/find"]')).toContainText('pass through tags');
});
