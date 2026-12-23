// landing: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { wizardAt, typedMode, fareItem } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

// S2 (D2): a work item's change layer, drawn by hand on the code map inside the wizard with real clicks, saved to landings/, drawn again after a reload.
test('user can draw a work item change layer in the wizard and keep it', async () => {
  test.setTimeout(150000);
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/FARE-1.yaml'), 'id: FARE-1\ntitle: Filter fares by discount code\nversion: 1\n');
  fareItem(reg);
  session = await launch(reg);
  let { page } = session;
  await wizardAt(page, 'W-fare', 'Where it lands');
  await page.getByRole('button', { name: 'Extract the code map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  await expect(page.locator('[data-wizard="W-fare"]')).toHaveAttribute('data-wizard-step', 'lands');
  const facts = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts.json'), 'utf8'));
  expect(facts.endpoints.length).toBeGreaterThan(0);
  const ep = facts.endpoints.find(e => e.container === 'Shop.Api');
  expect(ep).toBeTruthy();
  const box = id => page.locator(`#cmcanvas .node[data-cm="${id}"]`);
  const panel = page.locator('[data-ly-panel]');
  // The wizard opens the item's layer by itself: no Layer select, the banner says nothing is placed yet.
  await expect(page.getByLabel('Layer', { exact: true })).toHaveCount(0);
  await expect(panel).toContainText('Layer W-fare');
  await typedMode(panel);
  await expect(page.locator('.wz-banner[data-wz-banner]')).toHaveText('W-fare · FARE-1 has no change yet');
  // Four steps: ui, the API container's endpoint row, its handler row, the store. The first step is also the entry.
  await box('e_ui').click();
  await panel.getByRole('button', { name: 'Add to path' }).click();
  await box('e_shopapi').click();
  await panel.getByRole('button', { name: `${ep.method} ${ep.route}` }).click();
  await panel.getByRole('button', { name: 'Add to path' }).click();
  await panel.getByRole('button', { name: '↳ handler', exact: true }).click();
  await panel.getByRole('button', { name: 'Add to path' }).click();
  await box('e_snowflake').click();
  await panel.getByRole('button', { name: 'Add to path' }).click();
  await expect(panel.locator('[data-ly-line="path"]')).toHaveCount(4);
  await expect(panel.locator('[data-ly-line="entry"]')).toContainText('ui');
  // A change on the endpoint, and a node that is not on the map, typed.
  await box('e_shopapi').click();
  await panel.getByRole('button', { name: `${ep.method} ${ep.route}` }).click();
  await panel.getByLabel('What changes here').fill('accept the discount code filter');
  await panel.getByRole('button', { name: 'Change here' }).click();
  await expect(page.locator('.wz-banner[data-wz-banner]')).toHaveText('W-fare · FARE-1 placed');
  await expect(panel.getByLabel(/^For requirement|^for$/i)).toHaveCount(0); // no "for" picker: the wizard fixes it
  await panel.getByLabel('Node', { exact: true }).fill('Shop.Api/DiscountFilter');
  await expect(panel.locator('[data-ly-target]')).toContainText('not on the map');
  // The typed node is not sticky: selecting a box drops it and the target is that box.
  await box('e_ui').click();
  await expect(panel.getByLabel('Node', { exact: true })).toHaveValue('');
  await expect(panel.locator('[data-ly-target]')).toContainText('ui');
  await panel.getByLabel('Node', { exact: true }).fill('Shop.Api/DiscountFilter');
  await expect(panel.locator('[data-ly-target]')).toContainText('not on the map');
  await panel.getByLabel('What changes here').fill('new filter');
  await panel.getByRole('button', { name: 'Change here' }).click();
  await expect(panel.locator('[data-ly-unsaved]').first()).toBeVisible();
  await expect(page.locator('#cmcanvas [data-ly-edge]')).toHaveCount(2);
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved landings/W-fare.yaml.')).toBeVisible();
  const text = fs.readFileSync(path.join(reg, 'landings/W-fare.yaml'), 'utf8');
  expect(text).toMatch(/^item: W-fare/m);
  expect(text.match(/requirement: FARE-1/g).length).toBe(2); // each change names the requirement it is for
  expect(text).toMatch(/author: human/);
  expect(text).toMatch(/status: proposed/);
  expect(text).toMatch(/accept the discount code filter/);
  expect(text).toMatch(/Shop\.Api\/DiscountFilter/);
  expect(text.match(/stage: /g).length).toBe(4);
  // Reload the app: the layer comes back from the file, drawn with its own dashed box for the new node.
  await session.app.close(); session = null;
  session = await launch(reg);
  page = session.page;
  await wizardAt(page, 'W-fare', 'Where it lands');
  await expect(page.locator('[data-ly-panel] [data-ly-status]')).toContainText('human, proposed');
  await expect(page.locator('#cmcanvas [data-ly-edge]')).toHaveCount(2);
  await page.locator('.cm-seg button[data-level="component"]').click();
  await expect(page.locator('#cmcanvas')).toContainText(/not on the map/i);
  await expect(page.locator('#cmcanvas [data-ly-edge]')).toHaveCount(3);
  // Readable: at four steps and two changes no note, number or box overlaps another, and the panel does not scroll sideways.
  const geo = await page.evaluate(() => {
    const R = e => e.getBoundingClientRect(), hit = (a, b) => a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;
    const marks = [...document.querySelectorAll('#cmcanvas [data-ly-note], #cmcanvas [data-ly-edge] circle')].map(e => ({ what: e.getAttribute('data-ly-note') || 'edge number', r: R(e) }));
    const problems = [];
    for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++) if (hit(marks[i].r, marks[j].r)) problems.push(`${marks[i].what} overlaps ${marks[j].what}`);
    const boxes = [...document.querySelectorAll('#cmcanvas g.node')].map(g => ({ id: g.getAttribute('data-cm'), r: R(g.querySelector('rect, path')) }));
    for (const c of document.querySelectorAll('#cmcanvas [data-ly-edge] circle')) for (const b of boxes) if (hit(R(c), b.r)) problems.push(`an edge number sits on ${b.id}`);
    for (const n of document.querySelectorAll('#cmcanvas g.node [data-ly-note]')) { const b = boxes.find(x => x.id === n.closest('g.node').getAttribute('data-cm')), r = R(n); if (r.left < b.r.left - 1 || r.right > b.r.right + 1) problems.push(`a note spills out of ${b.id}`); }
    const side = document.querySelector('#cmside');
    return { problems, notes: marks.length, sideways: side.scrollWidth - side.clientWidth };
  });
  expect(geo.notes).toBeGreaterThan(5);
  expect(geo.problems).toEqual([]);
  expect(geo.sideways).toBeLessThanOrEqual(0);
});

// The guided card: the person draws a landing by pressing suggestion chips only (no node string is typed; the one thing typed is the sentence of
// what changes), sees it said back in plain words, and saves the same record format the typed editor writes.
test('user can draw a landing with the guided card, pressing chips only, and keep it', async () => {
  test.setTimeout(150000);
  const yaml = require('js-yaml');
  const Landing = require('../renderer/landing.js');
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/FARE-1.yaml'), 'id: FARE-1\ntitle: Filter fares by discount code\nversion: 1\n');
  fareItem(reg);
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-fare', 'Where it lands');
  await page.getByRole('button', { name: 'Extract the code map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const facts = JSON.parse(fs.readFileSync(path.join(reg, 'asbuilt/facts.json'), 'utf8'));
  const ep = facts.endpoints.find(e => e.container === 'Shop.Api' && e.method === 'POST' && e.handler && e.handler.kind === 'inline');
  const epName = `${ep.method} ${ep.route}`;
  const panel = page.locator('[data-ly-panel]');
  const step = n => panel.locator(`[data-ly-step="${n}"]`);
  // Step 1 is open, in plain words, with suggested starts; nothing is drawn for the person.
  await expect(step(1)).toHaveAttribute('data-open', 'true');
  await expect(step(1)).toContainText('Where does it start?');
  await expect(step(1)).toContainText('The screen the user is on, or the endpoint a caller hits');
  await expect(panel.locator('[data-ly-preview]')).toContainText('No start yet.');
  await step(1).locator('[data-ly-chips="start"]').getByRole('button', { name: epName }).click();
  await expect(step(1).locator('[data-ly-g-sum]')).toContainText(`Starts at ${epName}`);
  await step(1).getByRole('button', { name: /^1\./ }).click(); // reopen it: the kind was inferred, and is not asked
  await expect(panel.locator('[data-ly-g-entry]')).toContainText('endpoint');
  await expect(panel.locator('[data-ly-g-kindask]')).toHaveCount(0);
  await step(1).getByRole('button', { name: /^Next: / }).click();
  // The next hop is suggested from the endpoint, then from the handler.
  await expect(step(2)).toHaveAttribute('data-open', 'true');
  await step(2).locator('[data-ly-chips="next"]').getByRole('button', { name: 'handler of' }).click();
  await expect(panel.locator('[data-ly-g-path]')).toHaveCount(1);
  await step(2).locator('[data-ly-chips="next"] button', { hasText: 'store' }).first().click();
  await expect(panel.locator('[data-ly-g-path]')).toHaveCount(2);
  // Reorder and put it back; remove and re-add is the same thing by chips.
  await panel.locator('[data-ly-g-path="0"] [aria-label="Move down"]').click();
  await expect(panel.locator('[data-ly-g-path]').first()).toContainText('store');
  await panel.locator('[data-ly-g-path="1"] [aria-label="Move up"]').click();
  await expect(panel.locator('[data-ly-g-path]').first()).toContainText('handler of');
  // Step 3: every entry and path node is a row to tick.
  await step(2).getByRole('button', { name: /^Next: / }).click();
  await expect(step(3)).toHaveAttribute('data-open', 'true');
  await expect(panel.locator('[data-ly-g-row]')).toHaveCount(3);
  await panel.getByLabel(`I change this: handler of ${epName}`).check();
  await panel.getByLabel(new RegExp(`^what changes in handler of`)).fill('accept the discount code');
  await expect(panel.locator('[data-ly-unsaved]').first()).toBeVisible();
  // The plain sentences, and hovering one lights its box on the code map.
  const sent = panel.locator('[data-ly-sent="changes"]');
  await expect(panel.locator('[data-ly-sent="entry"]')).toContainText(`Starts at ${epName}.`);
  await expect(panel.locator('[data-ly-sent="path"]')).toContainText('Goes through handler of');
  await expect(sent).toContainText('Changes: handler of');
  await expect(sent).toContainText('accept the discount code');
  await sent.hover();
  await expect(page.locator('#cmcanvas.hl .node.hot')).not.toHaveCount(0);
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved landings/W-fare.yaml.')).toBeVisible();
  const rec = yaml.load(fs.readFileSync(path.join(reg, 'landings/W-fare.yaml'), 'utf8'));
  expect(Landing.validate(rec, { file: 'landings/W-fare.yaml' })).toEqual([]);
  expect(rec.item).toBe('W-fare');
  expect(rec.author).toBe('human');
  expect(rec.entry.kind).toBe('endpoint');
  expect(rec.path.map(x => x.stage)).toEqual(['handler', 'store']);
  expect(rec.changes).toHaveLength(1);
  expect(rec.changes[0]).toMatchObject({ what: 'accept the discount code', requirement: 'FARE-1' });
  // The typed editor is still there as the advanced option, and shows the same lines.
  await typedMode(panel);
  await expect(panel.locator('[data-ly-line="path"]')).toHaveCount(2);
});

// S4: an agent proposes where a requirement lands, a person corrects it and approves it. The agent is scripted: its tool calls go through
// runTool exactly as a real agent's do (card, Approve), but no model runs. A high-risk area is refused before any card.
test('user can approve an agent landing proposal after correcting it', async () => {
  const { reg } = copyRegistry('fixtures/split-registry', { siblings: ['fixtures/fullstack/api', 'fixtures/fullstack/ui'] });
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.code" "src/**" "d.risk" "low"', '"d.code" "src/**" "d.risk" "high"'));
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/FARE-1.yaml'), 'id: FARE-1\ntitle: Filter fares by discount code\nversion: 1\nelements: ["Shop.Api"]\n');
  fs.writeFileSync(path.join(reg, 'requirements/FARE-2.yaml'), 'id: FARE-2\ntitle: Show the discount in the page\nversion: 1\nelements: ["ui"]\n');
  fareItem(reg);
  session = await launch(reg);
  const { page } = session;
  await wizardAt(page, 'W-fare', 'Where it lands');
  await page.getByRole('button', { name: 'Extract the code map' }).click();
  await expect(page.getByText(/^Mapped \d+ deployables?/)).toBeVisible();
  const ask = (name, args) => page.evaluate(([n, a]) => { toggleAgent(true); runTool(agentScope(), n, a, chat()); }, [name, args]);
  const card = page.locator('#agent .agcard');
  // A high-risk area is refused with no card and no file.
  await ask('propose_landing', { requirement: 'FARE-2', entry: { kind: 'action', node: 'ui' }, path: [{ stage: 'ui', node: 'ui' }], changes: [{ node: 'ui', what: 'show it' }] });
  await expect(page.locator('#agent')).toContainText('ui is high-risk: draw this one yourself');
  expect(fs.existsSync(path.join(reg, 'landings/FARE-2.yaml'))).toBe(false);
  // The proposal on a low-risk area comes as a card; Approve writes an agent note, proposed.
  await ask('propose_landing', { item: 'W-fare', entry: { kind: 'action', node: 'Shop.Api' }, path: [{ stage: 'api', node: 'Shop.Api' }], changes: [{ node: 'Shop.Api', what: 'accept the discount code', requirement: 'FARE-1' }] });
  await card.getByRole('button', { name: 'Approve' }).click();
  const file = path.join(reg, 'landings/W-fare.yaml');
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toMatch(/author: agent/);
  expect(fs.readFileSync(file, 'utf8')).toMatch(/status: proposed/);
  const panel = page.locator('[data-ly-panel]');
  await expect(panel.locator('[data-ly-status]')).toContainText('agent, proposed');
  await expect(panel.locator('[data-ly-effects]')).toContainText(/\d+ callers/);
  // Correct: an editable human copy. Changing a line makes it corrected; Approve stays off until there is a correction.
  await panel.getByRole('button', { name: 'Correct', exact: true }).click();
  await typedMode(panel);
  await panel.locator('[data-ly-line="change"] button', { hasText: 'Remove' }).click();
  await panel.getByLabel('Node', { exact: true }).fill('Shop.Api');
  await panel.getByLabel('What changes here').fill('accept the discount code and reject a stale one');
  await panel.getByRole('button', { name: 'Change here' }).click();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByText('Saved landings/W-fare.yaml.')).toBeVisible();
  await expect(panel.locator('[data-ly-correction]')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Approve', exact: true })).toBeDisabled();
  // Draft rule proposal writes proposals/<id>.yaml (lint rule) and records it as the correction.
  await panel.getByRole('button', { name: 'Draft rule proposal' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'proposals')) && fs.readdirSync(path.join(reg, 'proposals')).length).toBe(1);
  const prop = fs.readFileSync(path.join(reg, 'proposals', fs.readdirSync(path.join(reg, 'proposals'))[0]), 'utf8');
  expect(prop).toMatch(/kind: "lint rule"/);
  await expect(panel.getByRole('button', { name: 'Approve', exact: true })).toBeEnabled();
  // Approve: the file says approved with a hash, and the ledger has the row.
  await panel.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(panel.locator('[data-ly-status]')).toContainText('human, approved');
  const rows = () => fs.readdirSync(path.join(reg, 'ledger')).flatMap(f => fs.readFileSync(path.join(reg, 'ledger', f), 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l))).filter(r => r.kind === 'landing_approved');
  expect(rows().length).toBe(1);
  expect(rows()[0]).toMatchObject({ item: 'W-fare', author: 'human', corrected: true });
  expect(fs.readFileSync(file, 'utf8')).toMatch(/status: approved/);
  // Edit: the approval is undone.
  await panel.getByLabel('Node', { exact: true }).fill('Shop.Api');
  await panel.getByLabel('What changes here').fill('one more change');
  await panel.getByRole('button', { name: 'Change here' }).click();
  await panel.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(panel.locator('[data-ly-status]')).toContainText('human, proposed');
  expect(fs.readFileSync(file, 'utf8')).toMatch(/status: proposed/);
});

// S5: an approved landing travels in the item's handover (landing.json, "Where it lands") and answers `review: landing` at Done, with no second tick.
// The note is approved with Landing.prepareApprove and the ledger row is written by the app's own recordEvent, the two things the panel's Approve does
// (S4's journey drives the panel itself); nothing runs a model.
test('an approved landing goes into the item handover and counts as its landing review', async () => {
  const { execFileSync } = require('child_process');
  const yaml = require('js-yaml');
  const Landing = require('../renderer/landing.js');
  const { reg, dir } = copyRegistry('e2e/fixtures/ready-registry');
  const repo = path.join(dir, 'repo');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); git('add', '-A'); git('commit', '-q', '-m', 'the work');
  const commit = git('rev-parse', 'HEAD');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-land.yaml'), ['id: W-land', 'title: Booking endpoint', 'requirement: QT-1', 'elements: [Bookings API]', 'repo: ../repo', 'writes: ["src/**"]', 'done_when:', '  - gate: "true"', '  - review: landing', ''].join('\n'));
  const rec = { requirement: 'QT-1', author: 'human', status: 'proposed', entry: { kind: 'action', node: 'Bookings API' }, path: [{ stage: 'api', node: 'Bookings API' }], changes: [{ node: 'Bookings API', what: 'accept the booking request' }], principle: { none: 'plumbing' }, proposed: {}, correction: {}, approved: {} };
  const text = yaml.dump(rec, { lineWidth: -1, noRefs: true });
  const ap = Landing.prepareApprove({ rec, loadedText: text, currentText: text, yaml, file: 'landings/QT-1.yaml', by: 'e2e', at: '2026-11-23T10:00:00Z', effects: { callers: [], readers: [], consumers: [], unknown: [] } });
  expect(ap.ok).toBe(true);
  fs.mkdirSync(path.join(reg, 'landings'));
  fs.writeFileSync(path.join(reg, 'landings/QT-1.yaml'), ap.text);

  session = await launch(reg);
  const { page } = session;
  const asked = [];
  page.on('dialog', d => asked.push(d.message()));
  await page.evaluate(row => recordEvent('landing_approved', row), ap.ledgerRow);
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'landing_approved').length).toBe(1);
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-land"]');
  await item.getByRole('button', { name: 'Freeze item' }).click();
  await expect(item.getByText('Design unchanged for this item since it was frozen.')).toBeVisible();
  const id = fs.readdirSync(path.join(reg, 'handovers'))[0];
  const landing = JSON.parse(fs.readFileSync(path.join(reg, 'handovers', id, 'landing.json'), 'utf8'));
  expect(landing.landings.map(l => [l.requirement, l.hash])).toEqual([['QT-1', ap.ledgerRow.hash]]);
  expect(fs.readFileSync(path.join(reg, 'handovers', id, 'BUILD.md'), 'utf8')).toContain('## Where it lands');
  expect(fs.readFileSync(path.join(reg, 'handovers', id, 'handover.yaml'), 'utf8')).toMatch(/^landing: "landing.json"$/m);

  await item.getByRole('button', { name: 'Start' }).click();
  await item.getByRole('button', { name: 'Run gates' }).click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.kind === 'item_gate').map(e => e.outcome)).toEqual(['pass']);
  await item.getByRole('button', { name: 'Mark built', exact: true }).click();
  await page.locator('.askcard input').fill(commit);
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_done').map(e => [e.item, e.evidence])).toEqual([['W-land', [`gate:true@${commit.slice(0, 7)}`, `landing:QT-1@${ap.ledgerRow.hash.slice(0, 12)}`]]]);
  expect(asked.filter(m => /reviewed this/.test(m))).toEqual([]);
});

test('a work item carries one change layer for its requirements, each change naming its own; it travels as landing.json /2 and answers its landing review', async () => {
  const { execFileSync } = require('child_process');
  const yaml = require('js-yaml');
  const Landing = require('../renderer/landing.js');
  const { reg, dir } = copyRegistry('e2e/fixtures/ready-registry');
  fs.writeFileSync(path.join(reg, 'requirements/QT-2.yaml'), 'id: QT-2\ntitle: A reseller can cancel a booking\nsource: ""\nversion: 1\nelements: [Bookings API]\n');
  fs.writeFileSync(path.join(reg, 'acceptance/AC-QT-2.yaml'), 'id: AC-QT-2\nrequirement: QT-2\nverified_by: [api]\ncases:\n  - given: a booking\n    then: it can be cancelled\n');
  const repo = path.join(dir, 'repo');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: repo, env, encoding: 'utf8' }).trim();
  fs.mkdirSync(repo);
  git('init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'a\n'); git('add', '-A'); git('commit', '-q', '-m', 'the work');
  const commit = git('rev-parse', 'HEAD');
  fs.mkdirSync(path.join(reg, 'work'));
  fs.writeFileSync(path.join(reg, 'work/W-two.yaml'), ['id: W-two', 'title: Book and cancel', 'requirement: [QT-1, QT-2]', 'elements: [Bookings API]', 'repo: ../repo', 'writes: ["src/**"]', 'done_when:', '  - gate: "true"', '  - review: landing', ''].join('\n'));
  const rec = { ...Landing.newItemRecord('W-two'), entry: { kind: 'action', node: 'Bookings API' }, path: [{ stage: 'api', node: 'Bookings API' }],
    changes: [{ node: 'Bookings API', what: 'accept the booking request', requirement: 'QT-1' }, { node: 'Bookings API', what: 'cancel a booking', requirement: 'QT-2' }], principle: { none: 'plumbing' } };
  const text = yaml.dump(rec, { lineWidth: -1, noRefs: true });
  const ap = Landing.prepareApprove({ rec, loadedText: text, currentText: text, yaml, file: 'landings/W-two.yaml', by: 'e2e', at: '2026-12-01T10:00:00Z', effects: { callers: [], readers: [], consumers: [], unknown: [] } });
  expect(ap.ok).toBe(true);
  expect(ap.ledgerRow.item).toBe('W-two');
  fs.mkdirSync(path.join(reg, 'landings'));
  fs.writeFileSync(path.join(reg, 'landings/W-two.yaml'), ap.text);

  session = await launch(reg);
  const { page } = session;
  const asked = [];
  page.on('dialog', d => asked.push(d.message()));
  await page.evaluate(row => recordEvent('landing_approved', row), ap.ledgerRow);
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'landing_approved').map(e => [e.item, e.requirement])).toEqual([['W-two', undefined]]);
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-two"]');
  await item.getByRole('button', { name: 'Freeze item' }).click();
  await expect(item.getByText('Design unchanged for this item since it was frozen.')).toBeVisible();
  const id = fs.readdirSync(path.join(reg, 'handovers'))[0];
  const landing = JSON.parse(fs.readFileSync(path.join(reg, 'handovers', id, 'landing.json'), 'utf8'));
  expect(landing.schema).toBe('designc.handover.landing/2');
  expect(landing.landings.map(l => [l.item, l.requirement, l.hash])).toEqual([['W-two', null, ap.ledgerRow.hash]]);
  expect(landing.landings[0].changes.map(c => c.requirement)).toEqual(['QT-1', 'QT-2']);
  const brief = fs.readFileSync(path.join(reg, 'handovers', id, 'BUILD.md'), 'utf8');
  expect(brief).toContain('### Work item `W-two`');
  expect(brief).toContain('- Bookings API: cancel a booking (for QT-2)');

  await item.getByRole('button', { name: 'Start' }).click();
  await item.getByRole('button', { name: 'Run gates' }).click();
  await expect.poll(() => readLedger(reg, 'checks.jsonl').filter(e => e.kind === 'item_gate').map(e => e.outcome)).toEqual(['pass']);
  await item.getByRole('button', { name: 'Mark built', exact: true }).click();
  await page.locator('.askcard input').fill(commit);
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => readLedger(reg, 'designc.jsonl').filter(e => e.kind === 'item_done').map(e => [e.item, e.evidence])).toEqual([['W-two', [`gate:true@${commit.slice(0, 7)}`, `landing:W-two@${ap.ledgerRow.hash.slice(0, 12)}`]]]);
  expect(asked.filter(m => /reviewed this/.test(m))).toEqual([]);
});

test('a second item whose change layer changes what an active item changes is warned before Start, naming the node', async () => {
  const yaml = require('js-yaml');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.writeFileSync(path.join(reg, 'requirements/QT-2.yaml'), 'id: QT-2\ntitle: A reseller can cancel a booking\nsource: ""\nversion: 1\nelements: [Bookings API]\n');
  fs.mkdirSync(path.join(reg, 'work'));
  const item = (id, req, writes) => fs.writeFileSync(path.join(reg, `work/${id}.yaml`), [`id: ${id}`, `title: ${id}`, `requirement: ${req}`, 'elements: [Bookings API]', 'repo: ../repo', `writes: ["${writes}"]`, 'done_when:', '  - gate: "true"', ''].join('\n'));
  item('W-a', 'QT-1', 'src/Book/**'); item('W-b', 'QT-2', 'src/Cancel/**');
  fs.mkdirSync(path.join(reg, 'landings'));
  const layer = (id, req, node) => fs.writeFileSync(path.join(reg, `landings/${id}.yaml`), yaml.dump({ item: id, author: 'human', status: 'proposed', entry: null, path: [], changes: [{ node, what: 'x', requirement: req }], principle: null, proposed: {}, correction: {}, approved: {} }));
  layer('W-a', 'QT-1', 'Bookings API/BookingsController'); layer('W-b', 'QT-2', 'Bookings API/BookingsController');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  await page.locator('[data-workitem="W-a"]').getByRole('button', { name: 'Start' }).click();
  await expect(page.locator('[data-workitem="W-b"]')).toContainText('Conflicts with W-a: both change layers change Bookings API/BookingsController');
});

test('a failing parity step becomes a repo item that names it as evidence', async () => {
  const { reg } = copyRegistry('fixtures/parity-registry');
  fs.writeFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'id: QT-1\ntitle: A reseller can request a booking\nsource: ""\nversion: 1\nelements: [Bookings API, Bookings DB]\n');
  fs.writeFileSync(path.join(reg, 'parity/scenarios/tags-list.yaml'), 'id: tags-list\ntitle: The tags list, sorted by inception\nscreen: tags\ntest_scenarios: [QT-1-ts-01]\nsteps:\n  - goto: { path: /tags }\n    state: list\n  - goto: { path: /tags }\n    state: list\n    expect: { sorted: Inception }\n');
  const rp = path.join(reg, 'parity/reports/tags-list.json');
  const rep = JSON.parse(fs.readFileSync(rp, 'utf8'));
  const f = rep.result.steps[0].findings;
  rep.result.steps = [{ ...rep.result.steps[0], n: 1, findings: [] }, { ...rep.result.steps[0], n: 2, findings: f }];
  fs.writeFileSync(rp, JSON.stringify(rep));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const special = page.locator('#special');
  await special.getByRole('button', { name: 'Show parity' }).first().click();
  await page.locator('#sbBody').getByText('tags-list', { exact: true }).click();
  await expect(special.getByRole('heading', { name: /^tags-list/ })).toBeVisible();
  // Only the failing step offers it.
  await expect(special.getByRole('button', { name: 'New item from this' })).toHaveCount(1);
  await expect(special.locator('.runhead', { hasText: 'Step 1' }).getByRole('button', { name: 'New item from this' })).toHaveCount(0);
  await special.locator('.runhead', { hasText: 'Step 2' }).getByRole('button', { name: 'New item from this' }).click();
  await page.locator('.askcard').getByRole('button', { name: 'All 2 elements' }).click();
  await expect(page.locator('.askcard input')).toHaveValue('Fix parity tags-list step 2');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  const made = () => fs.readdirSync(path.join(reg, 'work')).filter(x => x.endsWith('.yaml') && x !== 'W-parity.yaml');
  await expect.poll(() => made().length).toBe(1);
  const text = fs.readFileSync(path.join(reg, 'work', made()[0]), 'utf8');
  expect(text).toMatch(/^requirement: QT-1$/m);
  expect(text).toMatch(/^elements: \["Bookings API","Bookings DB"\]$/m);
  expect(text).toMatch(/^evidence:\n  - \{ parity: tags-list, step: 2 \}$/m);
  expect(text).toMatch(/^done_when:\n  - gate: "TODO[^\n]*"\n  - parity: tags-list$/m);
  expect(text).not.toMatch(/^target:/m);
  await page.getByRole('button', { name: /^Problems/ }).click();
  await expect(page.locator('#panelBody')).not.toContainText('evidence');
});

test('a swept Jira issue can become a repo item that names it as evidence', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.writeFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'id: QT-1\ntitle: A reseller can request a booking\nsource: ""\nversion: 1\nelements: [Bookings API, Bookings DB]\n');
  fs.mkdirSync(path.join(reg, 'inbox'));
  fs.writeFileSync(path.join(reg, 'inbox/ZZ-7.yaml'), 'id: ZZ-7\ntitle: "Fares wrong"\njira: {"type": "Bug", "labels": [], "components": []}\ntarget: { jira: ZZ-7 }\nswept: 2026-11-05\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const inbox = page.locator('[data-inbox]');
  await inbox.locator('li', { hasText: 'Fares wrong' }).getByRole('button', { name: 'Fix as repo item' }).click();
  await page.locator('.askcard').getByRole('button', { name: /^QT-1/ }).click();
  await page.locator('.askcard').getByRole('button', { name: 'Bookings DB' }).click();
  await expect(page.locator('.askcard input')).toHaveValue('Fares wrong');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect.poll(() => fs.readdirSync(path.join(reg, 'work')).filter(x => x.endsWith('.yaml')).length).toBe(1);
  const text = fs.readFileSync(path.join(reg, 'work', fs.readdirSync(path.join(reg, 'work')).find(x => x.endsWith('.yaml'))), 'utf8');
  expect(text).toMatch(/^requirement: QT-1$/m);
  expect(text).toMatch(/^elements: \["Bookings DB"\]$/m);
  expect(text).toMatch(/^evidence:\n  - \{ jira: ZZ-7 \}$/m);
  expect(text).not.toMatch(/^target:/m);
  await page.getByRole('tab', { name: /^WK Work/ }).click();
  await expect(page.locator('[data-workitem]')).toHaveCount(1);
  await expect(page.locator('[data-inbox]')).toHaveCount(0);
});

// S7: a work item's evidence travels in its handover as evidence.json (kinds, keys, counts) and "What's wrong" first in BUILD.md. No model runs.
test('freezing a work item with parity and Jira evidence puts it in the handover without any app values', async () => {
  const { reg } = copyRegistry('fixtures/parity-registry');
  fs.writeFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'id: QT-1\ntitle: A reseller can request a booking\nsource: ""\nversion: 1\nelements: [Bookings API]\n');
  fs.mkdirSync(path.join(reg, 'acceptance'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'acceptance/AC-QT-1.yaml'), 'id: AC-QT-1\nrequirement: QT-1\nverified_by: [api]\ncases:\n  - given: a reseller\n    then: the booking is accepted\n');
  fs.writeFileSync(path.join(reg, 'work/W-fix.yaml'), ['id: W-fix', 'title: Fix the tags list', 'requirement: QT-1', 'elements: [Bookings API]', 'repo: ../repo', 'writes: ["src/**"]',
    'evidence:', '  - { parity: tags-list, step: 1 }', '  - { jira: ZZ-7 }', 'done_when:', '  - gate: "true"', ''].join('\n'));
  fs.mkdirSync(path.join(reg, 'inbox'));
  fs.writeFileSync(path.join(reg, 'inbox/ZZ-7.yaml'), 'id: ZZ-7\ntitle: "Fares wrong"\njira: {"type": "Bug", "labels": ["LABELMARK"], "components": []}\nlink: "https://jira.example.test/browse/ZZ-7"\ntarget: { jira: ZZ-7 }\nswept: 2026-11-05\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Work', exact: true }).click();
  const item = page.locator('[data-workitem="W-fix"]');
  await item.getByRole('button', { name: 'Freeze item' }).click();
  await expect(item.getByText('Design unchanged for this item since it was frozen.')).toBeVisible();
  const id = fs.readdirSync(path.join(reg, 'handovers'))[0];
  const dir = path.join(reg, 'handovers', id);
  const raw = fs.readFileSync(path.join(dir, 'evidence.json'), 'utf8');
  const ev = JSON.parse(raw).evidence;
  expect(ev[0]).toMatchObject({ kind: 'parity', scenario: 'tags-list', step: 1, report: 'recorded', counts: { fail: 1, by_kind: { shape: 1 } } });
  expect(ev[0].findings.map(f => f.key)).toEqual(['table:Programs/column:Inception']);
  expect(ev[1]).toEqual({ kind: 'jira', key: 'ZZ-7', title: 'Fares wrong', type: 'Bug', link: 'https://jira.example.test/browse/ZZ-7' });
  for (const leak of ['Adhoc tags', 'program-search', 'LABELMARK', '3dc21ad15244', '1111111111111111', 'W-parity']) expect(raw).not.toContain(leak);
  const build = fs.readFileSync(path.join(dir, 'BUILD.md'), 'utf8');
  expect(build.split('\n').filter(l => /^## /.test(l))[0]).toBe("## What's wrong");
  expect(fs.readFileSync(path.join(dir, 'handover.yaml'), 'utf8')).toMatch(/^evidence: "evidence.json"$/m);
  fs.writeFileSync(path.join(__dirname, '..', 'test-results', 's7-evidence.json'), raw);
});
