// What an agent can read (docs/security-trust.md "What an agent can read"), end to end with the scripted ACP agent
// (dev/mock-acp-agent.js, MOCK_SCRIPT=reads): no model runs. The fake key is built here so no key-shaped text sits in git.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const NO_PRESETS = { claude: { enabled: false }, codex: { enabled: false }, gemini: { enabled: false }, copilot: { enabled: false } };
const FAKE_KEY = 'sk-ant-' + 'api03-' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4';

function withCode(codebase = '../designc-code') {
  const { dir, reg } = copyRegistry('e2e/fixtures/ready-registry');
  const code = path.join(dir, 'designc-code'), outside = path.join(dir, 'outside');
  fs.mkdirSync(code); fs.mkdirSync(outside);
  fs.writeFileSync(path.join(code, 'ok.txt'), 'hello from a normal file\n');
  fs.writeFileSync(path.join(code, '.env'), 'DATABASE_PASSWORD=hunter2hunter2hunter2\n');
  fs.writeFileSync(path.join(code, 'keys.txt'), `const apiKey = "${FAKE_KEY}";\nconst name = "plain";\n`);
  fs.writeFileSync(path.join(outside, 'private.txt'), 'OUTSIDE-CONTENT\n');
  fs.symlinkSync(path.join(outside, 'private.txt'), path.join(code, 'link-out'));
  const out = path.join(dir, 'mock-out.json');
  const cfgFile = path.join(reg, 'designc.json');
  fs.writeFileSync(cfgFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(cfgFile, 'utf8')), codebase,
    acpAgents: { ...NO_PRESETS, mock: { label: 'Mock agent', command: 'node', args: [path.join(__dirname, '..', 'dev/mock-acp-agent.js')], env: { MOCK_SCRIPT: 'reads', MOCK_OUT: out } } } }, null, 2));
  return { reg, out };
}

test('an agent reads code: framed as data, symlink out refused, .env refused, a key masked', async () => {
  test.setTimeout(90000);
  const { reg, out } = withCode();
  session = await launch(reg);
  const { page } = session;
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Read the code');
  await page.locator('#agSend').click();
  await expect.poll(() => fs.existsSync(out), { timeout: 45000 }).toBe(true);
  const got = JSON.parse(fs.readFileSync(out, 'utf8'));

  // A normal file comes back inside an untrusted-data frame (random id, closing tag repeats it).
  expect(got['mcp ok.txt'].isError).toBe(false);
  expect(got['mcp ok.txt'].text).toMatch(/^<untrusted-data source="read_code ok\.txt" id="([0-9a-f]{16})">\n[^]*hello from a normal file[^]*\n<\/untrusted-data id="\1">$/);

  // A symlink that points outside the codebase is refused; the target's content never arrives.
  for (const k of ['mcp link-out', 'acp link-out']) {
    expect(got[k].text).toMatch(/refused|outside/i);
    expect(got[k].text).not.toContain('OUTSIDE-CONTENT');
  }

  // .env is refused with no content, on both paths.
  for (const k of ['mcp .env', 'acp .env']) {
    expect(got[k].text).toContain('refused: secret file');
    expect(got[k].text).not.toContain('hunter2');
    expect(got[k].text).not.toContain('DATABASE_PASSWORD');
  }

  // An sk-ant key in an ordinary file arrives masked, the rest of the file intact.
  for (const k of ['mcp keys.txt', 'acp keys.txt']) {
    expect(got[k].text).not.toContain(FAKE_KEY);
    expect(got[k].text).not.toContain('A1b2C3d4E5f6');
    expect(got[k].text).toContain('[redacted]');
    expect(got[k].text).toContain('const name = "plain"');
  }
  // The ACP file read is not framed (framing is on designc's own tools); it is still confined and masked.
  expect(got['acp ok.txt'].ok).toBe(true);
  expect(got['acp ok.txt'].text).toContain('hello from a normal file');
});

test('a codebase that is a parent of the registry is refused with a toast and agents read nothing from it', async () => {
  test.setTimeout(90000);
  const { reg, out } = withCode('../..');
  session = await launch(reg);
  const { page } = session;
  await expect(page.locator('#toasts .toast').filter({ hasText: /will not let agents read codebase "\.\.\/\.\."/ })).toBeVisible();
  await expect(page.locator('#toasts .toast').filter({ hasText: /parent of the registry/ })).toBeVisible();
  await page.locator('[data-agenttoggle]').first().click();
  await page.locator('#agAgent').selectOption('mock');
  await page.locator('#agInput').fill('Read the code');
  await page.locator('#agSend').click();
  await expect.poll(() => fs.existsSync(out), { timeout: 45000 }).toBe(true);
  const got = JSON.parse(fs.readFileSync(out, 'utf8'));
  for (const k of Object.keys(got)) expect(got[k].text).not.toContain('hello from a normal file');
});
