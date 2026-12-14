// Set up, UI pack: the registries key for a UI pack folder. Rows, validation, merge, the path written (also win32), and
// what counts as a pack folder. Pure and file-system only; no window.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Setup = require('../renderer/setup.js');
const { relativeFolder, uiPackProblem } = require('../paths.js');

const draft = (rows, others = []) => ({ uiPacks: { rows, others } });
const row = (key, p, orig, origPath) => ({ key, path: p, orig: !!orig, origPath: origPath || '' });

test('uiPackRows: shows every listed pack with its key, else one empty row named ui-pack', () => {
  const reg = { dom: '../dom', a: '../a', b: '../b', n: 3 };
  const got = Setup.uiPackRows(reg, ['a', 'b']);
  assert.deepEqual(got.rows.map(r => [r.key, r.path, r.orig]), [['a', '../a', true], ['b', '../b', true]]);
  assert.deepEqual(got.others, ['dom', 'n']);
  assert.deepEqual(Setup.uiPackRows({ dom: '../d' }, []).rows, [{ key: 'ui-pack', path: '', orig: false, origPath: '' }]);
  assert.equal(Setup.uiPackRows(undefined, []).rows[0].key, 'ui-pack');
  assert.equal(Setup.uiPackRows({ 'ui-pack': '../x' }, []).rows[0].key, 'ui-pack-2', 'a free name when ui-pack is another registry');
});

test('validate: a name is needed, well formed, unique and not another registry', () => {
  assert.deepEqual(Setup.validate(draft([row('ui-pack', '../p')])), []);
  assert.deepEqual(Setup.validate(draft([row('ui-pack', '')])), [], 'no folder, nothing to judge');
  assert.match(Setup.validate(draft([row('', '../p')]))[0].msg, /short name/);
  assert.match(Setup.validate(draft([row('a b', '../p')]))[0].msg, /letters, digits/);
  const used = Setup.validate(draft([row('dom', '../p')], ['dom']));
  assert.equal(used[0].field, 'uipacks.0.key'); assert.match(used[0].msg, /already the name of a different registry/);
  assert.match(Setup.validate(draft([row('a', '../1', true, '../1'), row('a', '../2')]))[0].msg, /Two UI packs/);
});

test('merge: sets only its key, keeps every other registry and every other key, in order', () => {
  const cur = { model: 'm.dsl', tags: ['x'], registries: { dom: '../dom', z: { odd: 1 } } };
  const out = Setup.merge(cur, draft([row('ui-pack', '../my-ui-pack')], ['dom', 'z']));
  assert.deepEqual(out.registries, { dom: '../dom', z: { odd: 1 }, 'ui-pack': '../my-ui-pack' });
  assert.deepEqual({ ...out, registries: 0 }, { ...cur, registries: 0 });
  assert.deepEqual(cur.registries, { dom: '../dom', z: { odd: 1 } }, 'the input is not changed');
  assert.equal(Setup.merge({ model: 'm' }, draft([row('ui-pack', '../p')])).registries['ui-pack'], '../p');
});

test('merge: changing an existing pack path writes the new one; unchanged is left byte for byte', () => {
  const cur = { registries: { 'acme-ui': '..\\old', dom: '../dom' } };
  assert.deepEqual(Setup.merge(cur, draft([row('acme-ui', '..\\old', true, '..\\old')])).registries, cur.registries, 'unchanged: not rewritten');
  assert.deepEqual(Setup.merge(cur, draft([row('acme-ui', '../new', true, '..\\old')])).registries, { 'acme-ui': '../new', dom: '../dom' });
  assert.equal(Setup.merge({}, draft([row('p', 'D:\\packs\\ui')])).registries.p, 'D:/packs/ui', 'forward slashes always');
});

test('merge: clearing the field removes only that key, and registries when it is then empty', () => {
  assert.deepEqual(Setup.merge({ registries: { dom: '../d', ui: '../u' } }, draft([row('ui', '', true, '../u')])).registries, { dom: '../d' });
  const only = Setup.merge({ model: 'm', registries: { ui: '../u' } }, draft([row('ui', '  ', true, '../u')]));
  assert.deepEqual(only, { model: 'm' });
  assert.deepEqual(Setup.merge({ registries: {} }, draft([row('ui-pack', '')])), { registries: {} }, 'nothing touched, nothing changed');
  assert.deepEqual(Setup.merge({ model: 'm' }, draft([row('ui-pack', '')])), { model: 'm' }, 'no empty registries is added');
});

