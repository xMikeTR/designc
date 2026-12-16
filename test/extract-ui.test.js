const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { extract } = require('../extract/index.js');
const ui = require('../extract/ui.js');
const roles = require('../extract/ui-roles.js');

const FIX = path.join(__dirname, '..', 'fixtures', 'ui-app');
const UI = { tsconfig: { codebase: 'tsconfig.json' }, screens: { tags: { codebase: ['src/pages/Tags/**'] }, 'legacy-tags': { codebase: 'src/legacy/OldTags.jsx' } } };
const EXAMPLE = path.join(__dirname, '..', 'docs', 'ui-graph.example.json');

// A scratch repo holding one file, scanned as one screen.
function one(src, file = 'src/Page.tsx', extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  fs.mkdirSync(path.join(dir, path.dirname(file)), { recursive: true });
  fs.writeFileSync(path.join(dir, file), src);
  try { return ui.build({ repo: dir, files: [file], ui: { screens: { s: { codebase: [file] } }, ...extra } }); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
// A scratch repo of several files; `roots` (patterns) are the screen, every other file is reachable only by import.
function many(files, roots) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  for (const [f, src] of Object.entries(files)) { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), src); }
  try { return ui.build({ repo: dir, files: Object.keys(files), ui: { screens: { s: { codebase: roots } } } }); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const ctl = (src, i = 0) => one(`export const P = () => (<div>${src}</div>);`).controls[i];

test('facts.ui of the fixture matches the pinned example (docs/ui-graph.example.json)', async () => {
  const r = await extract(FIX, { ui: UI });
  assert.ok(!r.error, r.error);
  if (process.env.WRITE_EXAMPLE) fs.writeFileSync(EXAMPLE, JSON.stringify(r.facts.ui, null, 2) + '\n');
  assert.deepEqual(r.facts.ui, JSON.parse(fs.readFileSync(EXAMPLE, 'utf8')));
});

test('no ui.screens means no ui key in facts', async () => {
  const r = await extract(FIX, {});
  assert.equal(r.facts.ui, undefined);
});

test('native roles: button, link only with href, input types, select, textarea; hidden is not a control', () => {
  const r = one(`export const P = () => (<form>
    <button>Go</button><a href="/x">X</a><a>plain</a><input type="number" aria-label="N" /><input type="range" aria-label="R" />
    <select multiple aria-label="M"><option>a</option></select><select aria-label="One" /><textarea aria-label="T" />
    <input type="hidden" /><input list="l" aria-label="L" /><input type="radio" aria-label="Rad" /></form>);`);
  assert.deepEqual(r.controls.map(c => [c.tag, c.role, c.basis]), [
    ['button', 'button', 'native'], ['a', 'link', 'native'], ['input', 'spinbutton', 'native'], ['input', 'slider', 'native'],
    ['select', 'listbox', 'native'], ['select', 'combobox', 'native'], ['textarea', 'textbox', 'native'], ['input', 'combobox', 'native'], ['input', 'radio', 'native'],
  ]);
});

test('aria: a literal widget role makes any element a control; presentation does not; a non-literal role is unresolved', () => {
  const r = one(`const r = 'tab'; export const P = () => (<div><span role="tab">One</span><div role="presentation">x</div><button role={r}>B</button></div>);`);
  assert.deepEqual(r.controls.map(c => [c.tag, c.role, c.basis, c.name]), [['span', 'tab', 'aria', 'One'], ['button', null, null, null]]);
  assert.match(r.unresolved[0].what, /role is not a literal/);
});

test('a non-literal input type and a type with no implicit role give role null and an unresolved entry, never a guess', () => {
  const r = one(`export const P = ({ k }) => (<div><input type={k} aria-label="A" /><input type="date" aria-label="D" /></div>);`);
  assert.deepEqual(r.controls.map(c => c.role), [null, null]);
  assert.deepEqual(r.unresolved.map(u => u.what.replace(/.*: /, '')), ['input type is not a literal', 'input type "date" has no implicit role']);
  assert.equal(r.unresolved[0].screen, 's');
});

test('names: label wrapping, label htmlFor, aria-labelledby in the same file, nested text', () => {
  assert.equal(ctl('<label>Email <input type="email" /></label>').name, 'Email');
  assert.equal(ctl('<label htmlFor="q">Query</label><input id="q" />').name, 'Query');
  assert.equal(ctl('<h2 id="h">Orders</h2><button aria-labelledby="h">x</button>').name, 'Orders');
  assert.equal(ctl('<button><span>Save</span> all</button>').name, 'Save all');
  assert.deepEqual(ctl('<button aria-labelledby="nope">x</button>').names[0], { from: 'aria-labelledby', value: null, ref: 'nope' });
});

test('names: the first source present decides; an expression or t() there leaves the name null', () => {
  assert.equal(ctl('<button aria-label="Close">X</button>').name, 'Close');
  const e = one('export const P = ({ n }) => (<button aria-label={`Edit ${n}`}>Edit</button>);').controls[0];
  assert.equal(e.name, null);
  assert.deepEqual(e.names[0], { from: 'aria-label', value: null, expr: '`Edit ${n}`' });
  const t = one(`export const P = () => (<button title="Tip">{t('a.b')}</button>);`).controls[0];
  assert.equal(t.name, null);
  assert.deepEqual(t.names, [{ from: 't()', value: 'a.b' }, { from: 'title', value: 'Tip' }]);
  assert.equal(ctl('<input placeholder="Find" />').name, 'Find');
  assert.equal(ctl('<input type="submit" value="Send" />').name, 'Send');
  assert.equal(ctl('<input type="image" alt="Go" />').name, 'Go');
});

test('component: the nearest capitalised function, arrow or class; else the module named after the file', () => {
  const r = one(`function helper() { return <button>H</button>; }
export default function () { return <button>D</button>; }
class Old extends React.Component { render() { const x = () => <a href="/">A</a>; return x(); } }`, 'src/Orders/index.jsx');
  assert.deepEqual(r.controls.map(c => c.component), ['src/Orders/index.jsx#Orders', 'src/Orders/index.jsx#Orders', 'src/Orders/index.jsx#Old']);
});

test('screens: a pattern that matches nothing, a rejected pattern, an outside tsconfig and an unknown repo key are unresolved', () => {
  const r = ui.build({ repo: FIX, files: ['src/pages/Tags/TagsPage.tsx'], ui: { tsconfig: { codebase: '../x.json' }, screens: { a: { codebase: ['nowhere/**', '/abs/**'], legacy: ['x'] } } } });
  assert.deepEqual(r.screens, [{ name: 'a', roots: [], components: [], followed: [] }]);
  const what = r.unresolved.map(u => u.what);
  assert.ok(what.some(w => /outside the codebase/.test(w)));
  assert.ok(what.some(w => /"nowhere\/\*\*" matches no source file/.test(w)));
  assert.ok(what.some(w => /"\/abs\/\*\*" is rejected/.test(w)));
  assert.ok(what.some(w => /ui.screens.a.legacy: "legacy" is not a designc.json references key/.test(w)));
});

test('screens: a references key is read only when that repo is extracted; out.repo names it; screens without the key are left out', () => {
  const cfg = { tsconfig: { legacy: 'tsconfig.json' }, screens: { a: { codebase: ['src/pages/Tags/TagsPage.tsx'], legacy: ['src/legacy/OldTags.jsx'] }, b: { codebase: ['src/pages/Tags/TagRow.tsx'] } } };
  const files = ['src/pages/Tags/TagsPage.tsx', 'src/pages/Tags/TagRow.tsx', 'src/legacy/OldTags.jsx'];
  const code = ui.build({ repo: FIX, files, ui: cfg, keys: ['legacy'] });
  assert.equal(code.repo, 'codebase');
  assert.deepEqual(code.screens.map(s => [s.name, s.roots]), [['a', ['src/pages/Tags/TagsPage.tsx']], ['b', ['src/pages/Tags/TagRow.tsx']]]);
  assert.ok(!code.unresolved.some(u => /legacy/.test(u.what)));
  const legacy = ui.build({ repo: FIX, files, ui: cfg, key: 'legacy', keys: ['legacy'] });
  assert.equal(legacy.repo, 'legacy');
  assert.deepEqual(legacy.screens.map(s => [s.name, s.roots]), [['a', ['src/legacy/OldTags.jsx']]]);
  assert.ok(legacy.controls.length > 0 && legacy.controls.every(c => c.screen === 'a' && c.file === 'src/legacy/OldTags.jsx'));
});

test('extractUi reads one repo for its UI graph only: no projects needed', async () => {
  const { extractUi } = require('../extract/index.js');
  const r = await extractUi(FIX, { ui: { screens: { a: { legacy: ['src/legacy/OldTags.jsx'] } } }, key: 'legacy', keys: ['legacy'] });
  assert.equal(r.ui.repo, 'legacy');
  assert.deepEqual(r.ui.screens.map(s => s.roots), [['src/legacy/OldTags.jsx']]);
  const none = await extractUi(FIX, { ui: {}, key: 'legacy', keys: ['legacy'] });
  assert.match(none.error, /no screen names "legacy"/);
});

test('roles: ui.roles maps a library or unresolvable tag to a role (basis mapped) and its name prop; no role entry is unresolved', () => {
  const kit = {
    'node_modules/kit/package.json': '{"name":"kit","types":"index.d.ts"}',
    'node_modules/kit/index.d.ts': 'export declare function Button(p: any): any; export declare function TextField(p: any): any; export declare function Chip(p: any): any;',
  };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  const files = { 'src/Page.tsx': `import { Button, TextField, Chip } from 'kit';
export const Page = ({ q }) => (<div><Button onClick={() => 1}>Reset</Button><TextField label="Tag name" onChange={() => 1} /><TextField label={q} onChange={() => 1} /><Chip label="x" /><Mystery onClick={() => 1} /></div>);`, ...kit };
  for (const [f, src] of Object.entries(files)) { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), src); }
  const roleMap = { Button: { role: 'button' }, TextField: { role: 'textbox', name: 'label' }, Chip: { role: 'button', name: 'label' }, Mystery: { role: 'link' }, Bad: { role: 'nonsense' }, Worse: 'button' };
  let r;
  try { r = ui.build({ repo: dir, files: Object.keys(files), ui: { screens: { s: { codebase: ['src/Page.tsx'] } }, roles: roleMap } }); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(r.controls.map(c => [c.tag, c.role, c.basis, c.name]), [
    ['Button', 'button', 'mapped', 'Reset'], ['TextField', 'textbox', 'mapped', 'Tag name'], ['TextField', 'textbox', 'mapped', null],
    ['Chip', 'button', 'mapped', 'x'], ['Mystery', 'link', 'mapped', null]]);
  assert.equal(r.controls[0].library, 'kit');
  assert.deepEqual(r.controls[2].names[0], { from: 'label', value: null, expr: 'q' });
  const what = r.unresolved.map(u => u.what);
  assert.ok(!what.some(w => /comes from kit/.test(w)), what.join('\n'));
  assert.ok(what.some(w => /<Mystery> could not be resolved/.test(w)), 'unresolvable stays reported even when mapped');
  assert.ok(what.some(w => /ui.roles.Bad: role "nonsense" is not a widget role/.test(w)));
  assert.ok(what.some(w => /ui.roles.Worse: must be \{role, name\?\}/.test(w)));
});

