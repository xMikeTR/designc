// agents: part of the designc e2e journeys, split by area from the former journeys.spec.js.
// Each test runs on a fresh copy of a registry with its own user data folder (see helpers.js). Agents never delete, skip or loosen these tests (AGENTS.md).
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, readLedger, cleanup } = require('./helpers');
const { NO_PRESETS } = require('./journey-shared');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('user can switch the model from the agent panel picker', async () => {
  const http = require('http');
  const gw = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ data: [{ id: 'mock' }, { id: 'mock-large' }] })); });
  await new Promise(r => gw.listen(0, '127.0.0.1', r));
  try {
    const { reg } = copyRegistry('sample-registry');
    const cfgPath = path.join(reg, 'designc.json'), cfg = () => JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    const base = `http://127.0.0.1:${gw.address().port}/v1`;
    fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg(), llm: { baseUrl: base, model: 'mock', apiKeyEnv: 'DESIGNC_LLM_API_KEY' }, llmProviders: { anthropic: { apiKeyEnv: 'ANTHROPIC_API_KEY' }, 'claude-code': {} } }, null, 2));
    session = await launch(reg);
    const { page } = session;
    await page.locator('.activity [data-agenttoggle]').click();
    const chip = page.locator('#agModel'), pick = page.locator('#agPick');
    await expect(chip).toContainText('mock');
    await expect(chip).toContainText('Gateway');
    // The menu lists the gateway's own models (asked in main) and the known models of the other saved providers; the current one is checked.
    await chip.click();
    await expect(pick.getByRole('option', { name: /mock-large/ })).toBeVisible();
    await expect(pick.locator('[data-cur]')).toContainText('mock');
    // Typing filters; a click switches the model, and designc.json follows without a key value.
    await pick.locator('#agPickInput').fill('sonnet');
    await expect(pick.getByRole('option')).toHaveCount(5); // three Sonnets (two Anthropic API, one Claude CLI) and the two actions
    await pick.getByRole('option', { name: /Claude Sonnet 5\.5/ }).click();
    await expect(chip).toContainText('Claude Sonnet 5.5');
    await expect(chip).toContainText('Anthropic API');
    await expect.poll(() => cfg().llm).toEqual({ provider: 'anthropic', model: 'claude-sonnet-5-5', apiKeyEnv: 'ANTHROPIC_API_KEY' });
    expect(cfg().llmProviders.openai).toEqual({ baseUrl: base, apiKeyEnv: 'DESIGNC_LLM_API_KEY' });
    // Keyboard only: type, Enter picks the highlighted row.
    await chip.click();
    await page.keyboard.type('haiku cli');
    await page.keyboard.press('Enter');
    await expect(chip).toContainText('Claude Haiku');
    await expect.poll(() => cfg().llm).toEqual({ provider: 'claude-code', model: 'haiku' });
    // Esc closes without a change; Other model id types any id for the current provider.
    await chip.click(); await page.keyboard.press('Escape'); await expect(pick).toBeHidden();
    await chip.click();
    await pick.getByRole('option', { name: 'Other model id…' }).click();
    await page.keyboard.type('my-tuned-model');
    await page.keyboard.press('Enter');
    await expect.poll(() => cfg().llm).toEqual({ provider: 'claude-code', model: 'my-tuned-model' });
    await expect(chip).toContainText('my-tuned-model');
    expect(Object.values(cfg().llmProviders).flatMap(o => Object.entries(o)).filter(([k]) => k === "apiKeyEnv").every(([, v]) => /^[A-Z_][A-Z0-9_]*$/.test(v))).toBe(true); // names only
    // A model set in designc.json agents says so on the chip.
    fs.writeFileSync(cfgPath, JSON.stringify({ ...cfg(), agents: { architect: { model: 'sonnet' } } }, null, 2));
    await page.evaluate(async () => { await loadSettings(); renderModelChip(); }); // the file watcher is not reliable under e2e, so reload as it would
    await expect(chip).toContainText('Claude Sonnet (designc.json)');
    // Manage models opens the Set up page.
    await chip.click();
    await pick.getByRole('option', { name: 'Manage models…' }).click();
    await expect(page.locator('#special').getByText('Model provider (LLM)')).toBeVisible();
  } finally { await new Promise(r => gw.close(r)); }
});

