// Import bugs from Jira (J2): paste a ticket, or fetch by key from a local stand-in server, check each line, approve one card.
// Ticket text here is made up. No real Jira is reached: the fetch script talks to a local http server.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session, server;
test.afterEach(async () => { if (session) await session.app.close(); session = null; if (server) server.close(); server = null; cleanup(); });

const h = (text, level = 2) => ({ type: 'heading', attrs: { level }, content: [{ type: 'text', text }] });
const p = text => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const ISSUES = { 'DEMO-1': { summary: 'Widget stays grey', description: { type: 'doc', version: 1, content: [h('Steps to reproduce'), p('Open the demo screen then press Go'), h('Expected'), p('The widget turns green'), h('Actual'), p('The widget stays grey'), h('Browser'), p('DemoBrowser 1')] }, updated: '2026-12-01T10:00:00.000+0000', issuetype: { name: 'Bug' }, labels: [], components: [] } };

// Answers the native confirm (button index) and records its message.
const stubConfirm = (app, answer) => app.evaluate((_e, a) => { global.__asked = []; global.designcE2eDialog = (kind, o) => { global.__asked.push(o.message); return { response: a }; }; }, answer);
async function toWork(reg, env) {
  session = await launch(reg, { env });
  await session.page.getByRole('button', { name: 'Work', exact: true }).click();
  return session.page;
}
async function openImport(page) {
  await page.locator('#special [data-work="jirabugs"]').first().click();
  return page.locator('.askbox[data-form]');
}

test('paste a ticket: headings fill the fields, a section is assigned, the start is marked guessed, and one card writes the line', async () => {
  test.setTimeout(120000);
  const yaml = require('js-yaml');
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const page = await toWork(reg);
  let form = await openImport(page);
  await form.getByLabel('Paste: the ticket description').fill('## Steps to reproduce\n1. Open the demo screen\n2. Press Go\n\n## Expected\nThe widget turns green\n\n## Actual\nThe widget stays grey\n\n## Browser\nDemoBrowser 1\n');
  await form.getByLabel('Paste: Jira key (optional)').fill('DEMO-5');
  await form.getByLabel('Paste: summary (optional)').fill('Widget stays grey');
  await form.getByRole('button', { name: 'Read the ticket' }).click();
  form = page.locator('.askbox[data-form]');
  await expect(form.getByLabel('Expected')).toHaveValue('The widget turns green');
  await expect(form.getByLabel('Repro steps')).toHaveValue('1. Open the demo screen 2. Press Go');
  await expect(form.getByLabel('Starting state (guessed)')).toHaveValue('');   // no preconditions in the ticket: marked, and empty
  await form.locator('[data-fkey="u0"]').selectOption('given');
  await form.getByRole('button', { name: 'Use this line' }).click();
  const box = page.locator('.askbox');
  await box.getByRole('button', { name: /^QT-1/ }).click();
  await box.locator('input').fill('Jira bugs');
  await box.getByRole('button', { name: 'OK' }).click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('with 1 bug line');
  const wdir = path.join(reg, 'work');
  expect(fs.existsSync(wdir) ? fs.readdirSync(wdir).length : 0).toBe(0);   // nothing is written before approval
  await card.getByRole('button', { name: 'Approve' }).click();
  await expect.poll(() => fs.existsSync(wdir) && fs.readdirSync(wdir).length).toBe(1);
  const file = path.join(wdir, fs.readdirSync(wdir)[0]);
  await expect.poll(() => (yaml.load(fs.readFileSync(file, 'utf8')) || {}).evidence?.length).toBe(1);
  const e = yaml.load(fs.readFileSync(file, 'utf8')).evidence[0];
  expect([e.bug, e.key, e.id, e.given]).toEqual(['Widget stays grey', 'DEMO-5', 'B1', 'Browser: DemoBrowser 1']);
});

