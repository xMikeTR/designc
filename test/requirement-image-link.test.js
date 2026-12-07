// Linking images the person already keeps (requirements/<Module>/*.png, loose files in the import folder) to a requirement page:
// the read-only candidate scan, the pre-tick matching, and the copy that validates every source and target.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { imageCandidates, linkImages, readPages } = require('../paths');
const RI = require('../renderer/requirement-import.js');
const yaml = require('js-yaml');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d6b8f40000000049454e44ae426082', 'hex');

function registry() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'imglink-'));
  fs.mkdirSync(path.join(root, 'pages'));
  fs.mkdirSync(path.join(root, 'requirements/Billing/deep'), { recursive: true });
  fs.writeFileSync(path.join(root, 'pages/Billing-Invoices.html'), '<title>Billing invoices</title><p>x</p>');
  fs.writeFileSync(path.join(root, 'requirements/Billing/mock.png'), PNG);
  fs.writeFileSync(path.join(root, 'requirements/Billing/deep/two.PNG'), PNG);
  fs.writeFileSync(path.join(root, 'requirements/Billing/notes.txt'), 'no');
  return { root, pages: path.join(root, 'pages') };
}
const rels = r => r.candidates.map(c => `${c.src}:${c.rel}`);

test('the scan finds images at any depth under requirements/ and loose in the import folder, skipping .assets and non-images', () => {
  const { root, pages } = registry();
  fs.writeFileSync(path.join(pages, 'loose.png'), PNG);
  fs.mkdirSync(path.join(pages, 'sub'));
  fs.writeFileSync(path.join(pages, 'sub/s.jpg'), PNG);
  fs.mkdirSync(path.join(pages, 'Billing-Invoices.assets'));
  fs.writeFileSync(path.join(pages, 'Billing-Invoices.assets/linked.png'), PNG);
  const r = imageCandidates(root, pages);
  assert.deepEqual(rels(r).sort(), ['import:loose.png', 'import:sub/s.jpg', 'registry:Billing/deep/two.PNG', 'registry:Billing/mock.png']);
  assert.equal(r.capped, false);
});

test('the scan never follows a symlink, skips oversize files and bad names, and is capped', () => {
  const { root, pages } = registry();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  fs.writeFileSync(path.join(outside, 'secret.png'), PNG);
  fs.symlinkSync(outside, path.join(root, 'requirements/linkdir'));
  fs.symlinkSync(path.join(outside, 'secret.png'), path.join(root, 'requirements/Billing/link.png'));
  fs.writeFileSync(path.join(root, 'requirements/Billing/big.png'), Buffer.alloc(5 * 1024 * 1024 + 1));
  fs.writeFileSync(path.join(root, 'requirements/Billing/.hidden.png'), PNG);
  fs.writeFileSync(path.join(root, 'requirements/Billing/bad$name.png'), PNG);
  assert.deepEqual(rels(imageCandidates(root, pages)).sort(), ['registry:Billing/deep/two.PNG', 'registry:Billing/mock.png']);
  for (let i = 0; i < 210; i++) fs.writeFileSync(path.join(root, `requirements/many-${i}.png`), PNG);
  const r = imageCandidates(root, pages);
  assert.equal(r.candidates.length, 200);
  assert.equal(r.capped, true);
});

test('the scan of an import folder that holds requirements/ does not list those images twice', () => {
  const { root } = registry();
  const r = imageCandidates(root, root);
  assert.equal(r.candidates.filter(c => c.src === 'import').length, 0);
  assert.equal(r.candidates.filter(c => c.src === 'registry').length, 2);
});

test('imageMatches pre-ticks by folder name or requirement id, whole words, any case', () => {
  const m = (rel, o) => RI.imageMatches(rel, o);
  assert.equal(m('Billing/mock.png', { stem: 'Billing-Invoices.html', id: 'BILL-1' }), true);
  assert.equal(m('billing/deep/mock.png', { stem: 'BILLING-Invoices.md' }), true);
  assert.equal(m('Billing/mock.png', { stem: 'Billing.html' }), true);
  assert.equal(m('Bill/mock.png', { stem: 'Billing-Invoices.html' }), false, 'a folder that is only a prefix of a word does not match');
  assert.equal(m('Orders/mock.png', { stem: 'Billing-Invoices.html' }), false);
  assert.equal(m('x/demo-1-quote.png', { stem: 'Other.html', id: 'DEMO-1' }), true);
  assert.equal(m('x/DEMO-12.png', { stem: 'Other.html', id: 'DEMO-1' }), false);
  assert.equal(m('mock.png', { stem: 'Billing-Invoices.html' }), false);
});

