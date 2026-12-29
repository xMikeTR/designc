// The Mockups view (renderer/mockupview.js): a draft screen spec in mockups/<name>/spec.json drawn in a sandboxed frame.
// Not @critical: a draft view, not a gate path (test/e2e-guard.test.js pins only the critical journeys).
const fs = require('fs');
const path = require('path');
const http = require('http');
const { test, expect } = require('@playwright/test');
const { APP, copyRegistry, launch, cleanup } = require('./helpers');

let session, srv;
test.afterEach(async () => { if (session) await session.app.close(); session = null; if (srv) await new Promise(resolve => srv.close(resolve)); srv = null; cleanup(); });

test('user can open a mockup, see it drawn, and switch its state', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  // A seeded draft: the UI project's bordereaux screen spec, as a mockup.
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(dir, 'spec.json'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await expect(special.getByRole('combobox', { name: 'Mockup' })).toHaveValue('bordereaux');
  const frame = page.frameLocator('#mkFrame');
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  // A state switch redraws the frame with that state's data.
  await special.getByRole('combobox', { name: 'State' }).selectOption('ready');
  await expect(special.getByRole('combobox', { name: 'State' })).toHaveValue('ready');
  await expect(page.locator('#mkFrame')).toHaveAttribute('src', /state=ready/);
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  // Select mode reports an element into the agent chat box.
  await special.getByRole('button', { name: 'Select' }).click();
  await frame.locator('[data-ui-id]').first().click();
  await expect(page.locator('#agInput')).toHaveValue(/\[mockup bordereaux: .*data-ui-id/);
});

test('an unreadable spec.json shows why with a Reload button, does not retry in a loop, and Reload draws it once it is readable', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(dir, 'spec.json'));
  session = await launch(reg);
  const { page, app } = session;
  // Stage the read failure in the main process (an e2e-only hook), not with file permissions: that works on every platform and for root.
  await app.evaluate(() => { global.__specReads = 0; global.designcE2eReadError = rel => (rel === 'mockups/bordereaux/spec.json' ? (global.__specReads++, 'EACCES: permission denied') : null); });
  const failedReads = () => app.evaluate(() => global.__specReads);
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await expect(special).toContainText('Could not read mockups/bordereaux/spec.json');
  await expect(special.getByRole('button', { name: 'Reload' })).toBeVisible();
  // No retry loop: a retry would redraw "Loading the mockup…" (and re-render the view). Watch the view for a while.
  await page.evaluate(() => { window.__mkMut = 0; window.__mkLoading = 0; new MutationObserver(() => { window.__mkMut++; if (/Loading the mockup/.test(document.querySelector('#special').textContent)) window.__mkLoading++; }).observe(document.querySelector('#special'), { childList: true, subtree: true, characterData: true }); });
  await page.waitForTimeout(1500);
  expect(await page.evaluate(() => window.__mkLoading)).toBe(0);
  expect(await page.evaluate(() => window.__mkMut)).toBe(0);
  // Reload while it is still unreadable reads again, fails again, and keeps the message.
  const before = await failedReads();
  await special.getByRole('button', { name: 'Reload' }).click();
  await expect.poll(failedReads).toBe(before + 1);
  await expect(special).toContainText('Could not read mockups/bordereaux/spec.json');
  // Make it readable and press Reload: the mockup is drawn.
  await app.evaluate(() => { global.designcE2eReadError = null; });
  await special.getByRole('button', { name: 'Reload' }).click();
  await expect(page.frameLocator('#mkFrame').locator('[data-ui-id]').first()).toBeVisible();
  await expect(special).not.toContainText('Could not read');
  expect(await page.evaluate(() => window.__mkMut)).toBeGreaterThan(0); // the observer is live, so the zeros above mean no retry
});

