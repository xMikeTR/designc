'use strict';
// The commands a button runs directly (no shell, fixed argument arrays). The renderer names a kind and a few values; this file
// validates them and builds the program and arguments. A renderer never supplies a program. Pure: no I/O, so it can be tested.
// ctx: {root, factory (designc.json factory: a path or {command}), repo (absolute app folder or null), designc (this app's folder, for --designc), scripts {record, import, install}, nodeExe, nodeEnv, codegenDir (absolute)}.
const path = require('path');
const CodeIssues = require('./renderer/code-issues.js');

const SAFE = /^[A-Za-z0-9._-]+$/;
const oneLine = v => typeof v === 'string' && v !== '' && !/[\r\n\0]/.test(v);
const factoryExe = f => { const c = typeof f === 'string' ? f : f && typeof f.command === 'string' ? f.command : null; return c && c.trim() ? c.trim() : 'factory-s2'; };
// One line for the output header only: it is shown so the person can see exactly what runs. It is never executed.
const show = (exe, args, win32) => [exe, ...args].map(p => (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(p) ? p : win32 ? `'${p.replace(/'/g, "''")}'` : `'${p.replace(/'/g, `'\\''`)}'`)).join(' ');

// The one fixed install command for a scanner on this platform (the same table Set up shows), as {exe, args}, or null when the tool is unknown
// or its package manager (the first word) is not on this machine. `has(exe)` says whether a program is on PATH; absent means assume it is.
function scannerInstall(tool, platform, has) {
  if (!CodeIssues.TOOLS.includes(tool)) return null;
  const w = CodeIssues.installFor(tool, platform).split(' ').filter(Boolean);
  if (!w.length || (typeof has === 'function' && !has(w[0]))) return null;
  return { exe: w[0], args: w.slice(1) };
}

// {steps: [{exe, args, env?}], display} or {error}. Steps run in order and stop at the first that fails.
function build(kind, p, ctx, win32 = process.platform === 'win32') {
  p = p && typeof p === 'object' ? p : {};
  const node = (script, args) => ({ exe: ctx.nodeExe || 'node', args: [script, ...args], ...(ctx.nodeEnv ? { env: ctx.nodeEnv } : {}) });
  const need = (script, what) => (script ? null : { error: `${what} is not available on this machine. Run designc from its source folder.` });
  let steps;
  if (kind === 'preview') {
    if (typeof p.screen !== 'string' || !/^[a-z0-9-]+$/.test(p.screen)) return { error: 'The screen must be lowercase letters, digits and hyphens.' };
    if (!ctx.repo) return { error: 'Set codebase in designc.json first: the previews are rendered with the app\'s own component library.' };
    steps = [{ exe: factoryExe(ctx.factory), args: ['preview', '--registry', ctx.root, '--screen', p.screen, '--repo', ctx.repo, ...(ctx.designc ? ['--designc', ctx.designc] : [])] }];
  } else if (kind === 'parity-record') {
    const bad = need(ctx.scripts.record, 'The parity recorder'); if (bad) return bad;
    if (p.side !== 'legacy' && p.side !== 'next') return { error: 'The side is legacy or next.' };
    if (!SAFE.test(String(p.scenario || ''))) return { error: 'The scenario name is not usable.' };
    const args = ['--registry', ctx.root, '--scenario', p.scenario, '--side', p.side];
    if (p.baseUrl !== undefined && p.baseUrl !== null) { if (!/^https?:\/\/\S+$/.test(String(p.baseUrl))) return { error: 'The base URL must start with http:// or https://.' }; args.push('--base-url', p.baseUrl); }
    if (p.commit) {
      if (p.side !== 'next' || !p.item) return { error: 'Recording a result for Built needs the new app and a work item.' };
      if (!SAFE.test(String(p.item)) || !/^[0-9a-f]{7,64}$/i.test(String(p.commit))) return { error: 'The work item or commit is not usable.' };
      args.push('--ledger', '--item', p.item, '--commit', p.commit);
    }
    steps = [node(ctx.scripts.record, args)];
  } else if (kind === 'parity-import') {
    const bad = need(ctx.scripts.import, 'The parity import script'); if (bad) return bad;
    if (!oneLine(p.from)) return { error: 'Name the folder holding the legacy app\'s Playwright tests.' };
    steps = [node(ctx.scripts.import, ['--from', p.from, '--registry', ctx.root, '--write'])];
  } else if (kind === 'parity-codegen') {
    const bad = need(ctx.scripts.import, 'The parity import script') || need(ctx.scripts.codegen, 'Playwright'); if (bad) return bad;
    if (!SAFE.test(String(p.id || '')) || !SAFE.test(String(p.link || ''))) return { error: 'The scenario id or link is not usable.' };
    if (!/^https?:\/\/\S+$/.test(String(p.url || ''))) return { error: 'The address must start with http:// or https://.' };
    const dir = path.join(ctx.root, '.designc', 'codegen', p.id), file = path.join(dir, 'recording.spec.js');
    steps = [node(ctx.scripts.codegen, ['codegen', '--target', 'javascript', '-o', file, p.url]),
      node(ctx.scripts.import, ['--from', dir, '--registry', ctx.root, '--write', '--id', p.id, '--link', p.link])];
    steps.mkdir = dir;
  } else if (kind === 'parity-chromium') {
    const bad = need(ctx.scripts.install, 'Playwright'); if (bad) return bad;
    steps = [node(ctx.scripts.install, ['install', 'chromium'])];
  } else if (kind === 'scanner-install') {
    const c = scannerInstall(p.tool, ctx.platform || process.platform, ctx.has);
    if (!c) return { error: `${CodeIssues.NAME[p.tool] || 'That scanner'} cannot be installed from here: no supported package manager was found on this machine. Set up, Code scanners shows the command to run yourself.` };
    steps = [c];
  } else return { error: 'Unknown command.' };
  return { steps, mkdir: steps.mkdir || null, display: steps.map(s => show(s.exe === ctx.nodeExe ? 'node' : s.exe, s.args, win32)).join(win32 ? ' ; ' : ' && ') };
}

module.exports = { build, show, factoryExe, scannerInstall };
