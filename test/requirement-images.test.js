// Requirement images (mock-ups, screenshots): fetched beside the page, imported as hashed assets, read by agents as pictures,
// and cited by test scenarios and acceptance criteria, whose drafted locators become Playwright assertions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { readPages, importAsset } = require('../paths');
const RI = require('../renderer/requirement-import.js');
const Records = require('../renderer/records.js');
const TS = require('../renderer/test-scenarios.js');
const AD = require('../renderer/acceptance-draft.js');
const Core = require('../renderer/core.js');
const Llm = require('../renderer/llm.js');
const yaml = require('js-yaml');

const APP = path.resolve(__dirname, '..');
// The smallest valid PNG (1x1), and a second one that differs by a byte.
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d6b8f40000000049454e44ae426082', 'hex');
const PNG2 = Buffer.concat([PNG, Buffer.from([0])]);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');

function folder() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'reqimg-'));
  fs.writeFileSync(path.join(d, 'DEMO-1.md'), '---\nid: DEMO-1\ntitle: Quote screen\nversion: 3\n---\n# Quote screen\n\nThe user sees the total premium.\n');
  fs.mkdirSync(path.join(d, 'DEMO-1.assets'));
  fs.writeFileSync(path.join(d, 'DEMO-1.assets', 'mock.png'), PNG);
  fs.writeFileSync(path.join(d, 'DEMO-1.assets', 'notes.txt'), 'not an image');
  fs.writeFileSync(path.join(d, 'DEMO-2.html'), '<title>DEMO-2 No images</title><p>x</p>');
  return d;
}

test('readPages lists a page\'s images (name, sha256, size) from <stem>.assets/, never other files or their data', () => {
  const d = folder();
  fs.symlinkSync(path.join(d, 'DEMO-1.assets', 'mock.png'), path.join(d, 'DEMO-1.assets', 'link.png'));
  const r = readPages(d);
  const p1 = r.pages.find(p => p.name === 'DEMO-1.md'), p2 = r.pages.find(p => p.name === 'DEMO-2.html');
  assert.deepEqual(p1.assets, [{ name: 'mock.png', sha256: sha(PNG), bytes: PNG.length }]);
  assert.equal('assets' in p2, false);
});

test('importAsset reads one image of one page, and nothing outside that page\'s assets folder', () => {
  const d = folder();
  const x = importAsset(d, 'DEMO-1.md', 'mock.png');
  assert.equal(x.mime, 'image/png');
  assert.equal(Buffer.from(x.data, 'base64').equals(PNG), true);
  assert.equal(x.sha256, sha(PNG));
  for (const [page, name] of [['DEMO-1.md', 'notes.txt'], ['DEMO-1.md', '../DEMO-1.md'], ['DEMO-1.md', 'missing.png'], ['../DEMO-1.md', 'mock.png'], ['sub/DEMO-1.md', 'mock.png'], ['DEMO-1.assets', 'mock.png']])
    assert.equal(importAsset(d, page, name), null, `${page} ${name}`);
});

test('import: images join the version, so a changed mock-up makes the requirement changed; the file lists them', () => {
  const d = folder();
  const first = RI.plan(readPages(d).pages);
  const it = first.items.find(i => i.id === 'DEMO-1');
  assert.match(it.version, /^3\+img-[0-9a-f]{8}$/);
  assert.deepEqual(it.images, ['mock.png']);
  assert.equal(first.items.find(i => i.id.startsWith('DEMO-2')).version.includes('+img-'), false, 'a page with no images keeps its version');
  const file = RI.toYaml(it);
  assert.match(file, /^images: \["mock.png"\]$/m);
  assert.deepEqual(Records.validate('requirement', yaml.load(file)), []);
  // Same page text and version, new picture: changed.
  const existing = [{ id: 'DEMO-1', version: it.version }];
  assert.equal(RI.plan(readPages(d).pages, { existing }).items.find(i => i.id === 'DEMO-1').status, 'unchanged');
  fs.writeFileSync(path.join(d, 'DEMO-1.assets', 'mock.png'), PNG2);
  assert.equal(RI.plan(readPages(d).pages, { existing }).items.find(i => i.id === 'DEMO-1').status, 'changed');
  assert.deepEqual(Records.validate('requirement', { id: 'x', title: 't', images: [3] }), ['images: a list of image file names (from the page\'s .assets folder)']);
});