test('selected controls stay outlined, show a chip, and Ask the agent / Clear use the chat box lines', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(dir, 'spec.json'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special'), frame = page.frameLocator('#mkFrame');
  await expect(frame.locator('[data-ui-id]').first()).toBeVisible();
  await expect(special.locator('#mkSel')).toBeHidden();
  await special.getByRole('button', { name: 'Select' }).click();
  const pls = frame.locator('.mk-pl');
  await pls.nth(0).click();
  await pls.nth(1).click();
  await expect(special.locator('#mkSel')).toContainText('2 selected');
  await expect(frame.locator('.mk-sel')).toHaveCount(2);
  // The agent panel did not open by itself.
  await expect(page.locator('#agInput')).toBeHidden();
  // A second click deselects and removes that line.
  await pls.nth(1).click();
  await expect(special.locator('#mkSel')).toContainText('1 selected');
  await expect(frame.locator('.mk-sel')).toHaveCount(1);
  await pls.nth(1).click();
  await expect(special.locator('#mkSel')).toContainText('2 selected');
  await special.getByRole('button', { name: 'Ask the agent' }).click();
  await expect(page.locator('#agInput')).toBeVisible();
  const v = await page.locator('#agInput').inputValue();
  expect((v.match(/\[mockup bordereaux:/g) || []).length).toBe(2);
  // A state switch keeps the selection.
  await special.getByRole('combobox', { name: 'State' }).selectOption('empty');
  await expect(frame.locator('.mk-sel')).toHaveCount(2);
  await expect(special.locator('#mkSel')).toContainText('2 selected');
  await special.getByRole('button', { name: 'Clear' }).click();
  await expect(special.locator('#mkSel')).toBeHidden();
  await expect(frame.locator('.mk-sel')).toHaveCount(0);
  await expect(page.locator('#agInput')).toHaveValue('');
});

test('user can mark a mockup agreed, then Start change writes its spec into the change branch with the requirement linked', async () => {
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('fixtures/ui-project');
  fs.mkdirSync(path.join(reg, 'requirements'));
  fs.writeFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'id: QT-1\ntitle: A reseller can filter bordereaux\nsource: ""\nversion: 1\nelements: []\n');
  // The mockup is a copy of the bound spec with one more button, so the change shows a difference.
  const base = JSON.parse(fs.readFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), 'utf8'));
  base.slots['header.actions'].push({ ...base.slots['header.actions'][0], id: 'export2', locator: { role: 'button', name: 'Export again' } });
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(base, null, 2));
  // One acceptance draft (M4) that Start change must carry to acceptance/ with the chosen requirement.
  fs.mkdirSync(path.join(dir, 'acceptance'));
  fs.writeFileSync(path.join(dir, 'acceptance/AC-MK-1.yaml'), 'id: "AC-MK-1"\nrequirement: "OLD"\nelement: "Tags Web"\nstates: [ready]\ncases:\n  - state: ready\n    given: "g"\n    then: "t"\n');
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await expect(special.locator('#mkFrame')).toBeVisible();
  await expect(special.getByRole('button', { name: 'Start change' })).toHaveCount(0);
  // Agreed: a card, then read-only (no Undo or Redo), recorded in mockups/ and the ledger.
  await special.getByRole('button', { name: 'Agreed', exact: true }).click();
  await expect(page.locator('.askcard')).toContainText('read-only');
  await page.locator('.askcard').getByRole('button', { name: 'Agree', exact: true }).click();
  await expect(special.locator('[data-mk-status]')).toContainText('agreed');
  await expect(special.getByRole('button', { name: 'Undo' })).toBeDisabled();
  await expect(special.getByRole('button', { name: 'Redo' })).toBeDisabled();
  // Agreed is read-only for the drafts too; Copy for Jira stays.
  await expect(special.getByRole('button', { name: 'Write acceptance' })).toBeDisabled();
  await expect(special.getByRole('button', { name: 'Write scenario' })).toBeDisabled();
  await expect(special.getByRole('button', { name: 'Copy for Jira' })).toBeEnabled();
  expect(JSON.parse(fs.readFileSync(path.join(dir, 'agreed.json'), 'utf8')).agreed).toBe(true);
  expect(fs.readFileSync(path.join(reg, 'ledger/designc.jsonl'), 'utf8')).toContain('"mockup_agreed"');
  // New draft from this copies it under a new name.
  await special.getByRole('button', { name: 'New draft from this' }).click();
  await page.locator('.askcard input').fill('bordereaux-v2');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(special.getByRole('combobox', { name: 'Mockup' })).toHaveValue('bordereaux-v2');
  await expect(special.getByRole('button', { name: 'Agreed', exact: true })).toBeVisible();
  await special.getByRole('combobox', { name: 'Mockup' }).selectOption('bordereaux');
  // Start change: the form is prefilled, then a review card, then the change exists with the spec on its branch.
  await special.getByRole('button', { name: 'Start change' }).click();
  const form = page.locator('.askcard');
  await expect(form.getByRole('combobox', { name: 'Requirement' })).toHaveValue('QT-1');
  await expect(form.getByRole('textbox', { name: 'Screen name' })).toHaveValue('bordereaux');
  await form.getByRole('button', { name: 'Review' }).click();
  await expect(page.locator('.askcard')).toContainText('added: export2');
  await page.locator('.askcard').getByRole('button', { name: 'Start change', exact: true }).click();
  await page.locator('.askcard input').fill('bordereaux');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('#status button[data-git]')).toHaveText('⎇ change/bordereaux · 1 unit');
  // The status bar shows the change as soon as its branch exists; the spec is committed just after, so wait for that commit.
  const branchSpec = () => JSON.parse(git('show', 'change/bordereaux:ui/specs/bordereaux.json'));
  await expect.poll(() => branchSpec().ticket, { timeout: 20000 }).toBe('QT-1');
  const spec = branchSpec();
  expect(spec.status).toBe('minted');
  expect(git('show', 'change/bordereaux:changes/bordereaux.yaml')).toContain('requirement: QT-1');
  expect(JSON.parse(git('show', 'change/bordereaux:mockups/bordereaux/agreed.json')).change).toBe('bordereaux');
  // The acceptance draft is committed on the change branch at its real place, aimed at the chosen requirement; the draft stays beside the mockup.
  expect(git('show', 'change/bordereaux:acceptance/AC-MK-1.yaml')).toContain('requirement: "QT-1"');
  expect(git('show', 'change/bordereaux:mockups/bordereaux/acceptance/AC-MK-1.yaml')).toContain('requirement: "OLD"');
  expect(git('status', '--porcelain')).toBe('');
  // Back in Mockups the record says which change took it, and Start change is gone.
  await page.getByRole('button', { name: 'Mockups' }).click();
  await expect(special.locator('[data-mk-status]')).toContainText('in change: bordereaux');
  await expect(special.getByRole('button', { name: 'Start change' })).toHaveCount(0);
});