test('linkImages copies from requirements/ and the import folder into <stem>.assets/ and leaves the originals', () => {
  const { root, pages } = registry();
  fs.writeFileSync(path.join(pages, 'loose.png'), PNG);
  const r = linkImages(root, pages, 'Billing-Invoices.html', [{ src: 'registry', rel: 'Billing/mock.png' }, { src: 'registry', rel: 'Billing/deep/two.PNG' }, { src: 'import', rel: 'loose.png' }]);
  assert.deepEqual(r.copied.map(c => c.name), ['mock.png', 'two.PNG', 'loose.png']);
  assert.deepEqual(r.skipped, []);
  for (const n of ['mock.png', 'two.PNG', 'loose.png']) assert.equal(fs.readFileSync(path.join(pages, 'Billing-Invoices.assets', n)).equals(PNG), true);
  assert.equal(fs.existsSync(path.join(root, 'requirements/Billing/mock.png')), true);
  assert.equal(fs.existsSync(path.join(pages, 'loose.png')), true);
  assert.deepEqual(readPages(pages).pages[0].assets.map(a => a.name).sort(), ['loose.png', 'mock.png', 'two.PNG']);
});

test('linkImages refuses traversal, absolute paths, backslashes, non-images and unknown sources, and copies nothing for them', () => {
  const { root, pages } = registry();
  fs.writeFileSync(path.join(root, 'secret.png'), PNG);
  const bad = ['../secret.png', 'Billing/../../secret.png', '/etc/passwd.png', path.join(root, 'secret.png'), 'Billing\\mock.png', 'Billing/notes.txt', '', 'Billing//mock.png', './Billing/mock.png'];
  const r = linkImages(root, pages, 'Billing-Invoices.html', [...bad.map(rel => ({ src: 'registry', rel })), { src: 'elsewhere', rel: 'Billing/mock.png' }, { rel: 'Billing/mock.png' }, null, { src: 'import', rel: '../requirements/Billing/mock.png' }]);
  assert.deepEqual(r.copied, []);
  assert.equal(r.skipped.length, bad.length + 4);
  assert.equal(fs.existsSync(path.join(pages, 'Billing-Invoices.assets')), false);
});

test('linkImages refuses a bad page name and a page that is not there', () => {
  const { root, pages } = registry();
  const it = [{ src: 'registry', rel: 'Billing/mock.png' }];
  for (const page of ['../x.html', 'a/b.html', '.hidden.md', 'notes.txt', 'Missing.html', '', null]) assert.ok(linkImages(root, pages, page, it).error, String(page));
  assert.ok(linkImages(root, pages, 'Billing-Invoices.html', 'nope').error);
  fs.symlinkSync(path.join(pages, 'Billing-Invoices.html'), path.join(pages, 'Linked.html'));
  assert.ok(linkImages(root, pages, 'Linked.html', it).error);
});

test('linkImages skips a symlink in the path or as the file, and refuses a symlinked .assets folder', () => {
  const { root, pages } = registry();
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'outside-'));
  fs.writeFileSync(path.join(outside, 'secret.png'), PNG);
  fs.symlinkSync(path.join(outside, 'secret.png'), path.join(root, 'requirements/Billing/link.png'));
  fs.symlinkSync(outside, path.join(root, 'requirements/Out'));
  const r = linkImages(root, pages, 'Billing-Invoices.html', [{ src: 'registry', rel: 'Billing/link.png' }, { src: 'registry', rel: 'Out/secret.png' }]);
  assert.deepEqual(r.copied, []);
  assert.equal(r.skipped.length, 2);
  fs.symlinkSync(outside, path.join(pages, 'Billing-Invoices.assets'));
  assert.ok(linkImages(root, pages, 'Billing-Invoices.html', [{ src: 'registry', rel: 'Billing/mock.png' }]).error);
  assert.equal(fs.existsSync(path.join(outside, 'mock.png')), false);
});

