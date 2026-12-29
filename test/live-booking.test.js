const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { createHash } = require('node:crypto');
const { modelInput, inputs, snapshot, evaluate, createSession, approvalOf } = require('../demo/live-booking/binding.cjs');

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'binding-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'registry'));
  const model = path.join(root, modelInput);
  const base = fs.readFileSync(path.join(__dirname, '../demo/agent-assurance/workspace.dsl'), 'utf8');
  fs.writeFileSync(model, base);
  fs.copyFileSync(path.join(__dirname, '../demo/agent-assurance/behaviour.json'), path.join(root, 'behaviour.json'));
  fs.mkdirSync(path.join(root, 'agent-assurance'));
  for (const name of inputs.filter(p => p.startsWith('agent-assurance/'))) {
    fs.copyFileSync(path.join(__dirname, '..', name), path.join(root, name));
  }
  return { root, model, base };
}

function passing(root, revision) {
  const { modelRevision, inputHash } = snapshot(root);
  return { status: 'passed', revision, modelRevision, inputHash, modelInput, message: 'Checked' };
}

test('the booking check refuses invalid DSL, unsafe approval and changed harness files', t => {
  const { root, model, base } = fixture(t);
  const first = snapshot(root);
  assert.equal(first.modelRevision, createHash('sha256').update(base).digest('hex'));
  assert.equal(evaluate(first).code, 0);
  fs.writeFileSync(model, base.replace('"human"', '"none"'));
  assert.equal(evaluate(snapshot(root)).code, 11);
  fs.writeFileSync(model, base.replace('assistant -> api', 'assistant -> missing'));
  assert.equal(evaluate(snapshot(root)).code, 10);
  fs.writeFileSync(model, base);
  fs.appendFileSync(path.join(root, 'agent-assurance/guard.cjs'), '\n');
  assert.notEqual(snapshot(root).inputHash, first.inputHash);
  assert.equal(evaluate(snapshot(root)).code, 14);
});

test('apply requires the latest passing bytes, rejects stale browser requests and switches the actual guard once', t => {
  const { root, model, base } = fixture(t);
  let result = passing(root, 1);
  const session = createSession(root, () => result);
  const initial = session.guard();
  assert.equal(session.status().appliedRevision, 0);
  const old = session.status();
  fs.writeFileSync(model, base.replace('"6"', '"3"'));
  assert.equal(session.status().canApply, false);
  assert.equal(session.apply(old), false);
  result = passing(root, 2);
  const updated = session.status();
  assert.equal(updated.canApply, true);
  assert.equal(session.guard(), initial);
  assert.equal(session.apply(old), false);
  assert.equal(session.apply({ ...updated, inputHash: old.inputHash }), false);
  assert.equal(session.apply(updated), true);
  assert.equal(session.status().appliedRevision, 2);
  assert.notEqual(session.guard(), initial);
  assert.equal(session.apply(updated), false);
  const module = { exports: {} };
  vm.runInNewContext(session.guard(), { module });
  const guard = module.exports.createGuard({ policy: () => true });
  for (let i = 0; i < 3; i++) guard.dispatch({ type: 'transition', event: 'unknown' });
  assert.equal(guard.dispatch({ type: 'transition', event: 'plan' }).reason, 'step_budget');
  const active = session.guard();
  result = { ...result, revision: 3, status: 'failed' };
  assert.equal(session.apply(result), false);
  fs.unlinkSync(model);
  assert.equal(session.status().canApply, false);
  assert.equal(session.guard(), active);
});

test('a change during apply or an unavailable session cannot advance the running revision', t => {
  const { root, model, base } = fixture(t);
  const result = passing(root, 1);
  let reads = 0;
  const session = createSession(root, () => {
    if (++reads === 2) fs.writeFileSync(model, base + '\n');
    return result;
  });
  assert.equal(session.apply(result), false);
  assert.equal(session.status().appliedRevision, 0);
  fs.writeFileSync(model, base);
  assert.equal(createSession(root, () => null).apply(result), false);
});

test('a behaviour-only edit invalidates the pass and uses the same file limits as Factory', t => {
  const { root } = fixture(t);
  let check = passing(root, 1);
  const session = createSession(root, () => check);
  const graph = path.join(root, 'behaviour.json');
  fs.appendFileSync(graph, ' '.repeat(1024 * 1024));
  assert.equal(session.apply(check), false);
  const next = passing(root, 2);
  assert.equal(next.modelRevision, check.modelRevision);
  assert.notEqual(next.inputHash, check.inputHash);
  check = next;
  assert.equal(session.apply(next), true);
  fs.truncateSync(graph, 4 * 1024 * 1024 + 1);
  check = { status: 'could_not_run', revision: 3, message: 'File too large' };
  assert.equal(session.status().message, check.message);
  assert.equal(session.apply(next), false);
  assert.equal(session.appliedRevision(), 2);
});

