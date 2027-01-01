const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Mockup = require('../renderer/mockup.js');
const ME = require('../renderer/mockup-edit.js');
const Ui = require('../renderer/ui.js');
const { serve } = require('../mockup-serve.js');

const FX = path.join(__dirname, '..', 'fixtures', 'ui-project');
const tokens = JSON.parse(fs.readFileSync(path.join(FX, 'design-tokens', 'tokens.json'), 'utf8'));
const spec0 = { ...JSON.parse(fs.readFileSync(path.join(FX, 'ui', 'specs', 'bordereaux.json'), 'utf8')), screen: 'look-me' };

test('tokenCss: only plain CSS values of the pack format become variables; the pack colour names are skipped', () => {
  const css = Mockup.tokenCss(tokens, undefined);
  assert.match(css, /--dc-fontSize-sm:14px/);
  assert.match(css, /--dc-radius-md:4px/);
  assert.match(css, /--dc-space-2:8px/, 'a unitless space step is 4px');
  assert.match(css, /--dc-space-4:16px/);
  assert.doesNotMatch(css, /color-primary/, '"primary" is a name, not a colour');
  assert.doesNotMatch(css, /density/, 'the density group lists names; only a look chooses one');
  assert.equal(Mockup.tokenCss(null, undefined), '');
});