// B2: mapping by hand. No agent is configured (the shim fails the test if one starts) and no import folder is known.
test('Map to elements by hand: likely matches first and not ticked, a filter, what changes is shown, Cancel writes nothing, Apply keeps the rest of the file', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const file = path.join(reg, 'requirements/MAP-1.yaml');
  fs.writeFileSync(file, 'id: MAP-1\ntitle: A reseller can price a booking\nsource: ""\nversion: 3\n# kept comment\nelements: []\n');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const row = page.locator('#sbBody .item').filter({ has: page.locator('[data-mapreq="MAP-1"]') });
  await expect(row.locator('[data-mapreq="MAP-1"]')).toHaveText('Map to elements');
  await expect(row.locator('[data-mapgrill="MAP-1"]')).toHaveText('Suggest with the agent');
  await row.locator('[data-mapreq="MAP-1"]').click();
  const box = page.locator('.askcard');
  await expect(box).toContainText('Likely matches');
  const first = box.locator('.checklist label.check').first();
  await expect(first).toContainText(/Reseller|Bookings/);
  await expect(box.locator('.checklist input:checked')).toHaveCount(0);
  await expect(box).toContainText('Tick at least one element.');
  await box.locator('[data-checkfilter]').fill('bookings api');
  await expect(box.locator('.checklist label.check:visible')).toHaveCount(1);
  await box.locator('.checklist label.check:visible input').check();
  await expect(box).toContainText('Adds Bookings API.');
  await box.getByRole('button', { name: 'Cancel' }).click();
  expect(fs.readFileSync(file, 'utf8')).toContain('elements: []');
  await row.locator('[data-mapreq="MAP-1"]').click();
  await page.locator('.askcard [data-checkfilter]').fill('bookings api');
  await page.locator('.askcard .checklist label.check:visible input').check();
  await page.locator('.askcard').getByRole('button', { name: 'Apply' }).click();
  await expect.poll(() => fs.readFileSync(file, 'utf8')).toContain('elements: ["Bookings API"]');
  const after = fs.readFileSync(file, 'utf8');
  expect(after).toContain('# kept comment');
  expect(after).toContain('version: 3');
  // It is mapped now: the row lists it and the unmapped gap is gone.
  await expect(page.locator('#sbBody .item[data-open="requirements/MAP-1.yaml"]')).toContainText('→ Bookings API');
  await expect(page.locator('#sbBody [data-gap="mapped"]')).toHaveCount(0);
});