test('roleOf is the whole native and aria table', () => {
  const L = v => ({ literal: v });
  assert.deepEqual(roles.roleOf('div', {}), { control: false });
  assert.deepEqual(roles.roleOf('input', { type: L('password') }), { control: true, role: 'textbox', basis: 'native' });
  assert.deepEqual(roles.roleOf('input', { type: L('search') }), { control: true, role: 'searchbox', basis: 'native' });
  assert.deepEqual(roles.roleOf('select', { size: L('4') }), { control: true, role: 'listbox', basis: 'native' });
  assert.deepEqual(roles.roleOf('div', { role: L('menuitem checkbox') }), { control: true, role: 'menuitem', basis: 'aria' });
});

test('follow: an in-repo component is read with the usage props; its controls are listed at the usage, basis followed', () => {
  const r = many({
    'src/Page.tsx': `import { Field } from './parts/Field';
export const Page = () => (<div><Field label="Email" type="email" /><Field label="Age" type="number" /></div>);`,
    'src/parts/Field.tsx': `export function Field({ label, ...rest }) { return (<label>{label}<input {...rest} /></label>); }`,
  }, ['src/Page.tsx']);
  assert.deepEqual(r.controls.map(c => [c.role, c.basis, c.name, c.tag, c.as, c.file, c.line, c.component]), [
    ['textbox', 'followed', 'Email', 'input', 'Field', 'src/Page.tsx', 2, 'src/Page.tsx#Page'],
    ['spinbutton', 'followed', 'Age', 'input', 'Field', 'src/Page.tsx', 2, 'src/Page.tsx#Page'],
  ]);
  assert.deepEqual(r.controls[0].via, [{ component: 'src/parts/Field.tsx#Field', file: 'src/parts/Field.tsx', line: 1 }]);
  assert.deepEqual(r.controls[0].at, { file: 'src/parts/Field.tsx', line: 1 });
  assert.notEqual(r.controls[0].id, r.controls[1].id);
  assert.deepEqual(r.screens[0].followed, ['src/parts/Field.tsx#Field']);
  assert.equal(r.components.find(c => c.id === 'src/parts/Field.tsx#Field').basis, 'followed');
});

