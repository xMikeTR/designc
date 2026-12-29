const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const RI = require('../renderer/requirement-import.js');

const script = path.join(__dirname, '..', 'scripts', 'fetch-jira.py');

const issues = {
  'DEMO-100': { summary: 'Booking edits:  keep\ntraveller changes', description: { type: 'doc', version: 1, content: [{ type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Acceptance' }] }, { type: 'paragraph', content: [{ type: 'text', text: 'SECRET BODY' }, { type: 'hardBreak' }, { type: 'text', text: 'second line' }] }, { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'item one' }] }] }] }] }, updated: '2026-10-01T10:00:00.000+0000',
    issuetype: { name: 'Story' }, labels: ['lbl-alpha', 'lbl-beta'], components: [{ name: 'comp-one' }], priority: { name: 'High' }, assignee: { displayName: 'SECRET PERSON' } },
  'DEMO-101': { summary: 'Escalation status', description: null, updated: '2026-10-02T09:00:00.000+0000',
    issuetype: { name: 'Bug' }, labels: ['lbl-alpha'], components: [] },
};

function serve(seen) {
  const server = http.createServer((req, res) => {
    seen.push({ method: req.method, url: req.url, auth: req.headers.authorization });
    const u = new URL(req.url, 'http://x');
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    const m = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(u.pathname);
    if (m) {
      const f = issues[decodeURIComponent(m[1])];
      return f ? send(200, { key: decodeURIComponent(m[1]), fields: f }) : send(404, { errorMessages: ['SECRET missing'] });
    }
    const keys = Object.keys(issues);
    if (u.pathname === '/rest/api/3/search/jql') {
      const i = Number(u.searchParams.get('nextPageToken') || 0);
      return send(200, { issues: [{ key: keys[i], fields: issues[keys[i]] }], ...(i + 1 < keys.length ? { nextPageToken: String(i + 1) } : { isLast: true }) });
    }
    send(404, {});
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function run(args, env) {
  return new Promise(resolve => {
    const p = spawn('python3', ['-I', script, ...args], { env: { PATH: process.env.PATH, ...env } });
    let out = '';
    p.stdout.on('data', d => { out += d; });
    p.stderr.on('data', d => { out += d; });
    p.on('close', code => resolve({ code, out }));
  });
}

test('an issue is saved as markdown the importer reads, with GET only and a Bearer token, and the report has no issue text', async () => {
  const seen = [];
  const server = await serve(seen);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-')), 'issues');
  const base = `http://127.0.0.1:${server.address().port}`;
  const r = await run([base, out, 'DEMO-100', 'DEMO-999'], { JIRA_TOKEN: 'tok-123' });
  server.close();
  assert.match(r.out, /saved 1, skipped 1/);
  assert.match(r.out, /skipped DEMO-999: HTTP 404/);
  assert.equal(/SECRET|tok-123/.test(r.out), false);
  assert.equal(seen.every(s => s.method === 'GET' && s.auth === 'Bearer tok-123'), true);
  const text = fs.readFileSync(path.join(out, 'DEMO-100.md'), 'utf8');
  assert.match(text, /^## Acceptance$/m);
  assert.match(text, /SECRET BODY\nsecond line/);
  assert.match(text, /^description-format: markdown$/m); // an ADF description was converted to Markdown
  assert.match(text, /^- item one$/m);
  assert.equal(text.split('\n---\n')[1].includes('"type"'), false, 'the ADF json is not copied through');
  const read = RI.read({ name: 'DEMO-100.md', text });
  assert.equal(read.ok, true);
  assert.equal(read.id, 'DEMO-100');
  assert.equal(read.title, 'Booking edits: keep traveller changes');
  assert.equal(read.version, '2026-10-01T10:00:00.000+0000');
  assert.equal(read.source, `${base}/browse/DEMO-100`);
});

test('a JQL query saves every issue it finds, once each, through the v3 search/jql endpoint', async () => {
  {
    const seen = [];
    const server = await serve(seen);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-')), 'issues');
    const r = await run([`http://127.0.0.1:${server.address().port}`, out, 'DEMO-101', '--jql', 'project = DEMO AND component = Bookings'], { JIRA_TOKEN: 't' });
    server.close();
    assert.match(r.out, /saved 2, skipped 0/);
    assert.deepEqual(fs.readdirSync(out).sort(), ['DEMO-100.md', 'DEMO-101.md']);
    assert.equal(RI.read({ name: 'DEMO-101.md', text: fs.readFileSync(path.join(out, 'DEMO-101.md'), 'utf8') }).ok, true);
  }
});

test('--max stops the query and says so', async () => {
  const seen = [];
  const server = await serve(seen);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-')), 'issues');
  const r = await run([`http://127.0.0.1:${server.address().port}`, out, '--jql', 'project = DEMO', '--max', '1'], { JIRA_TOKEN: 't' });
  server.close();
  assert.match(r.out, /saved 1, skipped 1/);
  assert.match(r.out, /stopped at --max 1/);
});

test('basic auth is used when a user variable is set', async () => {
  const seen = [];
  const server = await serve(seen);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-')), 'issues');
  await run([`http://127.0.0.1:${server.address().port}`, out, 'DEMO-101'], { JIRA_TOKEN: 'api', JIRA_USER: 'me@example.com' });
  server.close();
  assert.equal(seen[0].auth, 'Basic ' + Buffer.from('me@example.com:api').toString('base64'));
});

test('refuses a missing token, a plain-http remote host, a bad key and nothing to fetch', async () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-'));
  assert.equal((await run(['https://jira.example.com', d, 'DEMO-1'], {})).code, 2);
  assert.equal((await run(['http://jira.example.com', d, 'DEMO-1'], { JIRA_TOKEN: 't' })).code, 2);
  assert.equal((await run(['https://jira.example.com', d, '../x'], { JIRA_TOKEN: 't' })).code, 2);
  assert.equal((await run(['https://jira.example.com', d], { JIRA_TOKEN: 't' })).code, 2);
});

test('front matter carries a one-line jira block of type, labels, components and priority, and the importer reads it', async () => {
  const seen = [];
  const server = await serve(seen);
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-')), 'issues');
  await run([`http://127.0.0.1:${server.address().port}`, out, 'DEMO-100', 'DEMO-101'], { JIRA_TOKEN: 't' });
  server.close();
  assert.match(seen.find(s => s.url.includes('/issue/DEMO-100')).url, /fields=summary%2Cdescription%2Cupdated%2Cissuetype%2Clabels%2Ccomponents%2Cassignee%2Cpriority/);
  const text = fs.readFileSync(path.join(out, 'DEMO-100.md'), 'utf8');
  assert.equal(text.includes('SECRET PERSON'), false, 'assignee is requested but never written');
  const read = RI.read({ name: 'DEMO-100.md', text });
  assert.deepEqual(read.jira, { type: 'Story', labels: ['lbl-alpha', 'lbl-beta'], components: ['comp-one'], priority: 'High' });
  const bare = RI.read({ name: 'DEMO-101.md', text: fs.readFileSync(path.join(out, 'DEMO-101.md'), 'utf8') });
  assert.deepEqual(bare.jira, { type: 'Bug', labels: ['lbl-alpha'], components: [] });
});

test('--discover lists labels, components and issue types with counts, GET only, and prints no issue text or token', async () => {
  {
    const seen = [];
    const server = await serve(seen);
    const r = await run([`http://127.0.0.1:${server.address().port}`, '--discover', '--jql', 'project = DEMO'], { JIRA_TOKEN: 'tok-9' });
    server.close();
    assert.equal(r.code, 0, r.out);
    assert.match(r.out, /labels:\n\s+lbl-alpha 2\n\s+lbl-beta 1/);
    assert.match(r.out, /components:\n\s+comp-one 1/);
    assert.match(r.out, /issue types:\n\s+Bug 1\n\s+Story 1/);
    assert.equal(/SECRET|tok-9|Booking edits/.test(r.out), false);
    assert.equal(seen.every(s => s.method === 'GET' && !s.url.includes('/issue/')), true);
  }
});

test('fetch-jira never sends the token to another origin after a redirect', async () => {
  const seenB = [];
  const other = http.createServer((req, res) => { seenB.push({ auth: req.headers.authorization, cookie: req.headers.cookie }); res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ key: 'DEMO-1', fields: { summary: 'x', description: null, updated: '2026-10-01T10:00:00.000+0000', issuetype: { name: 'Bug' } } })); });
  await new Promise(resolve => other.listen(0, '127.0.0.1', resolve));
  const seenA = [];
  const first = http.createServer((req, res) => { seenA.push(req.headers.authorization); res.writeHead(302, { location: `http://127.0.0.1:${other.address().port}${req.url}` }); res.end(); });
  await new Promise(resolve => first.listen(0, '127.0.0.1', resolve));
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-redir-'));
  try {
    await run([`http://127.0.0.1:${first.address().port}`, out, 'DEMO-1'], { JIRA_TOKEN: 'fake-token' });
    assert.deepEqual(seenA, ['Bearer fake-token']);                   // the approved origin got it
    assert.ok(seenB.length > 0 && seenB.every(s => s.auth === undefined && s.cookie === undefined));   // the redirect target did not
  } finally { first.close(); other.close(); fs.rmSync(out, { recursive: true, force: true }); }
});
