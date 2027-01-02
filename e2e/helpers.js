// Launches designc on a fresh copy of a registry, with its own user data folder
// (trustAllFolders, so no native trust dialog) and never the user's state.json.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { _electron: electron } = require('@playwright/test');
const { makeAgentShim, attempts, isolatedEnv } = require('./agent-shim');

const APP = path.resolve(__dirname, '..');
const made = [];
const shims = [];

function scratch(prefix = 'designc-e2e-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  made.push(dir);
  return dir;
}

// Removes every folder this test made. Call after closing the app.
// It throws if a started app tried to start a real agent (e2e/agent-shim.js).
function cleanup() {
  const tried = shims.splice(0).flatMap(attempts);
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  if (tried.length) throw new Error(`e2e tried to start a real agent: ${tried.join('; ')}`);
}

// Copies `registry` (relative to the app) into a scratch folder outside any git repo.
// `codebase: true` also copies sample-codebase as the sibling designc.json names; a string copies that folder
// (relative to the app) as the sibling `designc-<basename>` instead.
// `siblings` are more app folders copied beside the registry as `designc-<basename>` (a references repo, say).
function copyRegistry(registry, { codebase = false, siblings = [] } = {}) {
  const dir = scratch();
  const reg = path.join(dir, 'registry');
  fs.cpSync(path.join(APP, registry), reg, { recursive: true });
  // L6b: a frozen item needs a code area on every in-scope container; the parity fixture is shared with unit tests, so it is given one here.
  if (registry === 'fixtures/parity-registry') {
    const f = path.join(reg, 'model/workspace.dsl'), t = fs.readFileSync(f, 'utf8');
    fs.writeFileSync(f, t.replace('api = container "Bookings API" "Prices a booking" "ASP.NET Core"\n', 'api = container "Bookings API" "Prices a booking" "ASP.NET Core" {\n        properties {\n          "d.code" "src/**"\n          "d.risk" "low"\n        }\n      }\n'));
  }
  for (const s of siblings) fs.cpSync(path.join(APP, s), path.join(dir, `designc-${path.basename(s)}`), { recursive: true });
  if (typeof codebase === 'string') {
    fs.cpSync(path.join(APP, codebase), path.join(dir, `designc-${path.basename(codebase)}`), { recursive: true });
  } else if (codebase) {
    fs.cpSync(path.join(APP, 'sample-codebase'), path.join(dir, 'designc-sample-codebase'), {
      recursive: true,
      filter: src => !/[\\/](bin|obj)$/.test(src),
    });
  }
  return { dir, reg };
}