test('test scenarios: a case may come from an image region instead of a quote, checked against the page\'s images', () => {
  const req = { id: 'DEMO-1' };
  const built = TS.build(req, [{ title: 'Total shown', image: { file: 'mock.png', region: 'summary panel, top right' }, given: ['a quote'], when: ['the user opens it'], then: ['the total premium is shown'] }],
    { by: 'grill', needQuote: true, dump: yaml.dump });
  assert.equal(built.error, undefined);
  const f = built.files[0];
  assert.deepEqual(f.rec.source_image, { file: 'mock.png', region: 'summary panel, top right' });
  assert.equal('source' in f.rec, false);
  assert.deepEqual(yaml.load(f.text).source_image, f.rec.source_image);
  assert.deepEqual(Records.validate('test_scenario', yaml.load(f.text)), []);
  // A flat case with only an image has nothing a second extraction could be matched on: refused, with what to do instead.
  assert.deepEqual(TS.mintProblems(f.rec, { pageText: 'x', pageImages: ['mock.png'] }).map(p => p.reason), ['image_case_not_structured']);
  assert.deepEqual(TS.mintProblems({ ...f.rec, source: 'x' }, { pageText: 'x', pageImages: ['mock.png'] }), [], 'with a quote too, a flat case is fine');
  assert.deepEqual(TS.mintProblems(f.rec, { pageText: 'x', pageImages: ['other.png'] }).map(p => p.reason), ['image_not_in_page', 'image_case_not_structured']);
  assert.deepEqual(TS.mintProblems(f.rec, { pageText: 'x', pageImages: [] }).map(p => p.reason), ['image_not_in_page', 'image_case_not_structured']);
  // Neither a quote nor an image is still refused.
  assert.match(TS.build(req, [{ title: 'x', given: ['a'], when: ['b'], then: ['c'] }], { by: 'grill', needQuote: true, dump: yaml.dump }).error, /quote the sentence .* or name the image/);
  assert.deepEqual(Records.validate('test_scenario', { id: 'a', requirement: 'r', title: 't', given: ['a'], when: ['b'], then: ['c'], source_image: { file: 'm.png' } }),
    ['source_image: {file, region}: one of the requirement\'s images and what in it the case comes from']);
});

