// JS/TS package discovery (SPA and Node API deployables, plus libraries) and the HTTP routes
// Node APIs provide. Outbound calls (extract/js-calls.js) are a separate pass.
const fs = require('fs');
const path = require('path');
const jsCalls = require('./js-calls');
const { blankJs, callArgs } = require('./endpoints');

const SPA_TRIGGERS = ['vite', 'next', 'react-scripts', '@angular/core', 'vue', 'svelte'];
// A React app whose bundler is not in SPA_TRIGGERS (webpack, or vite hoisted to a workspace root): react-dom as a real dependency, and an index.html or a bundler of its own.
const REACT_BUNDLER_NAMES = [['webpack', ' (webpack)'], ['parcel', ' (Parcel)'], ['@rspack/core', ' (Rspack)'], ['@rsbuild/core', ' (Rsbuild)']];
const REACT_BUNDLERS = REACT_BUNDLER_NAMES.map(x => x[0]);
const NODE_TRIGGERS = ['express', 'fastify', 'koa', '@nestjs/core', 'hono'];
const SRC_RE = /\.(js|jsx|ts|tsx|mjs|cjs)$/i;
const TEST_RE = /\.(test|spec)\.[cm]?[jt]sx?$|[\\/]__tests__[\\/]/i;
const keyOf = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

function spaTech(deps) {
  if ('next' in deps) return 'Next.js';
  if ('react-scripts' in deps) return 'React SPA (CRA)';
  if ('@angular/core' in deps) return 'Angular SPA';
  const bundler = 'vite' in deps ? ' (Vite)' : '';
  if ('vue' in deps) return `Vue SPA${bundler}`;
  if ('svelte' in deps) return `Svelte SPA${bundler}`;
  if ('react' in deps) return `React SPA${bundler || (REACT_BUNDLER_NAMES.find(([k]) => k in deps) || ['', ''])[1]}`;
  return `SPA${bundler}`;
}
function nodeTech(deps) {
  if ('express' in deps) return 'Node.js (Express)';
  if ('fastify' in deps) return 'Node.js (Fastify)';
  if ('koa' in deps) return 'Node.js (Koa)';
  if ('@nestjs/core' in deps) return 'Node.js (NestJS)';
  return 'Node.js (Hono)';
}

// lowercase; collapse '//'; strip trailing '/'; every parameter form becomes '{}'
function normaliseRoute(r) {
  let s = String(r).toLowerCase();
  s = s.replace(/\$\{[^}]*\}/g, '{}');
  s = s.replace(/'\s*\+\s*\w+\s*\+\s*'/g, '{}');
  s = s.replace(/:[a-z0-9_]+/g, '{}');
  s = s.replace(/\{[^}]*\}/g, '{}');
  s = s.replace(/\/{2,}/g, '/');
  if (s.length > 1) s = s.replace(/\/+$/, '');
  return s || '/';
}

