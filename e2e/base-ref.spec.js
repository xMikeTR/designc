// A clone that has only origin/main (no local main) can still check and Send off a change: the base is found as origin/main.
const fs = require('fs');
const path = require('path');
const { test, expect } = require('@playwright/test');
const { copyRegistry, launch, cleanup } = require('./helpers');

let session;
test.afterEach(async () => { if (session) await session.app.close(); session = null; cleanup(); });

test('with no local main, the Base row reads up to date and no base-missing message shows', async () => {
  test.setTimeout(120000);
  const { execFileSync } = require('child_process');
  const { reg, dir } = copyRegistry('e2e/fixtures/ready-registry');
  fs.mkdirSync(path.join(reg, 'changes'), { recursive: true });
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  const bare = path.join(dir, 'origin.git'); fs.mkdirSync(bare); execFileSync('git', ['init', '-q', '--bare', '-b', 'main'], { cwd: bare });
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  git('remote', 'add', 'origin', bare); git('push', '-q', 'origin', 'main');
  git('checkout', '-q', '-b', 'change/orders');
  fs.writeFileSync(path.join(reg, 'changes/orders.yaml'), 'id: orders\nbase: main\nunits:\n  - requirement: QT-1\nstatus: open\n');
  const dsl = path.join(reg, 'model/workspace.dsl');
  fs.writeFileSync(dsl, fs.readFileSync(dsl, 'utf8').replace('"d.risk" "low"', '"d.risk" "medium"'));
  git('add', '-A'); git('commit', '-q', '-m', 'Start change orders');
  git('fetch', '-q', 'origin'); git('branch', '-D', 'main'); // only origin/main is left
  expect(git('for-each-ref', '--format=%(refname)', 'refs/heads')).toBe('refs/heads/change/orders');

  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Design', exact: true }).click();
  const pm = page.locator('#sbBody [data-pm-body]');
  await expect(pm).toBeVisible();
  await expect(pm.locator('[data-pm="rebase"]')).toContainText('up to date');
  await expect(pm.locator('[data-pm="rebase"]')).not.toContainText('unknown');
  await expect(page.locator('#sbBody')).not.toContainText('is not here');
  expect(git('for-each-ref', '--format=%(refname)', 'refs/heads')).toBe('refs/heads/change/orders');
});