test('second pass: image-only cases are matched by image, screen and controls; controls one run alone reads become a question', () => {
  const img = { file: 'mock.png', region: 'toolbar' };
  const tag = { click: { role: 'button', name: 'Tag orders' } }, match = { fill: { role: 'textbox', name: 'Match' }, value: 'A-' }, apply = { click: { role: 'button', name: 'Apply' } };
  const rec = (id, steps, extra = {}) => ({ id, requirement: 'ORD-1', title: 't', source_image: { ...img }, screen: 'orders', steps, by: 'grill', status: 'minted', ...extra });
  const a = { run: 'a', scenarios: [rec('ORD-1-ts-01', [tag, match, apply])] };
  assert.equal(TS.imageKey(a.scenarios[0]), 'image mock.png, screen orders, controls button "Apply", button "Tag orders", textbox "Match"');
  // Same controls in another order and a different region wording: the same case.
  const same = { run: 'b', scenarios: [rec('x', [match, tag, apply], { source_image: { file: 'mock.png', region: 'the bar above the list' } })] };
  const d0 = TS.diffRuns(a, same, { pageText: 'Orders can be tagged.' });
  assert.deepEqual(d0.filter(d => d.sentence.startsWith('image ')).map(d => d.fields), [['steps']], 'steps in another order still differ as steps');
  const sameOrder = { run: 'b', scenarios: [rec('x', [tag, match, apply], { source_image: { file: 'mock.png', region: 'the bar above the list' } })] };
  assert.deepEqual(TS.diffRuns(a, sameOrder, { pageText: 'Orders can be tagged.' }), []);
  assert.equal(TS.diffRuns(a, sameOrder, { pageText: 'Orders can be tagged.' }).compared, 1);
  // Run b reads a control run a did not see: two keys, each with one side empty, so two questions, routed to the right side.
  const other = { run: 'b', scenarios: [rec('x', [tag, { fill: { role: 'textbox', name: 'Tag name' }, value: 'vip' }, apply])] };
  const d = TS.diffRuns(a, other, { pageText: 'Orders can be tagged.' });
  assert.equal(d.length, 2);
  assert.ok(d.every(x => /^Variance: only one of two extractions read a case from image mock\.png, screen orders/.test(x.question)), d.map(x => x.question).join('\n'));
  assert.deepEqual(d.map(x => [x.targets.a, x.targets.b]).sort(), [[['ORD-1-ts-01'], []], [[], [0]]].sort());
  // Quoted cases are unaffected: a case with a quote is keyed by its sentence, never by its image.
  const quoted = { run: 'a', scenarios: [rec('q', [tag], { source: 'Orders can be tagged.' })] };
  assert.deepEqual(TS.diffRuns(quoted, { run: 'b', scenarios: [rec('q2', [tag], { source: 'Orders can be tagged.' })] }, { pageText: 'Orders can be tagged.' }), []);
  // varianceWrites puts each question on the earlier file or the new case, as for sentences.
  const w = TS.varianceWrites(d, [{ path: 'test-scenarios/ORD-1-ts-01.yaml', rec: a.scenarios[0] }], [{ title: 't', image: img, screen: 'orders', steps: other.scenarios[0].steps }]);
  assert.equal(w.updates.length, 1);
  assert.equal(w.mint.length, 1);
  assert.match(w.mint[0].questions[0], /only one of two extractions/);
});

test('acceptance drafts: locators from the image become Playwright assertions, and the gate accepts the file', () => {
  const roles = Core.LOCATOR_ROLES;
  const locs = AD.locators({ total: { role: 'heading', name: 'Total premium' }, accept: { role: 'button', name: 'Accept quote' } });
  const cases = [{ state: 'ready', given: 'a priced quote', then: 'the total and the accept button show', uses: ['total', 'accept'], image: { file: 'mock.png', region: 'summary panel' } }];
  assert.deepEqual(AD.problems({ locators: locs, cases, roles, images: ['mock.png'] }), []);
  const text = `id: AC-1\nrequirement: DEMO-1\nelement: "Shop/Portal"\nstates: [ready]\n${AD.locatorsYaml(locs)}\ncases:\n${cases.map(c => `  - state: ${c.state}\n    given: ${JSON.stringify(c.given)}\n    then: ${JSON.stringify(c.then)}${AD.caseExtras(c)}`).join('\n')}\n`;
  const a = { ...yaml.load(text), _text: text };
  assert.deepEqual(a.locators.total, { role: 'heading', name: 'Total premium' });
  const model = Core.parse('workspace {\n model {\n  shop = softwareSystem "Shop" {\n   portal = container "Portal" {\n    tags "UI"\n   }\n  }\n }\n}\n');
  const { files } = Core.acceptanceSpecs({ model, criteria: [a] });
  const spec = files.find(f => f.path.endsWith('AC-1.spec.ts')).text;
  assert.match(spec, /await expect\(page\.getByRole\("heading", \{ name: "Total premium" \}\)\)\.toBeVisible\(\);/);
  assert.match(spec, /await expect\(page\.getByRole\("button", \{ name: "Accept quote" \}\)\)\.toBeVisible\(\);/);
  const clauses = Core.acceptanceClauses({ model, acceptance: [a], requirements: [{ id: 'DEMO-1' }] });
  assert.equal(clauses.some(c => /locator|uses/.test(c.text)), false, JSON.stringify(clauses));
  // Refusals: a bad role, an empty name, an undeclared use, an image the page does not have.
  const bad = AD.problems({ locators: { x: { role: 'buton', name: '' } }, cases: [{ state: 'ready', uses: ['y'], image: { file: 'z.png', region: 'r' } }], roles, images: ['mock.png'] });
  assert.equal(bad.length, 4);
  assert.match(AD.problems({ locators: { '9x': { role: 'button', name: 'A' } }, cases: [], roles })[0], /must start with a letter/);
  assert.equal(AD.locatorsYaml({}), 'locators: {}');
});