// A stand-in `az` for send off: logs every call (one JSON argv per line in az.log) and answers like a signed-in az with the azure-devops
// extension. It also answers Connect telemetry: `version`, `account show` (a subscription name; its ids are fakes the page must never show) and
// `monitor app-insights component show` (two components, each with a fake instrumentationKey and connectionString that designc must never show; FAKE_AZ_SECRETS).
// `repos pr list` is empty until `repos pr create` has run once, so a second send off finds the PR and updates it.
// Returns {bin, log, remote}: bin goes on PATH; `remote` is the Azure DevOps url the registry's origin should read as.
const FAKE_AZ_REMOTE = 'https://dev.azure.com/org/proj/_git/registry';
const FAKE_AZ_SECRETS = ['fake-ikey-9f3a1c', 'fake-conn-7d2b40', 'fake-sub-id-0001', 'fake-tenant-id-0002', 'fake-primary-key-5e1a', 'fake-secondary-key-8c3d'];
const FAKE_AZ_APPS = [
  { name: 'pricing-ai', resourceGroup: 'rg-pricing', appId: '00000000-0000-4000-8000-000000000001', instrumentationKey: FAKE_AZ_SECRETS[0], connectionString: `InstrumentationKey=${FAKE_AZ_SECRETS[0]};IngestionEndpoint=https://${FAKE_AZ_SECRETS[1]}.invalid/`, location: 'westeurope' },
  { name: 'claims-ai', id: '/subscriptions/fake-sub-id-0001/resourceGroups/rg-claims/providers/microsoft.insights/components/claims-ai', appId: '00000000-0000-4000-8000-000000000002', instrumentationKey: FAKE_AZ_SECRETS[0], connectionString: FAKE_AZ_SECRETS[1] },
];
// `az monitor log-analytics workspace list` items: customerId is the GUID the gateway query takes; the shared keys must never reach designc's page or designc.json
const FAKE_AZ_WORKSPACES = [
  { name: 'apim-logs', resourceGroup: 'rg-gateway', customerId: '00000000-0000-4000-8000-0000000000a1', location: 'westeurope', primarySharedKey: FAKE_AZ_SECRETS[4], secondarySharedKey: FAKE_AZ_SECRETS[5], sharedKeys: { primarySharedKey: FAKE_AZ_SECRETS[4] } },
  { name: 'other-logs', id: '/subscriptions/fake-sub-id-0001/resourceGroups/rg-other/providers/Microsoft.OperationalInsights/workspaces/other-logs', customerId: '00000000-0000-4000-8000-0000000000a2', primarySharedKey: FAKE_AZ_SECRETS[4] },
];
const FAKE_AZ_GATEWAY = [0, 1, 2].map(i => ({ TimeGenerated: `2026-09-01T08:0${i}:00Z`, ApiId: 'quotes-api', OperationId: 'get-quote', CorrelationId: `op-000${i}`, ResponseCode: 200, BackendResponseCode: 200, TotalTime: 150 + i, BackendTime: 135, IsRequestSuccess: true }));
function makeFakeAz() {
  const bin = scratch('designc-e2e-az-'), log = path.join(bin, 'az.log'), made1 = path.join(bin, 'pr-created');
  const body = `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const say = v => { console.log(typeof v === 'string' ? v : JSON.stringify(v)); };
const pr = [{ pullRequestId: 42, repository: { webUrl: ${JSON.stringify(FAKE_AZ_REMOTE)} } }];
if (a[0] === '--version') say('azure-cli 2.0');
else if (a[0] === 'version') say({ 'azure-cli': '2.61.0', 'azure-cli-core': '2.61.0', extensions: {} });
else if (a[0] === 'account') say({ id: ${JSON.stringify(FAKE_AZ_SECRETS[2])}, tenantId: ${JSON.stringify(FAKE_AZ_SECRETS[3])}, name: 'Acme Test Subscription', user: { name: 'me@acme.test', type: 'user' } });
else if (a[0] === 'monitor' && a[1] === 'app-insights' && a[2] === 'component' && a[3] === 'show') say(${JSON.stringify(FAKE_AZ_APPS)});
else if (a[0] === 'monitor' && a[1] === 'log-analytics' && a[2] === 'workspace' && a[3] === 'list') say(${JSON.stringify(FAKE_AZ_WORKSPACES)});
else if (a[0] === 'monitor' && a[1] === 'log-analytics' && a[2] === 'query') say(${JSON.stringify(FAKE_AZ_GATEWAY)});
else if (a[0] === 'extension') say([{ name: 'azure-devops' }]);
else if (a[1] === 'pr' && a[2] === 'list') say(fs.existsSync(${JSON.stringify(made1)}) ? pr : []);
else if (a[1] === 'pr' && a[2] === 'create') { fs.writeFileSync(${JSON.stringify(made1)}, '1'); say(pr[0]); }
else { console.error('fake az: unexpected ' + a.join(' ')); process.exit(2); }
`;
  fs.writeFileSync(path.join(bin, 'az'), body, { mode: 0o755 });
  return { bin, log, remote: FAKE_AZ_REMOTE, secrets: FAKE_AZ_SECRETS, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []) };
}

// A stand-in `snow` for Connect telemetry and the live pull: logs every call (one JSON argv per line in snow.log) and answers `--version`, `connection list`
// (two connections, "work" the default, each with a parameters field holding a fake masked password, which designc must never show), `connection test` and `sql`
// (synthetic QUERY_HISTORY rows for PRICING_WH, enough days for a measured value). Returns {bin, log, calls}: bin goes on PATH (launch `snow`).
function makeFakeSnow() {
  const bin = scratch('designc-e2e-snow-'), log = path.join(bin, 'snow.log');
  const rows = [];
  for (let d = 1; d <= 12; d++) for (let i = 0; i < 6; i++) {
    const ms = 900 + ((d * 37 + i * 211) % 1700);
    rows.push({ QUERY_ID: `q-${d}-${i}`, QUERY_TYPE: 'SELECT', WAREHOUSE_NAME: 'PRICING_WH', WAREHOUSE_SIZE: 'X-Small', QUERY_TAG: 'pricing-api', START_TIME: new Date(Date.UTC(2026, 8, 1 + d, 8 + i, 15 * i)).toISOString().slice(0, 19).replace('T', ' '),
      TOTAL_ELAPSED_TIME: ms + 120, EXECUTION_TIME: ms, COMPILATION_TIME: 40, QUEUED_PROVISIONING_TIME: 80, EXECUTION_STATUS: 'SUCCESS' });
  }
  const body = `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const say = v => { console.log(typeof v === 'string' ? v : JSON.stringify(v)); };
const P = { account: 'acme-test', user: 'analyst', password: '****' };
if (a[0] === '--version') say('Snowflake CLI version: 3.0.0');
else if (a[0] === 'connection' && a[1] === 'list') say([{ connection_name: 'work', parameters: P, is_default: true }, { connection_name: 'home', parameters: P, is_default: false }]);
else if (a[0] === 'connection' && a[1] === 'test') say([['Connection name', a[a.indexOf('-c') + 1]], ['Status', 'OK'], ['Account', 'acme-test'], ['User', 'analyst'], ['Role', 'ANALYST'], ['Database', 'DEMO'], ['Warehouse', 'PRICING_WH']].map(([key, value]) => ({ key, value })));
else if (a[0] === 'sql') say(${JSON.stringify(rows)});
else { console.error('fake snow: unexpected ' + a.join(' ')); process.exit(2); }
`;
  fs.writeFileSync(path.join(bin, 'snow'), body, { mode: 0o755 });
  return { bin, log, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []) };
}