test('look overrides the file, density scales spacing, invalid entries never reach the CSS', () => {
  const css = Mockup.tokenCss(tokens, { 'color.primary': '#0b5fff', 'radius.md': '10px', density: 'compact', 'color.danger': 'red;}body{x:y' });
  assert.match(css, /--dc-color-primary:#0b5fff/);
  assert.match(css, /--dc-radius-md:10px/);
  assert.match(css, /--dc-density:0\.75/);
  assert.match(css, /--dc-primary-tint:color-mix\(in srgb,#0b5fff 14%,#fff\)/);
  assert.doesNotMatch(css, /danger|body\{/);
});

test('validValue: colours, lengths, spacing and font names pass; url(, ;, braces, < and comments are refused', () => {
  for (const [k, v] of [['color.primary', '#0b5fff'], ['color.primary', '#abc'], ['color.x', 'rgb(1, 2, 3)'], ['color.x', 'hsl(120 50% 40%)'], ['color.x', 'teal'], ['fontSize.sm', '1.5rem'], ['radius.md', '0'], ['space.2', '3'], ['space.2', '12px'], ['fontFamily.body', '"Segoe UI", system-ui, sans-serif'], ['density', 'compact']]) assert.equal(Mockup.validValue(k, v), null, `${k}=${v}`);
  for (const [k, v] of [['color.x', 'url(http://x/y.png)'], ['color.x', 'red;'], ['color.x', 'red}'], ['color.x', '{red'], ['color.x', '<b>'], ['color.x', 'primary'], ['color.x', '#12'], ['fontSize.sm', 'big'], ['fontSize.sm', '-1px'], ['fontFamily.body', 'a/*x*/'], ['fontFamily.body', "x'; background:url(y)"], ['fontFamily.body', '@import'], ['tone.info', 'red'], ['color.x', '']]) assert.notEqual(Mockup.validValue(k, v), null, `${k}=${v}`);
});

test('render: no tokens leaves the page without a :root rule; tokens and look are in the page head, the CSP-bound script is unchanged', () => {
  const plain = Mockup.render({ spec: spec0 }).html, withTokens = Mockup.render({ spec: { ...spec0, look: { 'color.primary': '#0b5fff' } }, tokens }).html;
  assert.doesNotMatch(plain, /:root\{/);
  assert.match(withTokens, /<style>:root\{[^}]*--dc-color-primary:#0b5fff/);
  const script = h => /<script>([\s\S]*)<\/script>/.exec(h)[1];
  assert.equal(script(plain), script(withTokens));
  assert.doesNotMatch(withTokens, /url\(|@import|<link/);
  assert.match(plain, /var\(--dc-color-primary,#0550ae\)/, 'the built-in value is the fallback');
});

test('checkDraft accepts a valid look, refuses a bad one, and the real spec never carries it', () => {
  assert.equal(Mockup.checkDraft('look-me', { ...spec0, look: { 'color.primary': '#0b5fff' } }, Ui).error, undefined);
  assert.match(Mockup.checkDraft('look-me', { ...spec0, look: { 'color.primary': 'url(x)' } }, Ui).error, /\/look: color\.primary/);
  assert.match(Mockup.checkDraft('look-me', { ...spec0, look: { 'tone.info': 'red' } }, Ui).error, /not a token key/);
  assert.match(Mockup.checkDraft('look-me', { ...spec0, look: [] }, Ui).error, /\/look: must be an object/);
  assert.equal(Mockup.specFor({ ...spec0, look: { 'color.primary': '#fff' } }, { screen: 'orders', element: 'OrdersPage' }).look, undefined);
  assert.equal(Mockup.stripLook({ a: 1, look: {} }).look, undefined);
});

test('setLook: sets, replaces and removes (an empty look disappears); the input is untouched; one value is checked', () => {
  const a = ME.setLook(spec0, 'color.primary', '#0b5fff').spec;
  assert.deepEqual(a.look, { 'color.primary': '#0b5fff' });
  assert.equal(spec0.look, undefined);
  assert.deepEqual(ME.setLook(a, 'radius.md', '8px').spec.look, { 'color.primary': '#0b5fff', 'radius.md': '8px' });
  assert.equal('look' in ME.setLook(a, 'color.primary', '').spec, false);
  assert.equal('look' in ME.clearLook(a).spec, false);
  assert.match(ME.setLook(spec0, 'color.primary', 'url(x)').error, /plain CSS/);
});

test('lookFields: only tokens the frame reads and the file has; pack colour names show the built-in colour', () => {
  const f = Mockup.lookFields(tokens, { 'color.primary': '#0b5fff' });
  const by = k => f.find(x => x.key === k);
  assert.deepEqual(f.map(x => x.key).sort(), ['color.danger', 'color.neutral', 'color.primary', 'color.secondary', 'color.warning', 'density', 'fontSize.sm', 'radius.md', 'space.2', 'space.4']);
  assert.equal(by('color.primary').base, '#0969da');
  assert.equal(by('color.primary').value, '#0b5fff');
  assert.equal(by('color.primary').changed, true);
  assert.equal(by('radius.md').base, '4px');
  assert.equal(by('radius.md').changed, false);
  assert.deepEqual(by('density').options, ['compact', 'comfortable']);
  assert.equal(by('color.text'), undefined, 'the file has no color.text');
  assert.equal(by('fontFamily.body'), undefined, 'no font tokens in the file, no font control');
  const fam = Mockup.lookFields({ fontFamily: { body: { $value: 'Georgia, serif' }, mono: { $value: 'ui-monospace' } } }, {});
  assert.deepEqual(fam.find(x => x.key === 'fontFamily.body').options, ['Georgia, serif', 'ui-monospace']);
});

test('keepPlan: changes only tokens already in the file, keeps $type, leaves density in the mockup', () => {
  const text = JSON.stringify({ color: { primary: { $value: 'primary', $type: 'color' } }, radius: { md: { $value: '4px' } } });
  const p = Mockup.keepPlan({ tokensText: text, look: { 'color.primary': '#0b5fff', 'radius.md': '4px', 'radius.xl': '1px', density: 'compact' } });
  assert.deepEqual(p.changes, [{ key: 'color.primary', from: 'primary', to: '#0b5fff' }]);
  assert.equal(p.skipped.length, 2);
  const out = JSON.parse(p.text);
  assert.deepEqual(out.color.primary, { $value: '#0b5fff', $type: 'color' });
  assert.equal(out.radius.md.$value, '4px');
  assert.equal(Mockup.keepPlan({ tokensText: text, look: { 'radius.md': '4px' } }).text, null);
  assert.match(Mockup.keepPlan({ tokensText: '{', look: {} }).error, /does not parse/);
});

test('mockup: protocol reads the project tokens, else the named registry; a bad registry key is ignored', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mk-look-'));
  try {
    fs.mkdirSync(path.join(root, 'mockups/look-me'), { recursive: true });
    fs.writeFileSync(path.join(root, 'mockups/look-me/spec.json'), JSON.stringify({ ...spec0, look: { 'color.primary': '#0b5fff' } }));
    const asked = [], opts = { registryRead: (k, rel) => { asked.push([k, rel]); return JSON.stringify({ radius: { md: { $value: '9px' } } }); } };
    assert.match(serve(root, 'mockup://m/look-me', opts).body, /--dc-color-primary:#0b5fff/);
    assert.doesNotMatch(serve(root, 'mockup://m/look-me', opts).body, /--dc-radius-md:/);
    assert.match(serve(root, 'mockup://m/look-me?tokens=pack', opts).body, /--dc-radius-md:9px/);
    assert.deepEqual(asked, [['pack', 'design-tokens/tokens.json']]);
    assert.doesNotMatch(serve(root, 'mockup://m/look-me?tokens=..%2Fx', opts).body, /--dc-radius-md:/);
    fs.mkdirSync(path.join(root, 'design-tokens'));
    fs.writeFileSync(path.join(root, 'design-tokens/tokens.json'), JSON.stringify({ radius: { md: { $value: '3px' } } }));
    assert.match(serve(root, 'mockup://m/look-me?tokens=pack', opts).body, /--dc-radius-md:3px/, 'the project file wins');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('validValue: a font family with an unbalanced quote is refused', () => {
  for (const v of ['"Segoe UI, sans-serif', "'Segoe UI, sans-serif", 'a"b', `"a' b`]) assert.notEqual(Mockup.validValue('fontFamily.body', v), null, v);
  assert.equal(Mockup.validValue('fontFamily.body', `'Segoe UI', "Open Sans", serif`), null);
});

test('keepPlan: a {value, unit} token is written back as {value:number, unit}', () => {
  const text = JSON.stringify({ radius: { md: { $type: 'dimension', $value: { value: 6, unit: 'px' } } } });
  const p = Mockup.keepPlan({ tokensText: text, look: { 'radius.md': '1.5rem' } });
  assert.deepEqual(JSON.parse(p.text).radius.md.$value, { value: 1.5, unit: 'rem' });
  assert.equal(JSON.parse(p.text).radius.md.$type, 'dimension');
});
