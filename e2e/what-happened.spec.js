// "What happened" for a Factory run that did not succeed: the Build > Runs panel, the change pane's Factory section and the
// read-only list_runs / explain_run tools. Rows are written as the Factory's projector writes them.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, readLedger, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const H = '20261015-65fa159e';
const ev = (n, ts, kind, o) => JSON.stringify({ schema_version: 1, event_id: `wh${n}`, ts, kind, by: 'factory-s2', system: 'factory-s2', ...o });
const expl = (o) => ({ version: 1, cause: 'x', fix_in: 'unknown', summary: 's', evidence: [], next: [], timeline: [], files: [], ...o });
const END = 'run_ended';

function writeRuns(reg) {
  const now = Date.now(), min = 60000;
  const rows = [
    // oldest: an old failed row with no explanation
    ev(1, now - 300 * min, 'run_started', { run: 'run-old', handover: H }),
    ev(2, now - 299 * min, END, { run: 'run-old', handover: H, status: 'failed', reason: 'stopped by an old Factory' }),
    // malformed explanation
    ev(3, now - 200 * min, 'run_started', { run: 'run-bad', handover: H }),
    ev(4, now - 199 * min, END, { run: 'run-bad', handover: H, status: 'failed', reason: 'plain reason kept', payload: { explanation: { summary: 42, evidence: 'nope', fix_in: ['x'] } } }),
    // fix_in design
    ev(5, now - 150 * min, 'run_started', { run: 'run-design', handover: H }),
    ev(6, now - 149 * min, END, { run: 'run-design', handover: H, status: 'failed', reason: 'unit failed', payload: { explanation: expl({ cause: 'design_gap', fix_in: 'design', summary: 'The design leaves out the tags filter.', next: ['Add the filter to the design.'] }) } }),
    // fix_in factory, with HTML in the evidence
    ev(7, now - 100 * min, 'run_started', { run: 'run-fac', handover: H }),
    ev(8, now - 99 * min, END, { run: 'run-fac', handover: H, status: 'failed', reason: 'model call failed', payload: { explanation: expl({ cause: 'agent_error', fix_in: 'factory', summary: 'The Factory lost its model connection.', task: 'T3', evidence: ['<img src=x onerror="window.__pwn=1"> bad', 'second line'], next: ['Resume the run.', 'If it fails again, tell the Factory owner.'], timeline: [{ ts: now - 100 * min, text: 'started' }, { ts: now - 99 * min, text: 'model call failed' }], files: ['logs/run.log'] }) } }),
    // silent running run
    ev(9, now - 40 * min, 'run_started', { run: 'run-silent', handover: H }),
    ev(10, now - 35 * min, 'run_stage', { run: 'run-silent', handover: H, stage: 'building', detail: 'building task 2 of 4' }),
  ];
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), rows.join('\n') + '\n');
}

async function mcpCall(cmd, env, reqs) {
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [path.join(APP, 'designc-mcp.js'), ...cmd], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.on('error', reject);
    p.on('close', () => resolve(out.split('\n').filter(Boolean).map(l => JSON.parse(l))));
    const all = [{ jsonrpc: '2.0', id: 0, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 't', version: '1' } } }, ...reqs];
    for (const r of all) p.stdin.write(JSON.stringify(r) + '\n');
    p.stdin.end();
    setTimeout(() => p.kill(), 20000);
  });
}

test('Build > Runs explains a failed run: why, who fixes it, what to do, evidence as text', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  writeRuns(reg);
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-act="build"]').click();
  const runs = page.locator('#buildRuns');

  // The newest failed run with an explanation (fix_in factory) is open.
  const fac = runs.locator('[data-what-run="run-fac"]');
  await expect(fac).toHaveAttribute('open', '');
  await expect(fac.locator('[data-wh-summary]')).toHaveText('The Factory lost its model connection.');
  await expect(fac.locator('[data-wh-who]')).toContainText('The Factory. Your design is not the problem.');
  await expect(fac.locator('[data-wh-next]')).toContainText('Resume the run.');
  await expect(fac).not.toContainText('Fix the design, then Send off again');
  // Evidence is text, never HTML.
  await fac.locator('[data-wh-evidence] summary').click();
  await expect(fac.locator('[data-wh-evidence]')).toContainText('<img src=x onerror="window.__pwn=1"> bad');
  expect(await page.locator('#buildRuns img').count()).toBe(0);
  expect(await page.evaluate(() => window.__pwn)).toBeUndefined();
  await expect(fac.locator('[data-wh-timeline] summary')).toContainText('Timeline (2)');
  await expect(fac.locator('[data-wh-files] summary')).toContainText('Log files (1)');

  // fix_in design says so; the older ones are folded.
  const des = runs.locator('[data-what-run="run-design"]');
  await expect(des).not.toHaveAttribute('open', '');
  await des.locator('summary').first().click();
  await expect(des.locator('[data-wh-who]')).toContainText('The design. Fix it');
  await expect(des.locator('[data-wh-next]')).toContainText('Add the filter to the design.');

  // A malformed explanation shows no panel and keeps the old reason; so does an old row.
  await expect(runs.locator('[data-what-run="run-bad"]')).toHaveCount(0);
  await expect(runs.locator('[data-what-run="run-old"]')).toHaveCount(0);
  await expect(runs).toContainText('plain reason kept');
  await expect(runs).toContainText('stopped by an old Factory');

  // A silent run says how long it has been quiet.
  await expect(runs.locator('[data-run-silent]')).toContainText(/No update for 3\d min/);

  // Copy report
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']).catch(() => {});
  await fac.locator('[data-whcopy]').click();
  await expect(page.getByText('Report copied.')).toBeVisible();

  // Ask the agent fills the chat and sends nothing.
  await fac.locator('[data-whask]').click();
  const box = page.locator('#agInput');
  await expect(box).toBeVisible();
  await expect(box).toHaveValue(/Do not change anything yet\.[\s\S]*The Factory lost its model connection\./);
  const before = await page.locator('#agLog').innerText();
  await page.waitForTimeout(800);
  expect(await page.locator('#agLog').innerText()).toBe(before);
  expect(before).not.toContain('Help me work out what to do next');
  expect(readLedger(reg, 'designc.jsonl').filter(e => /agent/.test(e.kind))).toHaveLength(0);
  await page.screenshot({ path: path.join(os.tmpdir(), 'designc-what-happened.png') });
});