// B1: the next step is by hand first; the agent draft is a second, secondary button and is never clicked here.
test('a next step offers Write first and Draft with the agent second; Write opens the editor with no agent', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.rmSync(path.join(reg, 'acceptance'), { recursive: true, force: true });
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const flow = page.locator('#sbBody .reqflow:has([data-req="QT-1"])');
  await expect(flow.getByRole('button')).toHaveText(['Next: Write acceptance criteria', 'Draft with the agent']);
  await expect(flow.locator('[data-flow="acceptance"]')).toHaveClass(/gapalt/);
  await flow.locator('[data-flow="writeacc"]').click();
  const ask = page.locator('.askcard');
  // B5: Write opens a form. Empty required fields keep it open and write nothing (never a TODO file).
  await ask.getByRole('button', { name: 'Write it' }).click();
  await expect(ask.locator('[data-problems]')).toContainText('Give the criterion an id');
  expect(fs.existsSync(path.join(reg, 'acceptance/AC-QT1-1.yaml'))).toBe(false);
  await ask.locator('[data-fkey="id"]').fill('AC-QT1-1');
  await ask.locator('[data-fkey="element"]').selectOption({ index: 1 });
  for (const st of ['ready', 'loading', 'empty', 'error']) { await ask.locator(`[data-fkey="${st}.given"]`).fill(`a reseller sees ${st}`); await ask.locator(`[data-fkey="${st}.then"]`).fill(`the ${st} view shows`); }
  await ask.getByRole('button', { name: 'Write it' }).click();
  await expect.poll(() => fs.existsSync(path.join(reg, 'acceptance/AC-QT1-1.yaml'))).toBe(true);
  const acFile = path.join(reg, 'acceptance/AC-QT1-1.yaml');
  expect(fs.readFileSync(acFile, 'utf8')).toContain('requirement: "QT-1"');
  expect(fs.readFileSync(acFile, 'utf8')).not.toContain('TODO');
  // The rest of the test is about a criterion left as the template of TODOs (the agent's or an old one): put one there.
  fs.writeFileSync(acFile, 'id: AC-QT1-1\nrequirement: QT-1\nelement: TODO\nstates: [ready, loading, empty, error]\ncases:\n  - state: ready\n    given: TODO\n    then: TODO\n');
  // Pressing Write and walking away is not "written": the file is still the template of TODOs, so the step stays open.
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const again = page.locator('#sbBody .reqflow:has([data-req="QT-1"])');
  await expect(again.getByRole('button')).toHaveText(['Next: Finish AC-QT1-1', 'Draft with the agent']);
  await expect(again.locator('[data-flow="acceptance"]')).toHaveClass(/gapalt/);
  await expect(page.locator('#sbBody [data-gap="acceptance"] button')).toHaveText(['Finish AC-QT1-1', 'Draft with the agent']);
  // The sidebar row of the requirement agrees: a test-scenario template left as is shows Finish, never "Test scenarios (1)".
  const tsFile = path.join(reg, 'test-scenarios/QT-1-ts-01.yaml');
  fs.mkdirSync(path.dirname(tsFile), { recursive: true });
  fs.writeFileSync(tsFile, 'id: QT-1-ts-01\nrequirement: QT-1\ntitle: TODO\ngiven:\n  - TODO\nwhen:\n  - TODO\nthen:\n  - TODO\nby: human\n');
  const rowActs = page.locator('#sbBody .item[data-open="requirements/QT-1.yaml"] .acts');
  await expect(rowActs.locator('[data-flow="finishscn"]')).toHaveText('Finish QT-1-ts-01', { timeout: 20000 });
  await expect(rowActs.locator('[data-draftts]')).toHaveText('Draft with the agent');
  // Fill it in: the step is done and the Finish button goes.
  fs.writeFileSync(acFile, fs.readFileSync(acFile, 'utf8').replace(/TODO/g, 'Orders'));
  await expect(page.locator('#sbBody .reqflow:has([data-req="QT-1"]) [data-flow="finishacc"]')).toHaveCount(0, { timeout: 20000 });
  await expect(page.locator('#sbBody [data-gap="acceptance"]')).toHaveCount(0);
});

