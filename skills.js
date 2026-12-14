// The skills the agent can load: skills/<name>/SKILL.md, the app's own files (never read from the opened folder or the codebase).
// Frontmatter `name` and `description`, then the steps. Node only: main.js serves these to the renderer; tests read them directly.
const fs = require('fs');
const path = require('path');
const Agents = require('./renderer/agents.js');

const DIR = path.join(__dirname, 'skills');
const NAME = /^[a-z][a-z0-9-]{0,48}$/;

// {name, description, body} or {error}.
function parse(text) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(String(text));
  if (!m) return { error: 'no frontmatter' };
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) { const k = /^([a-z]+):\s*(.*)$/.exec(line); if (k) meta[k[1]] = k[2].trim(); }
  if (!meta.name || !NAME.test(meta.name)) return { error: 'name is missing or not a plain name' };
  if (!meta.description) return { error: 'description is missing' };
  return { name: meta.name, description: meta.description, body: m[2].trim() };
}
function read(name, dir = DIR) {
  if (typeof name !== 'string' || !NAME.test(name)) return null;
  let text; try { text = fs.readFileSync(path.join(dir, name, 'SKILL.md'), 'utf8'); } catch { return null; }
  const s = parse(text);
  return s.error || s.name !== name ? null : s;
}
// The skills a scope lists: [{name, description}], in the scope's order.
const list = (scope, dir = DIR) => (Agents.SKILLS[scope] || []).map(n => read(n, dir)).filter(Boolean).map(s => ({ name: s.name, description: s.description }));
// One skill's body by name, only from the scope's list: {text} or {error}. Never a path.
function load(scope, name, dir = DIR) {
  const names = Agents.SKILLS[scope] || [];
  if (typeof name !== 'string' || !names.includes(name)) return { error: `No skill "${String(name).slice(0, 60)}" here. Skills: ${names.join(', ') || 'none'}.` };
  const s = read(name, dir);
  return s ? { text: s.body, name: s.name } : { error: `The skill ${name} could not be read.` };
}
module.exports = { parse, read, list, load, DIR };