test('the explanation reaches the run rows with its fix_in (the change pane rule is unit-tested)', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  writeRuns(reg);
  session = await launch(reg);
  // The static rule is unit-tested; here the same data reaches the pane through FactoryState.
  const r = await session.page.evaluate(() => {
    const runs = Ledger.liveRuns(A.ledger);
    return runs.map(x => [x.run, x.explanation && x.explanation.fix_in]);
  });
  expect(Object.fromEntries(r)).toMatchObject({ 'run-fac': 'factory', 'run-design': 'design' });
});

test('list_runs and explain_run work with the app open and with it closed', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  writeRuns(reg);
  session = await launch(reg);
  const { page } = session;
  // App open: the renderer's side of the bridge, as the main process calls it.
  const list = await page.evaluate(async () => {
    const tools = (await onMcpList('')).tools.map(t => t.name);
    const l = await onMcpCall({ name: 'list_runs', arguments: {}, session: '' });
    const e = await onMcpCall({ name: 'explain_run', arguments: { run: 'run-fac' }, session: '' });
    const e2 = await onMcpCall({ name: 'explain_run', arguments: {}, session: '' });
    return { tools, l, e, e2 };
  });
  expect(list.tools).toEqual(expect.arrayContaining(['list_runs', 'explain_run']));
  expect(list.l.isError).toBe(false);
  expect(JSON.parse(list.l.text.match(/\[[\s\S]*\]/)[0]).map(x => x.run)).toContain('run-silent');
  expect(list.e.text).toContain('The Factory lost its model connection.');
  expect(list.e.text).toContain('<img src=x'); // as data, untouched
  expect(list.e2.text).toContain('No update for'); // no run named: the latest that did not succeed or is silent

  // App closed: the stdio server on its own, reading the registry.
  await session.app.close(); session = null;
  const env = { ...process.env }; delete env.DESIGNC_MCP_URL; delete env.DESIGNC_MCP_TOKEN;
  const res = await mcpCall(['--registry', reg], env, [
    { jsonrpc: '2.0', id: 1, method: 'tools/list' },
    { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_runs', arguments: {} } },
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'explain_run', arguments: { run: 'run-design' } } },
  ]);
  const by = id => res.find(x => x.id === id);
  expect(by(1).result.tools.map(t => t.name)).toEqual(expect.arrayContaining(['list_runs', 'explain_run']));
  expect(by(2).result.content[0].text).toContain('run-silent');
  expect(by(3).result.content[0].text).toContain('The design leaves out the tags filter.');
});

test('a parked run whose cause needs a new run id has no Resume button; a parked needs_decision run still has one', async () => {
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  fs.writeFileSync(path.join(reg, 'designc.json'), JSON.stringify({ model: 'model/workspace.dsl', dispatch: { command: 'build --handover {handover} --run-id {run}', resume: 'build --resume --handover {handover} --run-id {run}' } }));
  const now = Date.now(), min = 60000;
  const rows = [
    ev(1, now - 30 * min, 'run_started', { run: 'run-nd', handover: H }),
    ev(2, now - 29 * min, END, { run: 'run-nd', handover: H, status: 'parked', reason: 'waiting on a decision', payload: { explanation: expl({ cause: 'needs_decision', fix_in: 'unknown', summary: 'A person has to answer a question.', next: ['Answer it, then resume the run.'] }) } }),
    ev(3, now - 20 * min, 'run_started', { run: 'tags2', handover: H }),
    ev(4, now - 19 * min, END, { run: 'tags2', handover: H, status: 'parked', reason: 'task t3 stalled', payload: { explanation: expl({ cause: 'tool_format', fix_in: 'factory', summary: 'The model kept sending tool calls in the wrong format.', task: 't3', next: ['This is a Factory problem, not the design: update Factory, then start again with a new run id (the same id, tags2, does not retry an abandoned task).'], evidence: ['3 malformed tool calls'] }) } }),
  ];
  fs.mkdirSync(path.join(reg, 'ledger'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'ledger', 'pipeline.jsonl'), rows.join('\n') + '\n');
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-act="build"]').click();
  const runs = page.locator('#buildRuns');
  await expect(runs.locator('[data-what-run="tags2"]')).toHaveAttribute('open', '');
  await expect(runs.locator('[data-resume="tags2"]')).toHaveCount(0);
  await expect(runs.locator('[data-resume="run-nd"]')).toHaveCount(1);
  await expect(runs).toContainText('start again with a new run id');
  if (process.env.WH_SHOT) await page.screenshot({ path: process.env.WH_SHOT });
});
