// Code issues: Extract Code Map scans and lists what the scanners found. Fake scanners only (shell scripts that print canned SARIF),
// so no real scanner is ever run. Part of the designc e2e journeys (see AGENTS.md); agents never skip or loosen these tests.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

const unix = process.platform !== 'win32';
const sarif = (name, results, rules = []) => JSON.stringify({ version: '2.1.0', runs: [{ tool: { driver: { name, rules } }, results }] });
const at = (uri, line) => [{ physicalLocation: { artifactLocation: { uri }, ...(line ? { region: { startLine: line } } : {}) } }];
const fake = (dir, name, js) => { const f = path.join(dir, name); fs.writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" -e ${JSON.stringify(js)} -- "$@"\n`); fs.chmodSync(f, 0o755); return f; };
const after = flag => `process.argv[process.argv.indexOf(${JSON.stringify(flag)})+1]`;
// DESIGNC_SHOTS=<dir> also writes a picture of the section (a settled one: the sidebar redraws when issues.json loads).
async function shot(page, name) {
  if (!process.env.DESIGNC_SHOTS) return;
  await page.waitForTimeout(500);
  await page.locator('#sbBody [data-sec="issues"]').screenshot({ path: path.join(process.env.DESIGNC_SHOTS, name) });
}
const FILE = 'src/Fares.Portal/Program.cs';

// A sample registry whose codebase is a git repo (the scan reads the committed tree) and fake scanners on the env names.
function prepare(dir, { semgrep = true } = {}) {
  const code = path.join(dir, 'designc-sample-codebase');
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t.invalid', ...a], { cwd: code, stdio: 'pipe' });
  git('init', '-q', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'x');
  const bin = path.join(dir, 'fake-bin'); fs.mkdirSync(bin);
  const sg = sarif('Semgrep OSS', [
    { ruleId: 'home.someone.audit.semgrep.csharp-weak-hash', ruleIndex: 0, message: { text: 'MD5 is a weak hash <b>x</b>' }, locations: at(FILE, 1) },
    { ruleId: 'home.someone.audit.semgrep.csharp-weak-hash', ruleIndex: 0, message: { text: 'MD5 is a weak hash <b>x</b>' }, locations: at(FILE, 1) },
  ], [{ id: 'home.someone.audit.semgrep.csharp-weak-hash', defaultConfiguration: { level: 'warning' } }]);
  return {
    DESIGNC_GITLEAKS: path.join(dir, 'no-gitleaks'),
    DESIGNC_OSV_SCANNER: fake(bin, 'osv-scanner', `process.stdout.write(${JSON.stringify(sarif('osv-scanner', [{ ruleId: 'GHSA-aaaa-bbbb-cccc', ruleIndex: 0, message: { text: 'left-pad 1.0.0 is vulnerable' }, locations: at('src/Fares.Portal/package-lock.json') }], [{ id: 'GHSA-aaaa-bbbb-cccc', properties: { 'security-severity': '8.8' } }]))});process.exit(1)`),
    DESIGNC_SEMGREP: semgrep ? fake(bin, 'semgrep', `require('fs').writeFileSync(${after('--output')}, ${JSON.stringify(sg)})`) : path.join(dir, 'no-semgrep'),
  };
}

test('extract lists the issues; a row opens its file, and missing scanners are named', { skip: !unix && 'fake scanners are sh scripts' }, async () => {
  const { dir, reg } = copyRegistry('sample-registry', { codebase: true });
  const env = prepare(dir);
  session = await launch(reg, { env });
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  const sec = page.locator('#sbBody [data-sec="issues"]');
  await expect(sec.locator('[data-ci-state="done"]')).toContainText('2 issues found by 2 of 3 scanners');
  await expect(sec.locator('[data-ci-net]')).toContainText('api.osv.dev');
  const rows = sec.locator('[data-ci-row]');
  await expect(rows).toHaveCount(2); // the line semgrep reported twice is one row
  await expect(rows.first()).toContainText('GHSA-aaaa-bbbb-cccc');
  await expect(rows.first()).toHaveAttribute('data-sev', 'high'); // from the CVSS score, not "warning"
  await expect(rows.nth(1)).toContainText('csharp-weak-hash'); // bare rule id, no install path
  await expect(rows.nth(1)).not.toContainText('someone');
  await expect(rows.nth(1)).toContainText(`${FILE}:1`);
  await expect(rows.nth(1).locator('[data-ci-el]')).toHaveText('Fares.Portal');
  await expect(rows.nth(1).locator('b')).toHaveCount(0); // finding text is escaped, never markup
  await expect(rows.nth(1)).toContainText('<b>x</b>');
  await expect(sec.locator('[data-ci-scanner="gitleaks"]')).toContainText('not installed');
  await expect(sec.locator('[data-ci-scanner="gitleaks"]')).toContainText('secrets');
  await expect(sec.locator('[data-ci-scanner="gitleaks"] [data-ci-copy]')).toBeVisible();
  await shot(page, 'list.png');
  await rows.nth(1).click();
  await expect(page.locator('#tabs .tab.active')).toContainText('Program.cs');
  expect(await page.evaluate(() => A.active)).toBe(`code:${FILE}`);
});

test('with every scanner missing the list says so, and with the scan off it says nothing was scanned', { skip: !unix && 'fake scanners are sh scripts' }, async () => {
  const { dir, reg } = copyRegistry('sample-registry', { codebase: true });
  const env = prepare(dir, { semgrep: false });
  env.DESIGNC_OSV_SCANNER = path.join(dir, 'no-osv-scanner');
  session = await launch(reg, { env });
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await expect(page.locator('#sbBody [data-sec="issues"]')).toHaveCount(0); // no map yet
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  const sec = page.locator('#sbBody [data-sec="issues"]');
  await expect(sec.locator('[data-ci-state="failed"]')).toContainText('none of the 3 scanners ran');
  await expect(sec.locator('[data-ci-scanner]')).toHaveCount(3);
  await expect(sec.locator('[data-ci-scanner="semgrep"] code')).toContainText('semgrep');
  await expect(sec).not.toContainText('nothing found');
  await shot(page, 'missing.png');
});

test('audit.onExtract false turns the scan off and the list says it was not scanned', async () => {
  const { dir, reg } = copyRegistry('sample-registry', { codebase: true });
  const f = path.join(reg, 'designc.json'), cfg = JSON.parse(fs.readFileSync(f, 'utf8'));
  fs.writeFileSync(f, JSON.stringify({ ...cfg, audit: { onExtract: false } }));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  await expect(page.locator('#sbBody [data-sec="issues"] [data-ci-state="off"]')).toContainText('Scan off');
  expect(fs.existsSync(path.join(reg, '.designc/audit/issues.json'))).toBe(false);
  void dir;
});

test('Plan a fix puts the ticked issues into one work item, with no scanner text, and cancelling writes nothing', { skip: !unix && 'fake scanners are sh scripts' }, async () => {
  const { dir, reg } = copyRegistry('sample-registry', { codebase: true });
  session = await launch(reg, { env: prepare(dir) });
  const { page } = session;
  await page.getByRole('button', { name: 'Code map' }).click();
  await page.locator('#sbBody').getByRole('button', { name: 'Extract the as-built map' }).click();
  const sec = page.locator('#sbBody [data-sec="issues"]');
  await expect(sec.locator('[data-ci-row]')).toHaveCount(2);
  await shot(page, 'list-plan-a-fix.png');
  const worked = () => fs.existsSync(path.join(reg, 'work')) ? fs.readdirSync(path.join(reg, 'work')).filter(f => f.endsWith('.yaml')) : [];
  const before = worked();
  const card = page.locator('.askbox .askcard');
  // Pressing the button does not open the file; Cancel writes nothing.
  await sec.locator('[data-ci-row]').nth(1).getByRole('button', { name: /Plan a fix/ }).click();
  await expect(card).toContainText('medium, csharp-weak-hash, ' + FILE + ':1');
  await expect(card).not.toContainText('MD5');
  await expect(card.locator('[data-summary]')).toHaveText('1 issue ticked');
  expect(await page.evaluate(() => A.active)).not.toBe(`code:${FILE}`);
  await card.getByRole('button', { name: 'Cancel' }).click();
  expect(worked()).toEqual(before);
  // Ticking none writes nothing.
  await sec.locator('[data-ci-row]').nth(1).getByRole('button', { name: /Plan a fix/ }).click();
  await card.locator('[data-check="1"]').uncheck();
  await expect(card.locator('[data-summary]')).toContainText('Nothing ticked');
  await card.getByRole('button', { name: 'Plan the fix' }).click();
  expect(worked()).toEqual(before);
  // Cancelling the title writes nothing.
  await sec.locator('[data-ci-row]').nth(1).getByRole('button', { name: /Plan a fix/ }).click();
  await card.getByRole('button', { name: 'Plan the fix' }).click();
  await page.locator('.askcard input').fill('x');
  await page.locator('.askcard').getByRole('button', { name: 'Cancel' }).click();
  expect(worked()).toEqual(before);
  // Two issues, one item.
  await sec.locator('[data-ci-row]').nth(1).getByRole('button', { name: /Plan a fix/ }).click();
  await card.locator('[data-check="0"]').check();
  await expect(card.locator('[data-summary]')).toHaveText('2 issues ticked');
  if (process.env.DESIGNC_SHOTS) await card.screenshot({ path: path.join(process.env.DESIGNC_SHOTS, 'checklist-plan-a-fix.png') });
  await card.getByRole('button', { name: 'Plan the fix' }).click();
  await page.locator('.askcard input').fill('Fix the scan findings');
  await page.keyboard.press('Enter');
  await expect.poll(() => worked().length).toBe(before.length + 1);
  const file = worked().find(f => !before.includes(f));
  const text = fs.readFileSync(path.join(reg, 'work', file), 'utf8');
  expect(text).toContain('GHSA-aaaa-bbbb-cccc at src/Fares.Portal/package-lock.json');
  expect(text).toContain(`csharp-weak-hash at ${FILE}:1`);
  expect(text).toContain('a new scan no longer reports them');
  expect(text).not.toContain('MD5');
  expect(text).not.toContain('left-pad');
  expect(text).not.toMatch(/^requirement:/m);
  expect(text).toContain('"src/Fares.Portal/package-lock.json"');
  expect(text).toContain(`"${FILE}"`);
});