test('merge: several listed packs are all kept; a registries that is not an object is left alone', () => {
  const cur = { registries: { a: '../a', b: '../b' } };
  const rows = [row('a', '../a', true, '../a'), row('b', '', true, '../b')];
  assert.deepEqual(Setup.merge(cur, draft(rows)).registries, { a: '../a' });
  assert.deepEqual(Setup.merge({ registries: ['x'] }, draft([row('ui-pack', '../p')])).registries, ['x']);
  assert.deepEqual(Setup.merge(cur, {}).registries, cur.registries, 'a draft without uiPacks (another kind) leaves it');
});

test('relativeFolder: relative with forward slashes on posix and win32; absolute only with no relative path', () => {
  assert.equal(relativeFolder('/home/m/proj', '/home/m/my-ui-pack', 'posix'), '../my-ui-pack');
  assert.equal(relativeFolder('/home/m/proj', '/home/m/proj/packs/ui', 'posix'), 'packs/ui');
  assert.equal(relativeFolder('/home/m/proj', '/home/m/proj', 'posix'), '.');
  assert.equal(relativeFolder('C:\\work\\proj', 'C:\\work\\my-ui-pack', 'win32'), '../my-ui-pack');
  assert.equal(relativeFolder('C:\\work\\proj', 'C:\\work\\proj\\packs\\ui', 'win32'), 'packs/ui');
  assert.equal(relativeFolder('C:\\work\\proj', 'c:\\WORK\\my-ui-pack', 'win32'), '../my-ui-pack', 'drive letter and case as Windows sees them');
  assert.equal(relativeFolder('C:\\work\\proj', 'D:\\packs\\ui-pack', 'win32'), 'D:/packs/ui-pack', 'another drive keeps the absolute path, with forward slashes');
  assert.ok(!relativeFolder('C:\\work\\proj', 'D:\\a\\b', 'win32').includes('\\'));
});

test('uiPackProblem: ui/components, ui/templates or kind ui are packs; the inner ui folder and others are named', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uipack-'));
  const mk = p => fs.mkdirSync(path.join(dir, p), { recursive: true });
  try {
    mk('a/ui/components'); mk('b/ui/templates'); mk('c'); mk('d/other');
    fs.writeFileSync(path.join(dir, 'c/designc.json'), '{"kind":"ui"}');
    fs.writeFileSync(path.join(dir, 'd/designc.json'), '{"kind":"design"}');
    for (const ok of ['a', 'b', 'c']) assert.equal(uiPackProblem(path.join(dir, ok)), null, ok);
    assert.match(uiPackProblem(path.join(dir, 'a/ui')), /parent folder/);
    assert.match(uiPackProblem(path.join(dir, 'd')), /not a UI pack/);
    assert.match(uiPackProblem(path.join(dir, 'missing')), /does not exist/);
    assert.equal(fs.readdirSync(path.join(dir, 'a')).join(), 'ui', 'nothing was written');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('uiPackKeys: a broken registry shows only when it is the latest pin or named ui-pack', () => {
  const reg = { 'ui-pack': '../gone', acme: '../acme-gone', study: '../s', ok: '../ok', n: 3 };
  const problems = { 'ui-pack': 'missing', acme: 'missing', study: 'not a pack', ok: null };
  assert.deepEqual(Setup.uiPackKeys(reg, problems, null), ['ui-pack', 'ok']);
  assert.deepEqual(Setup.uiPackKeys(reg, problems, 'acme'), ['ui-pack', 'acme', 'ok']);
  assert.deepEqual(Setup.uiPackKeys(undefined, {}, null), []);
  const rows = Setup.uiPackRows(reg, Setup.uiPackKeys(reg, problems, 'acme'), problems).rows;
  assert.deepEqual(rows.map(r => [r.key, r.problem]), [['ui-pack', 'missing'], ['acme', 'missing'], ['ok', '']]);
  assert.deepEqual(Setup.uiPackRows(reg, [], problems).rows.map(r => r.key), ['ui-pack-2'], 'no row, so a free name');
});