test('the agent panel shows one entry per edit, folds finished reads and keeps your place @critical', async () => {
  test.setTimeout(90000);
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), acpAgents: { mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'quiet' } } } }, null, 2));
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Rename the reseller');
  await page.locator('#agSend').click();
  const agent = page.locator('#agent');
  // Two designc reads and a search fold into one line that opens to the list.
  const fold = page.locator('#agLog > details.agfold');
  await expect(fold.locator('> summary')).toHaveText(/Looked at 3 things/);
  await expect(fold).not.toHaveAttribute('open', '');
  await fold.locator('> summary').click();
  await expect(fold).toHaveAttribute('open', '');
  // The edit is one entry, worded as a wish until Approve: the agent's own line is not shown beside designc's card.
  const edit = page.locator('#agLog > details.agtool.waiting');
  await expect(edit).toContainText('wants to edit');
  await expect(edit).toContainText('Not shown, unchanged: 13 lines after');
  await expect(page.locator('#agLog summary', { hasText: 'Edit model/workspace.dsl' })).toHaveCount(0);
  await expect(page.locator('#agLog summary', { hasText: 'write model/workspace.dsl' })).toHaveCount(1);
  await expect(agent).not.toContainText(/\bedited\b/);
  expect(fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8')).not.toContain('Reseller agent');
  // A render (every agent chunk makes one) keeps the section you opened open, and the scroll where you left it.
  await page.evaluate(() => { const c = chat(); c.items.unshift(...Array.from({ length: 60 }, (_, i) => ({ kind: 'status', text: `earlier ${i}` }))); renderAgent(); });
  await expect(fold).toHaveAttribute('open', '');
  await page.evaluate(() => { $('#agLog').scrollTop = 0; renderAgent(); });
  expect(await page.evaluate(() => $('#agLog').scrollTop)).toBe(0);
  // Scrolled up, a waiting card is still noticeable: a button jumps to it.
  const jump = page.locator('#agWaiting');
  await expect(jump).toBeVisible();
  await jump.click();
  await expect(edit.getByRole('button', { name: 'Approve' })).toBeInViewport();
  await edit.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.readFileSync(path.join(reg, 'model/workspace.dsl'), 'utf8')).toContain('Reseller agent');
  await expect(edit).toHaveCount(0);
  await expect(agent).toContainText('edited');
  // A permission request is one card with the agent's own options; it is never folded or merged away.
  const perm = page.locator('#agLog .agcard.perm');
  await expect(perm).toContainText('dotnet test');
  await expect(page.locator('#agLog summary', { hasText: 'dotnet test' })).toHaveCount(0);
  await perm.getByRole('button', { name: 'Reject' }).click();
  await expect(perm).toContainText('Reject');
  await expect(perm).not.toContainText('Done.');   // a declined request never reads as done
  await expect(agent).toContainText('That is all.');
  expect(readLedger(reg, 'agents.jsonl').filter(e => e.kind === 'unapproved_change')).toEqual([]);
});

// One agent, one conversation: no role to pick, buttons keep the chat and an ACP agent stays connected (the sessions in its replies match).
const oneAgentRegistry = calls => {
  const { reg } = copyRegistry('sample-registry');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), acpAgents: { ...NO_PRESETS, mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, 'mock-checker-agent.js')], env: { MOCK_CALLS: JSON.stringify(calls) } } } }, null, 2));
  return reg;
};

test('the agent panel has no role to pick, and one conversation goes explain, grill, compose without reconnecting', async () => {
  test.setTimeout(120000);
  const reg = oneAgentRegistry([{ name: 'get_gate', arguments: {} }, { name: 'load_skill', arguments: { name: 'grill-me' } }, { name: 'load_skill', arguments: { name: 'compose-screen' } }]);
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await expect(page.locator('#agRole')).toHaveCount(0);
  await expect(page.locator('#agent')).not.toContainText(/Architect|Cataloguer|Catalogue|Composer|Tutor/);
  const say = async t => { await page.locator('#agInput').fill(t); await page.locator('#agSend').click(); };
  await say('Explain the findings on my model');
  await expect(page.locator('#agent')).toContainText(/Done ok in sess_\d+/);
  await say('Grill me on this design');
  await expect(page.locator('#agent .agmsg.user, #agent .user').filter({ hasText: 'Grill me on this design' })).toHaveCount(1);
  await expect(page.locator('#agent')).toContainText('skill: grill-me');
  await say('Compose the orders screen');
  await expect(page.locator('#agent')).toContainText('skill: compose-screen');
  const text = await page.locator('#agLog').innerText();
  const sessions = [...new Set([...text.matchAll(/Done ok in (sess_\d+)/g)].map(m => m[1]))];
  expect(sessions.length).toBe(1);
  for (const m of ['Explain the findings on my model', 'Grill me on this design', 'Compose the orders screen']) expect(text).toContain(m);
  await expect(page.locator('#agAgent')).toHaveValue('mock');
});