test('the Anthropic request carries the pictures after the tool results; the text-only provider says they were not sent', () => {
  const msgs = [{ role: 'user', content: 'go' }, { role: 'assistant', content: null, tool_calls: [{ id: 't1', function: { name: 'read_import_page', arguments: '{}' } }] },
    { role: 'tool', tool_call_id: 't1', content: 'page text' },
    { role: 'user', content: [{ type: 'text', text: 'pictures' }, { type: 'image_url', image_url: { url: `data:image/png;base64,${PNG.toString('base64')}` } }, { type: 'image_url', image_url: { url: 'https://evil.example/x.png' } }] }];
  const b = Llm.toAnthropic(msgs, []);
  assert.equal(b.messages.length, 3, 'the pictures join the tool-result turn');
  assert.deepEqual(b.messages[2].content.map(x => x.type), ['tool_result', 'text', 'image'], 'a remote URL is never passed on');
  assert.equal(b.messages[2].content[2].source.media_type, 'image/png');
  const p = Llm.toPrompt(msgs, []);
  assert.match(p.prompt, /one picture not sent: the claude-code provider passes text only/);
});

// ---- fetch scripts
function run(script, args, env) {
  return new Promise(resolve => {
    const p = spawn('python3', ['-I', path.join(APP, 'scripts', script), ...args], { env: { PATH: process.env.PATH, ...env } });
    let out = ''; p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
    p.on('close', code => resolve({ code, out }));
  });
}
const listen = handler => new Promise(r => { const s = http.createServer(handler); s.listen(0, '127.0.0.1', () => r(s)); });

test('fetch-confluence saves the images a page shows into <id>.assets/, only from the base host, and the importer finds them', async () => {
  const seen = [];
  const other = await listen((req, res) => { seen.push({ other: true, url: req.url, auth: req.headers.authorization }); res.end(PNG); });
  const server = await listen((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization, method: req.method });
    const json = o => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/rest/api/content/200/child/attachment')) return json({ results: [
      { title: 'mock up.png', _links: { download: '/download/attachments/200/mock%20up.png?version=1' } },
      { title: 'far.png', _links: { download: `http://127.0.0.1:${other.address().port}/far.png` } },
      { title: 'spec.pdf', _links: { download: '/download/attachments/200/spec.pdf' } },
      { title: 'unused.png', _links: { download: '/download/attachments/200/unused.png' } }] });
    if (req.url.startsWith('/rest/api/content/200')) return json({ id: '200', title: 'DEMO-200 Quote page', version: { number: 4 },
      body: { storage: { value: '<p>Quote.</p><ac:image><ri:attachment ri:filename="mock up.png" /></ac:image><ac:image><ri:attachment ri:filename="far.png"/></ac:image><ac:image><ri:attachment ri:filename="spec.pdf"/></ac:image>' } } });
    if (req.url.startsWith('/download/attachments/200/')) { res.setHeader('content-type', 'image/png'); return res.end(PNG); }
    res.statusCode = 404; res.end('{}');
  });
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'conf-')), 'pages');
  const r = await run('fetch-confluence.py', [`http://127.0.0.1:${server.address().port}`, out, '200'], { CONFLUENCE_TOKEN: 'tok-9' });
  server.close(); other.close();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /images saved 1, skipped 2/);
  assert.match(r.out, /image skipped 200\/far\.png: on another host/);
  assert.match(r.out, /image skipped 200\/spec\.pdf: not a png/);
  assert.equal(/tok-9/.test(r.out), false);
  assert.equal(seen.some(s => s.other), false, 'nothing is requested from another host');
  assert.equal(seen.some(s => s.url.includes('unused.png')), false, 'only images the page shows');
  assert.ok(seen.filter(s => !s.other).every(s => s.method === 'GET' && s.auth === 'Bearer tok-9'));
  assert.deepEqual(fs.readdirSync(path.join(out, '200.assets')), ['mock up.png']);
  const page = readPages(out).pages[0];
  assert.deepEqual(page.assets.map(a => a.name), ['mock up.png']);
  assert.deepEqual(RI.read(page).images, ['mock up.png']);
  const none = await run('fetch-confluence.py', ['http://127.0.0.1:1', path.join(out, 'x'), '200', '--no-images'], { CONFLUENCE_TOKEN: 't' });
  assert.doesNotMatch(none.out, /images saved/);
});