test('follow: props.x, defaults, an absent prop, children, memo and a nested chain', () => {
  const r = many({
    'src/Page.tsx': `import { Btn } from './Btn'; import Outer from './Outer';
export const Page = () => (<div><Btn label="Save" /><Btn>Plain</Btn><Outer /></div>);`,
    'src/Btn.tsx': `import { memo } from 'react';
export const Btn = memo((props) => <button aria-label={props.label} title={props.tip}>{props.children}</button>);`,
    'src/Outer.tsx': `import { Inner } from './Inner'; export default function Outer() { return <Inner kind="go" />; }`,
    'src/Inner.tsx': `export const Inner = ({ kind, text = 'Go' }) => <a href={kind}>{text}</a>;`,
  }, ['src/Page.tsx']);
  assert.deepEqual(r.controls.map(c => [c.role, c.name, c.as]), [['button', 'Save', 'Btn'], ['button', 'Plain', 'Btn'], ['link', 'Go', 'Outer']]);
  assert.deepEqual(r.controls[2].via.map(v => v.component), ['src/Outer.tsx#Outer', 'src/Inner.tsx#Inner']);
});

test('follow: a library component is not followed; interactive ones are controls with no role and an unresolved entry', () => {
  const r = many({
    'src/Page.tsx': `import { Button, Badge } from 'kit';
export const Page = () => (<div><Button onClick={() => 1}>Reset</Button><Badge>3</Badge></div>);`,
    'node_modules/kit/package.json': '{"name":"kit","types":"index.d.ts"}',
    'node_modules/kit/index.d.ts': 'export declare function Button(p: any): any; export declare function Badge(p: any): any;',
  }, ['src/Page.tsx']);
  assert.deepEqual(r.controls.map(c => [c.tag, c.role, c.basis, c.name, c.library]), [['Button', null, null, 'Reset', 'kit']]);
  assert.ok(r.unresolved.some(u => /<Button> comes from kit/.test(u.what)));
});