// A stand-in `newrelic` for Connect telemetry: logs every call (one JSON argv per line in newrelic.log), answers `version`, `nerdgraph query` (two accounts, under data)
// and `nrql query` (a few synthetic spans). `profile` is never expected: it exits 2 so a test sees the call in the log. Returns {bin, log, calls}.
function makeFakeNewrelic() {
  const bin = scratch('designc-e2e-nr-'), log = path.join(bin, 'newrelic.log');
  const spans = [0, 1, 2].map(i => ({ id: `s${i}`, 'trace.id': 't1', 'parent.id': i ? 's0' : null, timestamp: 1789000000000 + i * 1000, 'duration.ms': 20 + i * 5, name: `op${i}`, 'service.name': 'pricing-api' }));
  const body = `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const say = v => { console.log(typeof v === 'string' ? v : JSON.stringify(v)); };
if (a[0] === 'version') say('newrelic version 0.98.12');
else if (a[0] === 'nerdgraph' && a[1] === 'query') say({ data: { actor: { accounts: [{ id: 1234567, name: 'Acme Prod' }, { id: 7654321, name: 'Acme Test' }] } } });
else if (a[0] === 'nrql' && a[1] === 'query') say(${JSON.stringify(spans)});
else { console.error('fake newrelic: unexpected ' + a.join(' ')); process.exit(2); }
`;
  fs.writeFileSync(path.join(bin, 'newrelic'), body, { mode: 0o755 });
  return { bin, log, calls: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []) };
}

// A stand-in `gh` for approve on PR: one PR whose state lives in a JSON file the test edits (head, state, comments, autoMerge) while the app runs.
// Every call is logged (one JSON argv per line); `pr comment` appends to the PR's comments, which is how a test sees what was posted.
const FAKE_GH_REMOTE = 'https://github.com/acme/registry.git';
const FAKE_GH_PR = 'https://github.com/acme/registry/pull/7';
function makeFakeGh(head) {
  const bin = scratch('designc-e2e-gh-'), log = path.join(bin, 'gh.log'), stateFile = path.join(bin, 'pr.json');
  const state = { number: 7, title: 'Registry change orders', url: FAKE_GH_PR, state: 'OPEN', headRefOid: head, autoMergeRequest: null, comments: [] };
  fs.writeFileSync(stateFile, JSON.stringify(state));
  const body = `#!${process.execPath}
const fs = require('fs'); const a = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(a) + '\\n');
const st = () => JSON.parse(fs.readFileSync(${JSON.stringify(stateFile)}, 'utf8'));
if (a[0] === '--version') console.log('gh version 2.0');
else if (a[0] === 'auth') console.log('Logged in to github.com');
else if (a[0] === 'api' && a[1] === 'user') console.log('reviewer');
else if (a[0] === 'pr' && a[1] === 'view') console.log(JSON.stringify(st()));
else if (a[0] === 'pr' && a[1] === 'comment') { const s = st(); if (s.failComment) { console.error(s.failComment); process.exit(1); } s.comments.push({ author: { login: 'reviewer' }, body: a[a.indexOf('--body') + 1] }); fs.writeFileSync(${JSON.stringify(stateFile)}, JSON.stringify(s)); console.log('ok'); }
else { console.error('fake gh: unexpected ' + a.join(' ')); process.exit(2); }
`;
  fs.writeFileSync(path.join(bin, 'gh'), body, { mode: 0o755 });
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
  return { bin, log, remote: FAKE_GH_REMOTE, pr: FAKE_GH_PR, calls, set: patch => fs.writeFileSync(stateFile, JSON.stringify({ ...JSON.parse(fs.readFileSync(stateFile, 'utf8')), ...patch })),
    posted: () => JSON.parse(fs.readFileSync(stateFile, 'utf8')).comments.map(c => c.body) };
}