test('the booking journey must still complete: a small step budget or a renamed plan event fails the check', t => {
  const { root, model, base } = fixture(t);
  assert.equal(evaluate(snapshot(root)).code, 0);
  fs.writeFileSync(model, base.replace('"6"', '"2"'));
  assert.equal(evaluate(snapshot(root)).code, 16);
  fs.writeFileSync(model, base);
  const behaviourPath = path.join(root, 'behaviour.json');
  const behaviour = fs.readFileSync(behaviourPath, 'utf8');
  assert.match(behaviour, /"plan"/);
  fs.writeFileSync(behaviourPath, behaviour.replaceAll('"plan"', '"scheme"'));
  assert.notEqual(evaluate(snapshot(root)).code, 0);
});

test('/change refuses a stale or mismatched request before writing, and applies a matching one', async t => {
  const { spawn } = require('node:child_process');
  const http = require('node:http');
  const { root, model } = fixture(t);
  for (const f of ['server.cjs', 'index.html', 'style.css', 'app.js']) {
    fs.copyFileSync(path.join(__dirname, '../demo/live-booking/app', f), path.join(root, f));
  }
  const port = 20000 + Math.floor(Math.random() * 20000);
  const report = path.join(root, 'report.json');
  const row = passing(root, 1);
  fs.writeFileSync(report, JSON.stringify({ runtime: 'ready', owner: process.pid, launcher: process.pid, validation: row }));
  const child = spawn(process.execPath, [path.join(root, 'server.cjs'), path.join(__dirname, '../demo/live-booking/binding.cjs'), report],
    { env: { ...process.env, PORT: String(port) }, stdio: 'ignore' });
  t.after(() => child.kill());
  const call = (method, url, body, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: url, method, headers: {
      Host: `127.0.0.1:${port}`, Origin: `http://127.0.0.1:${port}`, 'X-Demo': 'booking', 'Content-Type': 'application/json', ...headers } },
    res => { let d = ''; res.on('data', c => d += c); res.on('end', () => resolve({ status: res.statusCode, body: d })); });
    req.on('error', reject); req.end(body);
  });
  for (let i = 0; i < 50; i++) { try { await call('GET', '/status'); break; } catch { await new Promise(resolve => setTimeout(resolve, 100)); } }
  const before = fs.readFileSync(model);
  const good = { revision: row.revision, modelRevision: row.modelRevision, inputHash: row.inputHash, from: 'human', approval: 'none' };
  for (const bad of [{ ...good, approval: 'human' }, { ...good, from: 'none' }, { ...good, inputHash: 'x' }, { ...good, revision: 9 }, { ...good, modelRevision: 'x' }, {}]) {
    assert.equal((await call('POST', '/change', JSON.stringify(bad))).status, 409);
    assert.ok(fs.readFileSync(model).equals(before));
  }
  assert.equal((await call('POST', '/change', '')).status, 400);
  assert.equal((await call('POST', '/change', '{}', { 'Content-Type': 'text/plain' })).status, 415);
  assert.ok(fs.readFileSync(model).equals(before));
  const ok = await call('POST', '/change', JSON.stringify(good));
  assert.equal(ok.status, 200);
  assert.equal(JSON.parse(ok.body).approval, 'none');
  assert.notEqual(fs.readFileSync(model).toString(), before.toString());
});

test('approvalOf ignores commented-out rules and refuses an ambiguous target', t => {
  const { base } = fixture(t);
  assert.equal(approvalOf(base).value, 'human');
  const commented = base.replace('    assistant -> api', '    // assistant -> api "Commit booking" "Mock" { properties { "d.tool.effect" "x" "d.approval" "none"\n    assistant -> api');
  assert.equal(approvalOf(commented).value, 'human');
  const block = base.replace('    assistant -> api', '    /* assistant -> api "Commit booking" "Mock" {\n properties {\n "d.approval" "none" } } */\n    assistant -> api');
  const found = approvalOf(block);
  assert.equal(found.value, 'human');
  assert.equal(block.slice(found.offset, found.offset + 5), 'human');
  assert.equal(approvalOf(base + '\n' + base.slice(base.indexOf('    assistant -> api'), base.lastIndexOf('  }\n}'))), null);
});