test('follow: a component that renders itself stops with an unresolved entry', () => {
  const r = many({
    'src/Page.tsx': `import { Tree } from './Tree'; export const Page = () => <Tree />;`,
    'src/Tree.tsx': `export function Tree() { return <ul><button>Open</button><Tree /></ul>; }`,
  }, ['src/Page.tsx']);
  assert.deepEqual(r.controls.map(c => c.name), ['Open']);
  assert.ok(r.unresolved.some(u => /<Tree> was not followed further: it renders itself/.test(u.what)));
});

test('when: and, or, ternary both branches, if/else and early returns, outermost first; nothing evaluated', () => {
  const r = one(`export function P({ a, b, busy, err }) {
  if (busy) return null;
  if (err) { return <button>Retry</button>; }
  return (<div>
    {a && b && <button>One</button>}
    {a || <button>Two</button>}
    {a ? <button>Three</button> : <button>Four</button>}
    <button>Five</button>
  </div>);
}`);
  const w = n => r.controls.find(c => c.name === n).when.map(x => [x.kind, x.expr]);
  assert.deepEqual(w('Retry'), [['if-return', '!(busy)'], ['if', 'err']]);
  assert.deepEqual(w('One'), [['if-return', '!(busy)'], ['if-return', '!(err)'], ['and', 'a && b']]);
  assert.deepEqual(w('Two'), [['if-return', '!(busy)'], ['if-return', '!(err)'], ['or', '!(a)']]);
  assert.deepEqual(w('Three').at(-1), ['ternary', 'a']);
  assert.deepEqual(w('Four').at(-1), ['ternary', '!(a)']);
  assert.deepEqual(w('Five'), [['if-return', '!(busy)'], ['if-return', '!(err)']]);
  assert.equal(r.controls.find(c => c.name === 'One').when[2].line, 5);
});