// `ready(page)` gives the locator that says the folder is loaded; by default the status bar's gate
// (a study notebook has no model, so no gate).
// `userData` reuses a profile from an earlier launch (a restart); by default each launch gets a fresh one.
async function launch(reg, { ready = page => page.getByRole('button', { name: /^Gate: / }), userData: keep, az, gh, snow, newrelic, env: extraEnv = {} } = {}) {
  const userData = keep || scratch('designc-e2e-ud-');
  if (!keep) fs.writeFileSync(path.join(userData, 'state.json'), JSON.stringify({ trustAllFolders: true }));
  let realNpx = ''; try { realNpx = execFileSync('which', ['npx'], { encoding: 'utf8' }).trim(); } catch {}
  const shim = makeAgentShim(scratch('designc-e2e-shim-'), { realNpx });
  shims.push(shim.log);
  const app = await electron.launch({
    args: [APP, `--user-data-dir=${userData}`, '--no-sandbox', '--disable-gpu', ...(process.env.DESIGNC_SCALE ? [`--force-device-scale-factor=${process.env.DESIGNC_SCALE}`] : []), reg], // DESIGNC_SCALE=2 for a sharp screenshot
    cwd: APP,
    // The code scan is on after Extract by default: no journey may reach a real scanner on the machine running the tests.
    // A journey that wants scanners passes `env` with fake ones.
    env: { ...isolatedEnv(process.env, [az && az.bin, gh && gh.bin, snow && snow.bin, newrelic && newrelic.bin, shim.bin].filter(Boolean).join(path.delimiter)), DESIGNC_E2E: '1',
      DESIGNC_GITLEAKS: path.join(userData, 'no-gitleaks'), DESIGNC_OSV_SCANNER: path.join(userData, 'no-osv-scanner'), DESIGNC_SEMGREP: path.join(userData, 'no-semgrep'), ...extraEnv },
  });
  const page = await app.firstWindow();
  page.on('dialog', d => d.accept());
  await page.waitForLoadState('domcontentloaded');
  await ready(page).waitFor({ timeout: 30000 });
  const visible = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().filter(w => w.isVisible()).length);
  if (visible) throw new Error(`e2e must not show a window, but ${visible} BrowserWindow(s) are visible`);
  guardClose(app);
  return { app, page, userData };
}

// An Electron main process under heavy load can stall while quitting. A test that already passed must not then sit in
// afterEach for the whole test timeout, so close() is bounded: after CLOSE_MS the stall is reported on stderr (with what the
// process was doing) and the process is killed. Every such incident is printed as E2E-FORCED-CLOSE, so it is counted, not hidden.
const CLOSE_MS = 20000;
function guardClose(app) {
  const close = app.close.bind(app), proc = app.process();
  app.close = async () => {
    const timer = setTimeout(async () => {
      let alive = 'no answer';
      try { alive = await Promise.race([app.evaluate(() => 'answers'), new Promise(r => setTimeout(() => r('no answer'), 3000))]); } catch (e) { alive = 'error: ' + e.message.split('\n')[0]; }
      let tree = '';
      try { tree = execFileSync('ps', ['-o', 'pid,stat,wchan:20,etimes,args', '--ppid', String(proc.pid), '-p', String(proc.pid)], { encoding: 'utf8' }).split('\n').map(l => l.slice(0, 110)).join('\n'); } catch {}
      process.stderr.write(`E2E-FORCED-CLOSE: app.close() still running after ${CLOSE_MS}ms, main process ${proc.pid}; inspector: ${alive}\n${tree}\n`);
      try { proc.kill('SIGKILL'); } catch {}
    }, CLOSE_MS);
    try { await close(); } finally { clearTimeout(timer); }
  };
}

const readLedger = (reg, file) => {
  const p = path.join(reg, 'ledger', file);
  return fs.existsSync(p) ? fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
};

module.exports = { APP, copyRegistry, launch, makeFakeAz, makeFakeGh, makeFakeSnow, makeFakeNewrelic, readLedger, cleanup };
