// Registry writes are atomic: a reader polling a file while the app rewrites it sees the old text or the new text, never an
// empty or half-written file. Before writeAtomic, `writeFile(..., 'w')` truncated first, and a poll in that moment read ""
// (the flaky "Cannot read properties of undefined (reading 'status')" in the structured test scenario journey).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeAtomic, isTempWrite } = require('../paths');

const A = `id: S-1\nstatus: minted\n${'# padding so a write takes more than one chunk\n'.repeat(4000)}`;
const B = A.replace('status: minted', 'status: bound');

// Rewrites the file `n` times while reading it as often as the event loop allows; returns every distinct text read.
async function race(write, n = 300) {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-')), 'S-1.yaml');
  fs.writeFileSync(f, A);
  const seen = new Set();
  let done = false;
  const reader = (async () => { while (!done) { try { seen.add(await fs.promises.readFile(f, 'utf8')); } catch { seen.add('<missing>'); } } })();
  for (let i = 0; i < n; i++) await write(f, i % 2 ? A : B);
  done = true; await reader;
  return { seen, dir: path.dirname(f) };
}

test('writeAtomic: a concurrent reader only ever sees a whole old or whole new file, and no temp file is left', async () => {
  const { seen, dir } = await race((f, t) => writeAtomic(f, t));
  for (const t of seen) assert.ok(t === A || t === B, `read a partial file (${t.length} chars)`);
  assert.deepEqual(fs.readdirSync(dir), ['S-1.yaml']);
});

test('the old in-place write is the race this fixes (shown, not required: the timing is the OS\'s)', async t => {
  const { seen } = await race((f, x) => fs.promises.writeFile(f, x, { encoding: 'utf8', flag: 'w' }));
  const partial = [...seen].filter(x => x !== A && x !== B);
  if (!partial.length) t.diagnostic('this run did not hit the race with an in-place write');
  else t.diagnostic(`an in-place write was read partially ${partial.length} time(s), e.g. ${partial[0].length} chars`);
});

test('writeAtomic: a failed write leaves the target as it was and removes its temp file', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atomic-'));
  const target = path.join(dir, 'a-folder');
  fs.mkdirSync(target); // renaming a file over a directory fails
  await assert.rejects(writeAtomic(target, 'x'));
  assert.deepEqual(fs.readdirSync(dir), ['a-folder']);
});

test('isTempWrite names only writeAtomic\'s temp files, so the folder watcher skips them', () => {
  assert.equal(isTempWrite('decisions/D-1.yaml.designc-0123456789ab.tmp'), true);
  for (const p of ['decisions/D-1.yaml', 'notes.tmp', 'x.designc-123.tmp', 'decisions/D-1.yaml.designc-0123456789ab.tmp.bak']) assert.equal(isTempWrite(p), false, p);
});

test('main.js writes registry files through writeAtomic (frozen handover files stay exclusive) and its watcher skips temp files', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const h = src.slice(src.indexOf("handle('fs:write'"), src.indexOf("handle('fs:write'") + 700);
  assert.match(h, /if \(frozen\) await fsp\.writeFile\(abs, text, \{ encoding: 'utf8', flag: 'wx' \}\); else await writeAtomic\(abs, text\);/);
  assert.match(src, /SKIP\.has\(s\)\) \|\| isTempWrite\(rel\)\) return;/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'acp.js'), 'utf8'), /await writeAtomic\(file, p\.content\);/);
});
