// Skills: skills/<name>/SKILL.md ship with the app, are listed per scope, and are read only by name through load_skill.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Agents = require('../renderer/agents.js');
const Skills = require('../skills.js');

const ROOT = path.join(__dirname, '..');
const onDisk = fs.readdirSync(path.join(ROOT, 'skills')).filter(d => fs.statSync(path.join(ROOT, 'skills', d)).isDirectory());

test('every skill parses and has a description that says when to use it', () => {
  assert.ok(onDisk.length >= 10);
  for (const d of onDisk) {
    const s = Skills.parse(fs.readFileSync(path.join(ROOT, 'skills', d, 'SKILL.md'), 'utf8'));
    assert.equal(s.error, undefined, `${d}: ${s.error}`);
    assert.equal(s.name, d, 'the folder is the name');
    assert.ok(s.description.length >= 20, d);
    assert.ok(s.body.length > 100, d);
  }
});

test('every skill a scope lists exists, and every skill on disk is listed by some scope', () => {
  const listed = new Set(Object.values(Agents.SKILLS).flat());
  assert.deepEqual([...listed].sort(), [...onDisk].sort());
  for (const sc of Agents.SCOPES) assert.deepEqual(Skills.list(sc).map(s => s.name), Agents.SKILLS[sc], sc);
});

test('a skill names only tools its scope has', () => {
  for (const sc of Agents.SCOPES) {
    const have = new Set(Agents.tools(sc, {}));
    for (const name of Agents.SKILLS[sc]) {
      const body = Skills.load(sc, name).text;
      for (const t of Agents.ALL_TOOLS) if (new RegExp(`\\b${t}\\b`).test(body)) assert.ok(have.has(t), `${sc}/${name} names ${t}, which that agent does not have`);
    }
  }
});

test('no skill or prompt text names a role the person never picks', () => {
  for (const d of onDisk) {
    const body = fs.readFileSync(path.join(ROOT, 'skills', d, 'SKILL.md'), 'utf8');
    assert.doesNotMatch(body, /\b(Architect|Grill-me|Catalogue|Composer|Tutor|Researcher|Analyst)\b/, d);
    assert.doesNotMatch(body, /suggest_stage/, d);
  }
});

test('load_skill returns a body by name only from the scope\'s list, and never reads a path', () => {
  assert.match(Skills.load('project', 'grill-me').text, /\S/);
  assert.match(Skills.load('ui', 'ui-pack').text, /\S/);
  for (const [sc, n] of [['ui', 'grill-me'], ['study', 'shape-model'], ['project', 'review-past-runs'], ['analyst', 'compose-screen'], ['nope', 'grill-me']])
    assert.match(Skills.load(sc, n).error, /No skill/, `${sc} ${n}`);
  for (const n of ['../package', '../../etc/passwd', 'grill-me/../../x', '/etc/passwd', 'skills/grill-me/SKILL.md', 'grill-me\0', '', null, undefined, 7, {}])
    assert.match(Skills.load('project', n).error || '', /No skill/, String(n));
});

test('the skill list reaches the model: in the prompt block and in the load_skill description', () => {
  const l = Skills.list('project');
  const block = Agents.skillsBlock(l);
  for (const s of l) assert.ok(block.includes(s.name) && block.includes(s.description), s.name);
  assert.equal(Agents.skillsBlock([]), '');
  const src = fs.readFileSync(path.join(ROOT, 'renderer', 'agent.js'), 'utf8');
  assert.match(src, /name === 'load_skill' \? `\$\{t\.d\} Skills:/);
  assert.match(src, /load_skill: \{ d:/);
});

test('a button\'s skill is carried in the request the model sees, not the one the person reads', () => {
  const m = Agents.skillMessage([{ name: 'grill-me', body: 'STEPS' }], 'Why?');
  assert.match(m, /^\[skill: grill-me\]\nSTEPS\n\n---\nWhy\?$/);
  assert.equal(Agents.skillMessage([], 'Why?'), 'Why?');
});

test('skills ship with the app: package.json build.files covers skills.js and skills/**', () => {
  const files = require('../package.json').build.files;
  assert.ok(files.includes('skills.js') && files.includes('skills/**'));
  assert.ok(files.some(g => g === 'renderer/**' || g === 'renderer/**/*'), 'agents.js ships with the renderer');
});

test('skills are read through main from the app folder, never from the opened folder', () => {
  const main = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  assert.match(main, /handle\('skills:list'/);
  assert.match(main, /handle\('skills:load'/);
  assert.equal(Skills.DIR, path.join(ROOT, 'skills'));
});