test('when: a condition at the usage of a followed component comes before the component\'s own', () => {
  const r = many({
    'src/Page.tsx': `import { Box } from './Box'; export const Page = ({ open }) => (<div>{open && <Box />}</div>);`,
    'src/Box.tsx': `export const Box = ({ editable }) => (<div>{editable ? <button>Edit</button> : null}</div>);`,
  }, ['src/Page.tsx']);
  assert.deepEqual(r.controls[0].when.map(x => [x.kind, x.expr, x.file]), [['and', 'open', 'src/Page.tsx'], ['ternary', 'editable', 'src/Box.tsx']]);
});

test('props: disabled, readOnly, hidden, required as true or source text; false and aria "false" are dropped', () => {
  const r = one(`export const P = ({ busy }) => (<form>
    <button disabled>A</button><button disabled={busy}>B</button><button disabled={false}>C</button>
    <input aria-label="D" readOnly={true} required /><button aria-hidden="false">E</button><button aria-disabled="true">F</button></form>);`);
  assert.deepEqual(r.controls.map(c => c.props), [{ disabled: true }, { disabled: 'busy' }, undefined, { readOnly: true, required: true }, undefined, { disabled: true }]);
  assert.equal(r.controls[0].when, undefined);
});

test('props: a followed component passes the usage value through; one the usage does not give is absent', () => {
  const r = many({
    'src/Page.tsx': `import { Go } from './Go'; export const Page = ({ busy }) => (<div><Go off={busy} /><Go /></div>);`,
    'src/Go.tsx': `export const Go = ({ off }) => <button disabled={off}>Go</button>;`,
  }, ['src/Page.tsx']);
  assert.deepEqual(r.controls.map(c => c.props), [{ disabled: 'busy' }, undefined]);
});

test('formats: Intl, toLocale*, date-fns, dayjs and moment; a pattern only when literal; imports decide the library', () => {
  const r = one(`import { format } from 'date-fns'; import dayjs from 'dayjs'; import moment from 'moment'; import { format as fmt } from './mine';
    export const P = ({ d, n, loc }) => (<div>
      <p>{new Intl.DateTimeFormat('en-GB', { dateStyle: 'short' }).format(d)}</p><p>{Intl.NumberFormat(loc).format(n)}</p>
      <p>{d.toLocaleDateString()}</p><p>{n.toLocaleString('de-DE')}</p>
      <p>{format(d, 'yyyy-MM-dd')}</p><p>{format(d, pat)}</p><p>{dayjs(d).format('DD/MM')}</p><p>{moment(d).format()}</p><p>{fmt(d, 'x')}</p>
    </div>);`);
  assert.deepEqual(r.formats.map(f => [f.lib, f.call, f.pattern, f.line]), [
    ['Intl', 'Intl.DateTimeFormat', "'en-GB', { dateStyle: 'short' }", 3], ['Intl', 'Intl.NumberFormat', null, 3],
    ['toLocale', 'toLocaleDateString', null, 4], ['toLocale', 'toLocaleString', "'de-DE'", 4],
    ['date-fns', 'format', 'yyyy-MM-dd', 5], ['date-fns', 'format', null, 5], ['dayjs', 'format', 'DD/MM', 5], ['moment', 'format', null, 5],
  ]);
  assert.equal(r.formats[1].args, 'loc');
  assert.ok(r.formats.every(f => f.screen === 's' && f.component === 'src/Page.tsx#P'));
});