test('fetch by key from a local server, check the line, and a key that is already a line is refused', async () => {
  test.setTimeout(120000);
  const yaml = require('js-yaml');
  const seen = [];
  server = http.createServer((req, res) => {
    seen.push({ method: req.method, auth: req.headers.authorization });
    const m = /^\/rest\/api\/3\/issue\/([^/?]+)/.exec(req.url), f = m && ISSUES[decodeURIComponent(m[1])];
    res.writeHead(f ? 200 : 404, { 'content-type': 'application/json' });
    res.end(JSON.stringify(f ? { key: m[1], fields: f } : { errorMessages: ['nope'] }));
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const page = await toWork(reg, { JIRA_TOKEN: 'demo-token' });
  await stubConfirm(session.app, 0);
  let form = await openImport(page);
  await form.locator('[data-fkey="mode"]').selectOption('fetch');
  await form.getByLabel('Fetch: Jira site address').fill(base);
  await form.getByLabel('Fetch: issue keys').fill('DEMO-1');
  await form.getByRole('button', { name: 'Read the ticket' }).click();
  form = page.locator('.askbox[data-form]');
  await expect(form.getByLabel('Summary (one line)')).toHaveValue('Widget stays grey');
  await expect(form.getByLabel('Repro steps')).toHaveValue('Open the demo screen then press Go');
  await form.getByRole('button', { name: 'Use this line' }).click();
  const box = page.locator('.askbox');
  await box.getByRole('button', { name: /^QT-1/ }).click();
  await box.locator('input').fill('Fetched bugs');
  await box.getByRole('button', { name: 'OK' }).click();
  const card = page.locator('#agent .agcard');
  await expect(card).toContainText('designc.json, bugImport');
  await card.getByRole('button', { name: 'Approve' }).click();
  const wdir = path.join(reg, 'work');
  await expect.poll(() => fs.existsSync(wdir) && fs.readdirSync(wdir).length).toBe(1);
  const file = path.join(wdir, fs.readdirSync(wdir)[0]);
  await expect.poll(() => (yaml.load(fs.readFileSync(file, 'utf8')) || {}).evidence?.length).toBe(1);
  expect(yaml.load(fs.readFileSync(file, 'utf8')).evidence[0].key).toBe('DEMO-1');
  await expect.poll(() => JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).bugImport.jiraBase).toBe(base);
  expect(seen.length > 0 && seen.every(s => s.method === 'GET' && s.auth === 'Bearer demo-token')).toBe(true);
  expect(await session.app.evaluate(() => global.__asked)).toEqual([`Send your Jira token to ${base.replace('http://', '')}?`]);   // asked once, naming the host
  expect(JSON.parse(fs.readFileSync(path.join(session.userData, 'state.json'), 'utf8')).jiraHosts).toEqual([base.replace('http://', '')]);   // remembered in designc's own state
  expect(JSON.parse(fs.readFileSync(path.join(reg, 'designc.json'), 'utf8')).jiraHosts).toBeUndefined();
  // The line shows its guessed start; importing the same key again is refused and writes nothing.
  await page.evaluate(() => openSpecial('special:work'));
  const it = page.locator('#special [data-workitem]').first();
  await expect(it.locator('[data-bugline="B1"] [data-guessed="given"]')).toBeVisible();
  await it.locator('[data-work="jirabugs"]').click();
  form = page.locator('.askbox[data-form]');
  await form.locator('[data-fkey="mode"]').selectOption('fetch');
  await form.getByLabel('Fetch: issue keys').fill('DEMO-1');
  await form.getByRole('button', { name: 'Read the ticket' }).click();
  await expect(page.locator('.toast, #toasts').filter({ hasText: 'already a line' }).first()).toBeVisible();
  expect(yaml.load(fs.readFileSync(file, 'utf8')).evidence.length).toBe(1);
  expect(await session.app.evaluate(() => global.__asked)).toHaveLength(1);   // the second fetch did not ask again
});

test('saying no to the Jira token confirm sends nothing', async () => {
  test.setTimeout(120000);
  const seen = [];
  server = http.createServer((req, res) => { seen.push(req.url); res.writeHead(404); res.end('{}'); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const { reg } = copyRegistry('e2e/fixtures/ready-registry');
  const page = await toWork(reg, { JIRA_TOKEN: 'demo-token' });
  await stubConfirm(session.app, 1);   // Cancel
  const form = await openImport(page);
  await form.locator('[data-fkey="mode"]').selectOption('fetch');
  await form.getByLabel('Fetch: Jira site address').fill(base);
  await form.getByLabel('Fetch: issue keys').fill('DEMO-1');
  await form.getByRole('button', { name: 'Read the ticket' }).click();
  await expect(page.locator('.toast, #toasts').filter({ hasText: 'Nothing was sent' }).first()).toBeVisible();
  expect(seen).toEqual([]);
  expect(JSON.parse(fs.readFileSync(path.join(session.userData, 'state.json'), 'utf8')).jiraHosts).toBeUndefined();
});