test('linkImages never overwrites: a name clash is skipped and said, and the existing file is untouched', () => {
  const { root, pages } = registry();
  fs.mkdirSync(path.join(pages, 'Billing-Invoices.assets'));
  fs.writeFileSync(path.join(pages, 'Billing-Invoices.assets/mock.png'), 'mine');
  fs.writeFileSync(path.join(root, 'requirements/Billing/mock2.png'), PNG);
  fs.writeFileSync(path.join(root, 'requirements/Billing/deep/mock2.png'), PNG);
  const r = linkImages(root, pages, 'Billing-Invoices.html', [{ src: 'registry', rel: 'Billing/mock.png' }, { src: 'registry', rel: 'Billing/mock2.png' }, { src: 'registry', rel: 'Billing/deep/mock2.png' }]);
  assert.deepEqual(r.copied.map(c => c.name), ['mock2.png']);
  assert.equal(r.skipped.length, 2);
  assert.match(r.skipped[0].reason, /already there/);
  assert.equal(fs.readFileSync(path.join(pages, 'Billing-Invoices.assets/mock.png'), 'utf8'), 'mine');
});

test('linkImages refuses an image over 5 MB and takes at most 20 per page, counting those already there', () => {
  const { root, pages } = registry();
  fs.writeFileSync(path.join(root, 'requirements/Billing/big.png'), Buffer.alloc(5 * 1024 * 1024 + 1));
  const r1 = linkImages(root, pages, 'Billing-Invoices.html', [{ src: 'registry', rel: 'Billing/big.png' }]);
  assert.deepEqual(r1.copied, []); assert.equal(r1.skipped.length, 1);
  for (let i = 0; i < 25; i++) fs.writeFileSync(path.join(root, `requirements/Billing/n${String(i).padStart(2, '0')}.png`), PNG);
  const items = Array.from({ length: 25 }, (_, i) => ({ src: 'registry', rel: `Billing/n${String(i).padStart(2, '0')}.png` }));
  const r2 = linkImages(root, pages, 'Billing-Invoices.html', items);
  assert.equal(r2.copied.length, 20); assert.equal(r2.skipped.length, 5);
  assert.match(r2.skipped[0].reason, /at most 20/);
  const r3 = linkImages(root, pages, 'Billing-Invoices.html', [{ src: 'registry', rel: 'Billing/mock.png' }]);
  assert.deepEqual(r3.copied, []);
});

test('linkImages takes files picked in a dialog ({abs}) under the same rules', () => {
  const { root, pages } = registry();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'picked-'));
  fs.writeFileSync(path.join(dir, 'p.webp'), PNG); fs.writeFileSync(path.join(dir, 't.txt'), 'x');
  fs.symlinkSync(path.join(dir, 'p.webp'), path.join(dir, 'l.webp'));
  const r = linkImages(root, pages, 'Billing-Invoices.html', [{ abs: path.join(dir, 'p.webp') }, { abs: path.join(dir, 't.txt') }, { abs: path.join(dir, 'l.webp') }, { abs: 'relative.png' }]);
  assert.deepEqual(r.copied.map(c => c.name), ['p.webp']);
  assert.equal(r.skipped.length, 3);
  assert.equal(fs.existsSync(path.join(dir, 'p.webp')), true);
});

test('setImages records the images and the version that folds them in, keeps every other line, and stays valid YAML', () => {
  const text = 'id: BILL-1\ntitle: Invoices # keep\nsource: "x"\nversion: 3\nelements: ["A"]\nrisk: high\n';
  const out = RI.setImages(text, ['mock.png', 'two.PNG'], '3+img-abcd1234');
  assert.deepEqual(yaml.load(out), { id: 'BILL-1', title: 'Invoices', source: 'x', version: '3+img-abcd1234', elements: ['A'], risk: 'high', images: ['mock.png', 'two.PNG'] });
  assert.match(out, /title: Invoices # keep\n/);
  const again = RI.setImages(out, ['mock.png'], '3+img-11111111');
  assert.deepEqual(yaml.load(again).images, ['mock.png']);
  assert.equal(again.match(/^images:/gm).length, 1);
  const block = RI.setImages('id: A\nversion: 1\nimages:\n  - a.png\n  - b.png\nelements: []\n', ['c.png'], '1+img-22222222');
  assert.deepEqual(yaml.load(block), { id: 'A', version: '1+img-22222222', images: ['c.png'], elements: [] });
  assert.equal(RI.setImages('id: A\nelements: []\n', ['a.png'], '1'), null);
  assert.equal(RI.setImages(text, 'a.png', '1'), null);
});