test('one click is one turn, design cards stay in the design chat, and Improve always offers the Analyst', async () => {
  test.setTimeout(120000);
  const reg = oneAgentRegistry([{ name: 'get_gate', arguments: {} }]);
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  // Two clicks in a row on a button that loads a skill first: the second finds the agent busy.
  await page.evaluate(() => { askTutor('Explain this twice'); askTutor('Explain this twice'); });
  await expect(page.locator('#agent')).toContainText(/Done ok in sess_\d+/);
  await page.waitForFunction(() => !AG.busy);
  expect(await page.evaluate(() => chat().items.filter(i => i.kind === 'user').length)).toBe(1);
  // Improve has no failed reviews here, and still opens the Analyst, with nothing sent.
  await page.evaluate(() => openSpecial('special:improve'));
  await page.getByRole('button', { name: 'Ask the Analyst' }).click();
  await expect(page.locator('#agMode')).toBeVisible();
  expect(await page.evaluate(() => [AG.mode, AG.busy, chat().items.length])).toEqual(['analyst', false, 0]);
  // A design button pressed now shows its card in the design chat.
  const req = await page.evaluate(() => A.requirements[0].id);
  await page.evaluate(id => { noQuality(id); }, req);
  await expect(page.locator('#agent .agcard')).toBeVisible();
  await expect(page.locator('#agMode')).toBeHidden();
  await expect(page.locator('#agLog')).toContainText('Explain this twice');
  await page.locator('#agent .agcard').getByRole('button', { name: 'Decline' }).click();
});

test('Improve opens the Analyst chat with a way back; each chat keeps its own agent connection, so the design agent forgets nothing', async () => {
  test.setTimeout(120000);
  const reg = oneAgentRegistry([{ name: 'get_gate', arguments: {} }]);
  session = await launch(reg);
  const { page } = session;
  const DONE = /Done (?:ok|with an error) in (sess_\d+) rules=(yes|no)/g;
  const replies = async () => [...(await page.locator('#agLog').innerText()).matchAll(DONE)].map(m => ({ sess: m[1], rules: m[2] }));
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('What blocks the gate?');
  await page.locator('#agSend').click();
  await expect.poll(async () => (await replies()).length).toBe(1);
  const [first] = await replies();
  expect(first.rules).toBe('yes');
  await page.waitForFunction(() => !AG.busy);
  await expect(page.locator('#agMode')).toBeHidden();
  await page.evaluate(() => askAnalyst('Group the failed review notes into failure modes.'));
  await expect(page.locator('#agMode')).toBeVisible();
  await expect(page.locator('#agMode')).toContainText('evals and the improvement loop');
  await expect(page.locator('#agLog')).toContainText('Group the failed review notes');
  await expect(page.locator('#agLog')).not.toContainText('What blocks the gate?');
  await expect.poll(async () => (await replies()).length).toBe(1);
  const [analyst] = await replies();
  expect(analyst.sess).not.toBe(first.sess);   // its own agent process and session, with its own rules prefix
  expect(analyst.rules).toBe('yes');
  await page.waitForFunction(() => !AG.busy);
  // A write that comes in on the Analyst's connection is judged by the Analyst's paths, not the design agent's.
  const denied = await page.evaluate(() => onAcpWrite('mock#analyst', { path: '/x/model/workspace.dsl', rel: 'model/workspace.dsl', content: 'x', old: null }));
  expect(denied.ok).toBe(false);
  await page.getByRole('button', { name: 'Back to the design chat' }).click();
  await expect(page.locator('#agMode')).toBeHidden();
  await expect(page.locator('#agLog')).toContainText('What blocks the gate?');
  await expect(page.locator('#agLog')).not.toContainText('Group the failed review notes');
  await page.locator('#agInput').fill('And what about the other blockers?');
  await page.locator('#agSend').click();
  await expect.poll(async () => (await replies()).length).toBe(2);
  const [, second] = await replies();
  expect(second.sess).toBe(first.sess);        // the design agent was never dropped
  expect(second.rules).toBe('no');             // so it did not get the rules prefix again
});