test('a mockup with a component the pack lacks starts a change that carries a planned pack entry', async () => {
  const { execFileSync } = require('child_process');
  const { reg } = copyRegistry('fixtures/ui-project');
  fs.mkdirSync(path.join(reg, 'requirements'));
  fs.writeFileSync(path.join(reg, 'requirements/QT-1.yaml'), 'id: QT-1\ntitle: A reseller can filter bordereaux\nsource: ""\nversion: 1\nelements: []\n');
  const base = JSON.parse(fs.readFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), 'utf8'));
  base.slots['header.actions'].push({ id: 'menu', component: 'ExportMenu', props: { label: 'Export as' }, locator: { role: 'button', name: 'Export as' } });
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'spec.json'), JSON.stringify(base, null, 2));
  const env = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@t' };
  const git = (...a) => execFileSync('git', a, { cwd: reg, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main'); git('config', 'user.name', 'T'); git('config', 'user.email', 't@t');
  git('add', '-A'); git('commit', '-q', '-m', 'the registry');
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await expect(special.locator('#mkFrame')).toBeVisible();
  await special.getByRole('button', { name: 'Agreed', exact: true }).click();
  await expect(page.locator('.askcard')).toContainText('Start change drafts a planned pack entry for ExportMenu');
  await page.locator('.askcard').getByRole('button', { name: 'Agree', exact: true }).click();
  await special.getByRole('button', { name: 'Start change' }).click();
  await page.locator('.askcard').getByRole('button', { name: 'Review' }).click();
  await expect(page.locator('.askcard')).toContainText('Adds 1 planned component: ExportMenu');
  await page.locator('.askcard').getByRole('button', { name: 'Start change', exact: true }).click();
  await page.locator('.askcard input').fill('bordereaux');
  await page.locator('.askcard').getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('#status button[data-git]')).toHaveText('⎇ change/bordereaux · 1 unit');
  // the branch is committed after the status line shows: wait for the file, then read it
  await expect.poll(() => { try { return execFileSync('git', ['show', 'change/bordereaux:ui/pack/components/ExportMenu.json'], { cwd: reg, env, encoding: 'utf8', stdio: 'pipe' }); } catch { return ''; } }).not.toBe('');
  const entry = JSON.parse(git('show', 'change/bordereaux:ui/pack/components/ExportMenu.json'));
  expect([entry.status, entry.category]).toEqual(['planned', 'action']);
  expect(entry.props).toEqual({ label: { type: 'string' } });
  expect(JSON.parse(git('show', 'change/bordereaux:ui/specs/bordereaux.json')).slots['header.actions'].some(p => p.component === 'ExportMenu')).toBe(true);
  expect(() => git('cat-file', '-e', 'main:ui/pack/components/ExportMenu.json')).toThrow();
  await expect.poll(() => git('status', '--porcelain')).toBe('');
});