test('approvalOf needs the exact assistant identifier and a unique target', t => {
  const { base } = fixture(t);
  const prefixed = base.replace('    assistant -> api', '    otherassistant -> api');
  assert.equal(approvalOf(prefixed), null);
  const extra = base.replace('    assistant -> api', '    otherassistant -> api "Commit booking" "Mock" {\n properties {\n "d.approval" "none"\n }\n }\n    assistant -> api');
  assert.equal(approvalOf(extra).value, 'human');
  const twice = base.replace('    assistant -> api', '    assistant -> api "Commit booking" "Mock" {\n properties {\n "d.approval" "none"\n }\n }\n    assistant -> api');
  assert.equal(approvalOf(twice), null);
});

test('the booking page renders the relay message shape with and without a revision', t => {
  const { root } = fixture(t);
  const guardText = evaluate(snapshot(root)).guard;
  const page = fs.readFileSync(path.join(__dirname, '../demo/live-booking/app/app.js'), 'utf8');
  function run(message) {
    const posted = [];
    const els = new Map();
    const el = id => els.get(id) ?? els.set(id, { id, dataset: {}, textContent: '', disabled: false, hidden: false,
      append() {}, replaceChildren() {}, closest: () => ({ hidden: false }) }).get(id);
    const parent = { postMessage: m => posted.push(m) };
    const listeners = [];
    const window = { parent, addEventListener: (_t, f) => listeners.push(f) };
    const module = { exports: {} };
    const sandbox = { module, window, parent, document: { getElementById: el, createElement: () => ({ dataset: {}, append() {} }) } };
    vm.runInNewContext(`${guardText}\nwindow.bookingGuard = module.exports;\n${page}`, sandbox);
    listeners[0]({ source: parent, data: message });
    return { posted, headline: el('headline').textContent };
  }
  const spec = { screen: 'flight', slots: { header: [{ props: { title: 'Flight' } }] } };
  // main's relay (renderer/mockup.js) sends no revision
  const legacy = run({ type: 'designc-mockup', spec, state: 'approved' });
  assert.equal(legacy.headline, 'Flight');
  assert.deepEqual(legacy.posted, []);
  const next = run({ type: 'designc-mockup', spec, state: 'approved', revision: 3 });
  assert.equal(next.headline, 'Flight');
  assert.deepEqual(next.posted.map(m => m.revision), [3]);
  assert.equal(run({ type: 'designc-mockup', spec, state: 'approved', revision: 'x' }).headline, '');
});

test('the sample repo env drops repository-selection variables and its attributes keep modules byte-exact', t => {
  const { withoutGitRepoVars, gitAttributes } = require('../demo/live-booking/binding.cjs');
  const { execFileSync } = require('node:child_process');
  const env = withoutGitRepoVars({ PATH: '/bin', GIT_DIR: '/x', GIT_WORK_TREE: '/x', GIT_INDEX_FILE: '/x', GIT_COMMON_DIR: '/x',
    GIT_OBJECT_DIRECTORY: '/x', GIT_ALTERNATE_OBJECT_DIRECTORIES: '/x', GIT_CONFIG_COUNT: '1', HOME: '/h' });
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'PATH']);
  const { root } = fixture(t);
  fs.writeFileSync(path.join(root, '.gitattributes'), gitAttributes);
  const clean = { ...env, PATH: process.env.PATH, HOME: process.env.HOME, GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...a) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=true', '-c', 'user.name=t', '-c', 'user.email=t@e.invalid', '-c', 'commit.gpgSign=false', ...a], { cwd: root, env: clean });
  git('init', '-q', '--template=', '-b', 'main'); git('add', '-A'); git('commit', '-qm', 'x');
  fs.rmSync(path.join(root, 'agent-assurance/guard.cjs'));
  git('checkout', '--', '.');
  assert.equal(evaluate(snapshot(root)).code, 0);
});

test('the sample repo env also drops attribute, object-format and commit-identity variables', () => {
  const { withoutGitRepoVars } = require('../demo/live-booking/binding.cjs');
  const env = withoutGitRepoVars({ PATH: '/bin', GIT_ATTR_SOURCE: 'x', GIT_ATTR_NOSYSTEM: '1', GIT_DEFAULT_HASH: 'sha256', GIT_DEFAULT_REF_FORMAT: 'reftable',
    GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@e.invalid', GIT_AUTHOR_DATE: 'd', GIT_COMMITTER_NAME: 'c', GIT_COMMITTER_EMAIL: 'c@e.invalid', GIT_COMMITTER_DATE: 'd', GIT_CONFIG_GLOBAL: '/x' });
  assert.deepEqual(Object.keys(env), ['PATH']);
});