const ROUTE_RE = /\b\w+\.(get|post|put|patch|delete|all)\(\s*(['"`])([^'"`]+)\2/;
const USE_RE = /\b\w+\.use\(\s*(['"`])([^'"`]+)\1\s*,\s*([\w.]+)\s*\)/;
function importSource(text, id) {
  const re = new RegExp(`\\b(?:const|let|var)\\s*\\{?[^={]*\\b${id}\\b[^={]*\\}?\\s*=\\s*require\\(\\s*(['"\`])(\\.[^'"\`]+)\\1\\s*\\)|import\\s+[^;]*\\b${id}\\b[^;]*\\s+from\\s+(['"\`])(\\.[^'"\`]+)\\3`);
  const m = re.exec(text);
  return m && (m[2] || m[4]);
}
function resolveRelative(fromFile, relPath) {
  const base = path.resolve(path.dirname(fromFile), relPath);
  for (const cand of [base, base + '.js', base + '.ts', base + '.jsx', base + '.tsx', path.join(base, 'index.js'), path.join(base, 'index.ts')]) {
    if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand;
  }
  return null;
}

// `sites` keeps what the endpoint nodes need (verb, route, place); provides is what link.js reads, deduplicated by method and route.
// Only a path that starts with '/' is an endpoint: `cache.get('key')` matches ROUTE_RE too.
async function routesInFile(file, prefix, owner, read, rel, provides, sites, report) {
  const text = await read(file);
  const lines = text.split(/\r?\n/);
  const code = blankJs(text), blank = code.split(/\r?\n/);
  const offsets = [0]; for (const l of text.split('\n')) offsets.push(offsets[offsets.length - 1] + l.length + 1);
  lines.forEach((line, i) => {
    const m = ROUTE_RE.exec(line);
    if (!m) return;
    const full = prefix ? `${prefix}${m[3].startsWith('/') ? '' : '/'}${m[3]}` : m[3];
    const evidence = { file: rel(file), line: i + 1, text: line.trim().slice(0, 200) };
    provides.push({ owner, kind: 'http', key: normaliseRoute(full), method: m[1] === 'all' ? null : m[1].toUpperCase(), evidence });
    if (full.startsWith('/')) sites.push({ owner, route: normaliseRoute(full), method: m[1] === 'all' ? null : m[1].toUpperCase(), via: 'call', col: m.index, evidence });
    // only the first route call of a line is read; a later one with a path and a handler is reported
    for (const x of blank[i].matchAll(/\b[\w$]+\.(?:get|post|put|patch|delete|all)\s*\(\s*(['"`])/g)) {
      if (x.index === m.index) continue;
      const open = offsets[i] + x.index + x[0].indexOf('(');
      const lit = /^\s*(['"`])([^'"`]*)\1/.exec(lines[i].slice(x.index + x[0].lastIndexOf('(') + 1));
      if (lit && lit[2].startsWith('/') && callArgs(code, open).args.length >= 2) report.problems.push({ where: report.name, what: `${x[0].match(/\.(\w+)/)[1]}(${lit[2]}, ...) is not the first route call on its line, so this endpoint was not read`, file: rel(file), line: i + 1, text: evidence.text });
    }
  });
}

async function scan(ctx) {
  const { files, rel, read } = ctx;
  const pkgFiles = files.filter(f => path.basename(f) === 'package.json');
  const pkgDefs = [];
  for (const f of pkgFiles) {
    let json;
    try { json = JSON.parse(await read(f)); } catch { continue; }
    const dir = path.dirname(f);
    const deps = { ...(json.dependencies || {}), ...(json.devDependencies || {}) };
    const name = json.name || path.basename(dir);
    let kind = 'library', tech = null;
    if (NODE_TRIGGERS.some(t => t in deps)) { kind = 'node-api'; tech = nodeTech(deps); }
    else if (SPA_TRIGGERS.some(t => t in deps)) { kind = 'spa'; tech = spaTech(deps); }
    else if ('react-dom' in (json.dependencies || {}) && (REACT_BUNDLERS.some(t => t in deps) || ['', 'public', 'src'].some(d => fs.existsSync(path.join(dir, d, 'index.html'))))) { kind = 'spa'; tech = spaTech({ ...deps, react: 1 }); }
    if (kind !== 'library' && (fs.existsSync(path.join(dir, 'staticwebapp.config.json')) || fs.existsSync(path.join(dir, 'public', 'staticwebapp.config.json')))) tech += ', Static Web App';
    pkgDefs.push({ key: keyOf(name), name, dir, kind, deps: Object.keys(deps), tech, file: f, files: [], ports: [] });
  }
  if (!pkgDefs.length) return { projects: [], elements: [], edges: [], consumes: [], provides: [], tests: [], unresolved: [] };

  const byDepth = pkgDefs.slice().sort((a, b) => b.dir.length - a.dir.length);
  for (const f of files.filter(f => SRC_RE.test(f))) {
    const p = byDepth.find(p => f.startsWith(p.dir + path.sep)); if (p) p.files.push(f);
  }
  const units = [];
  const byName = new Map(pkgDefs.map(p => [p.name, p]));
  const depClosure = p => { const seen = new Set(), stack = [p]; while (stack.length) { const x = stack.pop(); if (seen.has(x)) continue; seen.add(x); for (const d of x.deps) if (byName.has(d)) stack.push(byName.get(d)); } return seen; };
  for (const p of pkgDefs) {
    const owners = (p.kind === 'library' ? pkgDefs.filter(d => d.kind !== 'library' && depClosure(d).has(p)) : [p]).map(d => d.key);
    if (!owners.length) continue;
    const srcDir = path.join(p.dir, 'src');
    const root = fs.existsSync(srcDir) ? srcDir : p.dir;
    const lang = f => /\.tsx?$/i.test(f) ? 'TS' : 'JS';
    for (const f of p.files) if (f.startsWith(root + path.sep) && !TEST_RE.test(f)) units.push({ file: rel(f), owners, project: p.name, projectKind: p.kind, root: rel(root), lang: lang(f) });
  }

  for (const p of pkgDefs) {
    if (p.kind === 'spa') {
      for (const cfgName of ['vite.config.ts', 'vite.config.js', 'vite.config.mjs']) {
        const cfgFile = path.join(p.dir, cfgName);
        if (fs.existsSync(cfgFile)) {
          const m = /server\s*:\s*\{[^}]*\bport\s*:\s*(\d+)/s.exec(await read(cfgFile));
          if (m) p.ports = [m[1]];
          break;
        }
      }
    } else if (p.kind === 'node-api') {
      for (const f of p.files) {
        const m = /\.listen\(\s*(\d+)/.exec(await read(f));
        if (m) { p.ports = [m[1]]; break; }
      }
    }
  }

  const elements = new Map();
  const add = (p) => { const k = keyOf(p.name); if (!elements.has(k)) elements.set(k, { name: p.name, kind: 'container', tech: p.tech, evidence: [], project: rel(p.file), role: p.kind, ports: p.ports }); return elements.get(k); };
  for (const p of pkgDefs) {
    if (p.kind === 'library') continue;
    const el = add(p);
    el.evidence.push({ file: rel(p.file), line: 1, text: `package.json: ${p.kind === 'spa' ? 'SPA' : 'Node API'} (${p.deps.join(', ')})` });
  }

  const projects = pkgDefs.map(p => ({ name: p.name, kind: p.kind === 'library' ? 'library' : p.kind === 'spa' ? 'app' : 'web', lang: p.files.some(f => /\.tsx?$/i.test(f)) ? 'TS' : 'JS', file: rel(p.file), sources: p.files.length, refs: [...new Set(p.deps.filter(d => byName.has(d) && byName.get(d) !== p).map(d => rel(byName.get(d).file)))].sort() }));

  // Test files (D6): kept out of `units`, listed here with the runner from the nearest package.json and their static relative imports.
  const tests = [];
  for (const p of pkgDefs) {
    const runner = p.deps.includes('vitest') ? 'vitest' : p.deps.includes('jest') ? 'jest' : 'node';
    for (const f of p.files.filter(f => TEST_RE.test(f))) {
      const text = await read(f);
      const imports = new Set();
      for (const m of text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\(\s*)(['"`])(\.[^'"`]*)\1/g)) {
        const t = resolveRelative(f, m[2]);
        if (t) imports.add(rel(t));
      }
      tests.push({ kind: runner, path: rel(f), project: p.name, imports: [...imports].sort() });
    }
  }

  const provides = [], sites = [], endpointProblems = [];
  for (const p of pkgDefs) {
    if (p.kind !== 'node-api') continue;
    const mountedFiles = new Set();
    for (const f of p.files) {
      const text = await read(f);
      const lines = text.split(/\r?\n/);
      for (let i = 0; i < lines.length; i++) {
        const useM = USE_RE.exec(lines[i]);
        if (!useM) continue;
        const [, , prefix, routerId] = useM;
        const relPath = importSource(text, routerId);
        if (!relPath) continue;
        const target = resolveRelative(f, relPath);
        if (target) { await routesInFile(target, prefix, keyOf(p.name), read, rel, provides, sites, { name: p.name, problems: endpointProblems }); mountedFiles.add(target); }
      }
    }
    for (const f of p.files) {
      if (mountedFiles.has(f)) continue;
      await routesInFile(f, '', keyOf(p.name), read, rel, provides, sites, { name: p.name, problems: endpointProblems });
    }
  }
  // dedup as a safety net in case two mounts ever resolve to the same method and route
  const seen = new Set();
  const dedupedProvides = [];
  for (const p of provides) { const k = p.owner + '|' + p.method + '|' + p.key; if (seen.has(k)) continue; seen.add(k); dedupedProvides.push(p); }

  const calls = await jsCalls.scan(ctx, pkgDefs.map(p => ({ key: p.key, name: p.name, dir: p.dir, kind: p.kind, deps: p.deps, files: p.files })));

  // A library is not an element: what it calls is drawn from the apps that use it, and from none if no app does.
  const ownersOf = key => {
    const lib = pkgDefs.find(p => p.key === key && p.kind === 'library');
    return lib ? pkgDefs.filter(d => d.kind !== 'library' && depClosure(d).has(lib)).map(d => d.key) : [key];
  };
  const fromApps = list => list.flatMap(x => ownersOf(x.owner).map(owner => ({ ...x, owner })));
  const callEdges = [];
  for (const e of calls.edges) for (const from of ownersOf(e.from)) {
    const dup = callEdges.find(x => x.from === from && x.to === e.to && x.kind === e.kind);
    if (dup) dup.evidence.push(...e.evidence); else callEdges.push({ ...e, from, evidence: [...e.evidence] });
  }

  // A library no app depends on has nowhere to be drawn from: say so once per package, not per call.
  const dropped = [];
  for (const lib of pkgDefs.filter(p => p.kind === 'library' && !ownersOf(p.key).length)) {
    const mine = [...calls.consumes.filter(c => c.owner === lib.key), ...calls.edges.filter(e => e.from === lib.key).flatMap(e => e.evidence.map(ev => ({ evidence: ev })))];
    if (!mine.length) continue;
    const first = mine.map(c => c.evidence).sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line))[0];
    dropped.push({ where: lib.name, what: `package "${lib.name}" makes ${mine.length} call${mine.length === 1 ? '' : 's'} to other services, but it is not recognised as an app and no app depends on it, so they are not on the map`, ...first });
  }

  return {
    projects,
    elements: [...elements.values(), ...calls.elements],
    edges: callEdges,
    consumes: fromApps(calls.consumes),
    provides: [...dedupedProvides, ...fromApps(calls.provides)],
    endpoints: sites,
    endpointProblems,
    units,
    tests,
    unresolved: [...calls.unresolved, ...dropped],
  };
}

module.exports = { id: 'js', scan };