test('user can select two controls, write acceptance prefilled, find it saved in mockups/, and copy for Jira', async () => {
  const { reg } = copyRegistry('fixtures/ui-registry');
  fs.mkdirSync(path.join(reg, 'requirements'), { recursive: true });
  fs.writeFileSync(path.join(reg, 'requirements/RE-1.yaml'), 'id: RE-1\ntitle: Browse bordereaux\nelements: [Tags Web]\n');
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), path.join(dir, 'spec.json'));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special'), frame = page.frameLocator('#mkFrame');
  await expect(frame.locator('.mk-pl').first()).toBeVisible();
  // The side panel fills async; wait for it so nothing moves between the two clicks.
  await expect(special.locator('#mkSide .mk-drafts')).toContainText('No drafts yet.');
  await special.getByRole('button', { name: 'Select' }).click();
  const pls = frame.locator('.mk-pl[data-role]');
  await pls.nth(0).click();
  await expect(special.locator('#mkSel')).toContainText('1 selected');
  await pls.nth(1).click();
  await expect(special.locator('#mkSel')).toContainText('2 selected');
  await special.getByRole('button', { name: 'Write acceptance' }).click();
  const ask = page.locator('.askcard');
  // Prefilled: the mockup's states and the two selected locators.
  await expect(ask.locator('[data-fkey="ready.given"]')).toHaveValue(/bordereaux screen is in the ready state/);
  await expect(ask.locator('[data-fkey="loc0.name"]')).not.toHaveValue('');
  await expect(ask.locator('[data-fkey="loc1.name"]')).not.toHaveValue('');
  await ask.locator('[data-fkey="id"]').fill('AC-RE1-1');
  await ask.locator('[data-fkey="requirement"]').selectOption('RE-1');
  for (const st of ['ready', 'loading', 'empty', 'error']) await ask.locator(`[data-fkey="${st}.then"]`).fill(`the ${st} view shows`);
  await ask.getByRole('button', { name: 'Write it' }).click();
  const file = path.join(reg, 'mockups/bordereaux/acceptance/AC-RE1-1.yaml');
  await expect.poll(() => fs.existsSync(file)).toBe(true);
  expect(fs.readFileSync(file, 'utf8')).toContain('requirement: "RE-1"');
  // Not in the registry: the gate never sees it.
  expect(fs.existsSync(path.join(reg, 'acceptance/AC-RE1-1.yaml'))).toBe(false);
  await expect(special.locator('#mkSide')).toContainText('AC-RE1-1');
  await special.getByRole('button', { name: 'Copy for Jira' }).click();
  await expect(page.locator('.toast, #toasts').last()).toContainText('Copied the summary of bordereaux');
});

