'use strict';
// Folder trust is bound to what the folder can run. This lists every command a registry defines that runs under folder
// trust (designc.json programs, decision checks, work gates), fingerprints the list, and decides whether a stored trust
// entry still covers it. Pure apart from reading files under the registry root.
// Build, Resume, Pause and Cancel (dispatch.command, .resume, .pause, .stop) are in the list: designc types the first two into the Terminal and presses Enter, and runs the last two itself in the background.
// Not in the list: terminal input the person types themselves and commands another file names indirectly (a script a check calls).
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const yaml = require('js-yaml');

const str = v => (typeof v === 'string' && v.trim() ? v.trim() : '');
const obj = v => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const line = (cmd, args) => [cmd, ...(Array.isArray(args) ? args.map(String) : [])].join(' ');

// designc.json: every field that names a program or a shell command.
function settingsCommands(s) {
  const out = [], add = (src, cmd) => { if (cmd) out.push({ source: `designc.json ${src}`, command: cmd }); };
  s = obj(s);
  add('llm.command', str(obj(s.llm).command));
  for (const [k, v] of Object.entries(obj(s.llmProviders))) add(`llmProviders.${k}.command`, str(obj(v).command));
  for (const [k, v] of Object.entries(obj(s.acpAgents))) if (str(obj(v).command)) add(`acpAgents.${k}`, line(v.command.trim(), v.args));
  const d = obj(s.dispatch);
  add('dispatch.check', str(d.check)); add('dispatch.command', str(d.command)); add('dispatch.resume', str(d.resume));
  add('dispatch.stop', str(d.stop)); add('dispatch.pause', str(d.pause));
  for (const [k, v] of Object.entries(d)) if (v && typeof v === 'object' && !Array.isArray(v)) { add(`dispatch.${k}.command`, str(v.command)); add(`dispatch.${k}.resume`, str(v.resume)); add(`dispatch.${k}.stop`, str(v.stop)); add(`dispatch.${k}.pause`, str(v.pause)); }
  add('langfuse.start', str(obj(s.langfuse).start));
  const ai = obj(obj(s.p).ai); if (str(ai.command)) add('p.ai', line(ai.command.trim(), ai.args));
  add('work.gate', str(obj(s.work).gate));
  return out;
}

const checkText = c => (c && typeof c === 'object' ? (typeof c.run === 'string' ? c.run : '') : c == null ? '' : String(c)).trim();

// decisions/**.yaml `checks`, work/**.yaml `done_when[].gate`. A file that does not parse counts as its own text hash,
// so a change to it still changes the fingerprint.
function yamlFiles(dir, rel, out, depth = 0) {
  let names; try { names = fs.readdirSync(path.join(dir, rel)).sort(); } catch { return; }
  for (const n of names) {
    const r = rel ? `${rel}/${n}` : n, abs = path.join(dir, r);
    let st; try { st = fs.lstatSync(abs); } catch { continue; }
    if (st.isSymbolicLink()) continue;
    if (st.isDirectory()) { if (depth < 4 && !n.startsWith('.')) yamlFiles(dir, r, out, depth + 1); }
    else if (/\.ya?ml$/i.test(n) && st.size <= 1024 * 1024) out.push(r);
  }
}
function recordCommands(root, folder, pick) {
  const files = []; yamlFiles(root, folder, files);
  const out = [];
  for (const f of files) {
    let text; try { text = fs.readFileSync(path.join(root, f), 'utf8'); } catch { continue; }
    let doc; try { doc = yaml.load(text); } catch { out.push({ source: f, command: `(unreadable file, sha256 ${crypto.createHash('sha256').update(text).digest('hex').slice(0, 16)})` }); continue; }
    for (const c of pick(obj(doc))) if (c) out.push({ source: f, command: c });
  }
  return out;
}

function collect(root) {
  let settings = {}; try { settings = JSON.parse(fs.readFileSync(path.join(root, 'designc.json'), 'utf8')); } catch { /* none */ }
  const list = [
    ...settingsCommands(settings),
    ...recordCommands(root, 'decisions', d => (Array.isArray(d.checks) ? d.checks : d.checks == null ? [] : [d.checks]).map(checkText)),
    ...recordCommands(root, 'work', d => (Array.isArray(d.done_when) ? d.done_when : []).filter(e => e && typeof e === 'object' && e.gate !== undefined).map(e => String(e.gate).trim())),
  ];
  return list.sort((a, b) => (a.source + '\0' + a.command).localeCompare(b.source + '\0' + b.command));
}

// SHA-256 of the sorted source + command pairs.
function fingerprint(list) {
  return crypto.createHash('sha256').update(JSON.stringify(list.map(c => [c.source, c.command]))).digest('hex');
}

// Does a stored entry cover this folder with this command set? Entries are { path, fp }. A bare string is an old entry with no
// fingerprint: it never matches (the person is asked once more). The path must be this exact folder (or its real path):
// a trusted parent does not cover a child.
function covers(entries, root, fp) {
  const base = path.resolve(root); let real = base; try { real = fs.realpathSync(base); } catch { /* keep base */ }
  return (entries || []).some(e => e && typeof e === 'object' && typeof e.path === 'string' && e.fp === fp && [base, real].includes(path.resolve(e.path)));
}

// Replace any entry for this folder (old or new) with the fresh one.
function remember(entries, root, fp) {
  const base = path.resolve(root);
  return [...(entries || []).filter(e => path.resolve(typeof e === 'string' ? e : e && e.path || '') !== base), { path: base, fp }];
}

// The dialog text: every command, with where it is written.
function describe(list) {
  if (!list.length) return 'This folder defines no commands that run under folder trust.';
  return `Commands this folder can run (${list.length}):\n${list.map(c => `- ${c.command}   [${c.source}]`).join('\n')}`;
}

module.exports = { collect, fingerprint, covers, remember, describe, settingsCommands };