test('formats: a control holding a formatting call carries it; a followed component lists its formats once', () => {
  const r = many({
    'src/Page.tsx': `import { When } from './When'; export const P = ({ d }) => (<div><button>{d.toLocaleDateString('en-GB')}</button><When d={d} /><When d={d} /></div>);`,
    'src/When.tsx': `import { format } from 'date-fns'; export const When = ({ d }) => <time>{format(d, 'dd MMM')}</time>;`,
  }, ['src/Page.tsx']);
  assert.deepEqual(r.controls[0].format, { lib: 'toLocale', call: 'toLocaleDateString', pattern: "'en-GB'", args: "'en-GB'", file: 'src/Page.tsx', line: 1 });
  assert.deepEqual(r.formats.map(f => [f.file, f.pattern, f.component]), [['src/Page.tsx', "'en-GB'", 'src/Page.tsx#P'], ['src/When.tsx', 'dd MMM', 'src/When.tsx#When']]);
});

test('forms: zod and yup schemas; a register field joins the one schema naming it; none or several leave form null', () => {
  const r = one(`import { z } from 'zod'; import * as yup from 'yup'; import { useForm } from 'react-hook-form';
    const a = z.object({ name: z.string().min(1).max(40), age: z.number().int().optional(), raw: someThing });
    const b = yup.object().shape({ note: yup.string().max(200), dup: yup.string() });
    const c = yup.object({ dup: yup.string().required() });
    const notForm = other.object({ x: 1 });
    export const P = () => { const f = useForm(); return (<form>
      <input aria-label="Name" {...f.register('name', { required: 'Say a name', maxLength: { value: 40, message: 'Too long' }, pattern: /^[a-z]+$/ })} />
      <input aria-label="Note" {...register('note')} /><input aria-label="Dup" {...register('dup')} />
      <input aria-label="Other" {...register('other', { min: 3 })} /><input aria-label="Dyn" {...register(key)} /></form>); };`);
  assert.deepEqual(r.forms.map(f => [f.form, f.lib, f.line, f.fields.map(x => [x.name, x.rules.map(y => [y.rule, y.value])])]), [
    ['a', 'zod', 2, [['name', [['type', 'string'], ['min', 1], ['max', 40]]], ['age', [['type', 'number'], ['int', true], ['optional', true]]], ['raw', []]]],
    ['b', 'yup', 3, [['note', [['type', 'string'], ['max', 200]]], ['dup', [['type', 'string']]]]],
    ['c', 'yup', 4, [['dup', [['type', 'string'], ['required', true]]]]],
  ]);
  const by = n => r.controls.find(c => c.name === n).field;
  assert.deepEqual(by('Name').rules.map(x => [x.rule, x.value, x.message]), [['type', 'string', undefined], ['min', 1, undefined], ['max', 40, undefined], ['required', true, 'Say a name'], ['maxLength', 40, 'Too long'], ['pattern', '/^[a-z]+$/', undefined]]);
  assert.equal(by('Name').form, 'a');
  assert.equal(by('Note').form, 'b');
  assert.deepEqual([by('Dup').form, by('Other').form, by('Other').rules.map(x => x.rule)], [null, null, ['min']]);
  assert.deepEqual([by('Dyn').name, by('Dyn').expr], [null, 'key']);
  assert.ok(r.unresolved.some(u => /Field "dup" is named by 2 forms \(b, c\)/.test(u.what)));
});

test('packRoles: a pack component role names a library tag; ui.roles wins over it', () => {
  const files = { 'src/Page.tsx': `import { Button, Chip } from 'kit';
export const Page = () => (<div><Button onClick={() => 1}>Go</Button><Chip label="x" onClick={() => 1} /></div>);`,
    'node_modules/kit/package.json': '{"name":"kit","types":"index.d.ts"}',
    'node_modules/kit/index.d.ts': 'export declare function Button(p: any): any; export declare function Chip(p: any): any;' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ui-'));
  for (const [f, src] of Object.entries(files)) { fs.mkdirSync(path.join(dir, path.dirname(f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), src); }
  let r;
  try { r = ui.build({ repo: dir, files: Object.keys(files), ui: { screens: { s: { codebase: ['src/Page.tsx'] } }, packRoles: { Button: 'button', Chip: 'checkbox', Bad: 'nonsense' }, roles: { Chip: { role: 'link' } } } }); }
  finally { fs.rmSync(dir, { recursive: true, force: true }); }
  assert.deepEqual(r.controls.map(c => [c.tag, c.role, c.basis]), [['Button', 'button', 'mapped'], ['Chip', 'link', 'mapped']]);
  assert.ok(!r.unresolved.some(u => /comes from kit/.test(u.what)));
});