test('fetch-jira saves image attachments into <KEY>.assets/ and lists them under ## Images', async () => {
  const seen = [];
  const server = await listen((req, res) => {
    seen.push(req.url);
    const base = `http://127.0.0.1:${server.address().port}`;
    if (req.url.startsWith('/rest/api/3/issue/DEMO-300')) {
      res.setHeader('content-type', 'application/json');
      return res.end(JSON.stringify({ key: 'DEMO-300', fields: { summary: 'Quote screen', updated: '2026-11-30T10:00:00.000+0000', description: 'plain',
        attachment: [
          { filename: 'screen.png', mimeType: 'image/png', size: PNG.length, content: `${base}/secure/attachment/1/screen.png`, created: '1' },
          { filename: 'big.png', mimeType: 'image/png', size: 9e6, content: `${base}/secure/attachment/2/big.png`, created: '2' },
          { filename: 'log.txt', mimeType: 'text/plain', size: 3, content: `${base}/secure/attachment/3/log.txt`, created: '3' }] } }));
    }
    if (req.url.startsWith('/secure/attachment/1/')) return res.end(PNG);
    res.statusCode = 404; res.end('{}');
  });
  const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jira-')), 'issues');
  const r = await run('fetch-jira.py', [`http://127.0.0.1:${server.address().port}`, out, 'DEMO-300'], { JIRA_TOKEN: 't' });
  server.close();
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /saved 1, skipped 0/);
  assert.match(r.out, /images saved 1, skipped 1/);
  assert.match(r.out, /image skipped DEMO-300\/big\.png: larger than 5 MB/);
  assert.equal(seen.some(u => u.includes('big.png') || u.includes('log.txt')), false);
  assert.ok(seen.some(u => u.includes('fields=') && u.includes('attachment')));
  const text = fs.readFileSync(path.join(out, 'DEMO-300.md'), 'utf8');
  assert.match(text, /## Images\n\n- screen\.png\n$/);
  assert.deepEqual(readPages(out).pages[0].assets.map(a => a.name), ['screen.png']);
});

// ---- MCP: pictures from the app go back as image content
test('designc-mcp passes a reader\'s pictures back as MCP image content, and drops anything that is not an image', async () => {
  const srv = await listen((req, res) => {
    let b = ''; req.on('data', c => (b += c)); req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify(req.url === '/tools/list' ? { tools: [] } : { text: 'page', isError: false,
        images: [{ data: PNG.toString('base64'), mimeType: 'image/png' }, { data: 'x', mimeType: 'text/html' }] }));
    });
  });
  const reqs = [{ id: 1, method: 'tools/call', params: { name: 'read_import_page', arguments: { requirement_id: 'DEMO-1' } } }];
  const r = await new Promise((resolve, reject) => {
    const e = { ...process.env, DESIGNC_MCP_URL: `http://127.0.0.1:${srv.address().port}`, DESIGNC_MCP_TOKEN: 't' };
    const p = spawn(process.execPath, [path.join(APP, 'designc-mcp.js')], { env: e, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = ''; p.stdout.on('data', d => { out += d; if (out.includes('\n')) p.stdin.end(); });
    const timer = setTimeout(() => { p.kill(); reject(new Error('timeout ' + out)); }, 15000);
    p.on('close', () => { clearTimeout(timer); resolve(JSON.parse(out.split('\n')[0])); });
    p.stdin.write(reqs.map(x => JSON.stringify({ jsonrpc: '2.0', ...x })).join('\n') + '\n');
  });
  srv.close();
  assert.deepEqual(r.result.content.map(c => c.type), ['text', 'image']);
  assert.equal(r.result.content[1].mimeType, 'image/png');
});