test('revision-aware real preview keeps its child alive across model edits, pauses invalid drafts and reloads explicitly', async () => {
  let loads = 0;
  srv = http.createServer((req, res) => {
    res.setHeader('content-type', 'text/html');
    res.end(`<!doctype html><output id="mount">${++loads}</output><output id="state"></output><output id="intent"></output><script>
      addEventListener('message', e => {
        if (e.source !== parent || e.data?.type !== 'designc-mockup') return;
        const d = e.data;
        document.querySelector('#state').textContent = d.state;
        document.querySelector('#intent').textContent = d.spec.intent;
        if (d.revision !== undefined) parent.postMessage({type:'mockup-rendered',revision:d.revision,state:d.state}, '*');
      });
    </script>`);
  });
  await new Promise(resolve => srv.listen(0, '127.0.0.1', resolve));
  const { reg } = copyRegistry('fixtures/ui-registry');
  const config = path.join(reg, 'designc.json');
  const cfg = JSON.parse(fs.readFileSync(config, 'utf8'));
  cfg.ui = { ...cfg.ui, preview: { url: `http://127.0.0.1:${srv.address().port}/preview.html` } };
  fs.writeFileSync(config, JSON.stringify(cfg));
  const dir = path.join(reg, 'mockups/bordereaux');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'spec.json');
  const base = JSON.parse(fs.readFileSync(path.join(APP, 'fixtures/ui-project/ui/specs/bordereaux.json'), 'utf8'));
  fs.writeFileSync(file, JSON.stringify(base));
  session = await launch(reg);
  const { page } = session;
  await page.getByRole('button', { name: 'Mockups' }).click();
  const special = page.locator('#special');
  await special.getByRole('checkbox', { name: 'Real components' }).check();
  const inner = page.frameLocator('#mkFrame').frameLocator('#mk-real');
  const status = special.locator('#mkPreviewStatus');
  await expect(status).toHaveText(/Model preview r\d+ rendered/);
  const mount = await inner.locator('#mount').textContent();
  const initialStatus = await status.textContent();
  await special.getByRole('combobox', { name: 'State' }).selectOption('empty');
  await expect(inner.locator('#state')).toHaveText('empty');
  await expect(status).not.toHaveText(initialStatus);
  await expect(status).toHaveText(/Model preview r\d+ rendered/);
  await expect(inner.locator('#mount')).toHaveText(mount);
  // External editor write: the existing watcher should send the updated model.
  fs.writeFileSync(file, JSON.stringify({ ...base, intent: 'A new design intent' }));
  await expect(inner.locator('#intent')).toHaveText('A new design intent');
  await expect(status).toHaveText(/Model preview r\d+ rendered/);
  await expect(inner.locator('#mount')).toHaveText(mount);
  fs.writeFileSync(file, '{invalid');
  await expect(status).toHaveText('Invalid draft — preview paused');
  await expect(inner.locator('#intent')).toHaveText('A new design intent');
  fs.writeFileSync(file, JSON.stringify(base));
  await expect(inner.locator('#intent')).toHaveText(base.intent);
  await expect(status).toHaveText(/Model preview r\d+ rendered/);
  await expect(inner.locator('#mount')).toHaveText(mount);
  await special.getByRole('button', { name: 'Reload', exact: true }).click();
  await expect(inner.locator('#mount')).not.toHaveText(mount);
  await expect(status).toHaveText(/Model preview r\d+ rendered/);
});
