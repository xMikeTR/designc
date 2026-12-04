#!/usr/bin/env node
'use strict';
// Save and check a signed-in session for the web adapter (recorder/auth.js, designc.auth/1). A person runs this, never an agent.
//   node scripts/auth-save.js save  --base-url http://localhost:5174 --out ~/.designc-auth/app.json [--goto /]
//   node scripts/auth-save.js check --base-url <url> --file <file> [--api-scope api://<id>/.default]
//   node scripts/auth-save.js token --base-url <url> --file <file> --api-scope <scope>   (prints the bearer, nothing else)
// The file holds live credentials: it is written with mode 0600 and refused inside a git work tree unless git ignores it.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const Auth = require('../recorder/auth.js');

const USAGE = `usage: auth-save save  --base-url <url> --out <file> [--goto <path>]
       auth-save check --base-url <url> --file <file> [--api-scope <scope>]
       auth-save token --base-url <url> --file <file> --api-scope <scope>`;

const expand = p => (p === '~' || p.startsWith('~/') ? path.join(os.homedir(), p.slice(1)) : p);

function parseArgs(argv) {
  const [cmd, ...rest] = argv;
  if (!['save', 'check', 'token'].includes(cmd)) throw new Error('first argument must be save, check or token');
  const o = { cmd };
  for (let i = 0; i < rest.length; i += 2) {
    const k = rest[i];
    const v = rest[i + 1];
    if (!k.startsWith('--') || v === undefined) throw new Error(`${k} needs a value`);
    o[k.slice(2).replace(/-(\w)/g, (_, c) => c.toUpperCase())] = v;
  }
  if (!o.baseUrl) throw new Error('--base-url is required');
  if (cmd === 'save' && !o.out) throw new Error('--out is required');
  if (cmd !== 'save' && !o.file) throw new Error('--file is required');
  if (cmd === 'token' && !o.apiScope) throw new Error('--api-scope is required');
  return o;
}

// null if the file may be written there, else why not: inside a git work tree and not ignored by it.
function refusePath(file) {
  const abs = path.resolve(expand(file));
  const dir = path.dirname(abs);
  // Nearest existing ancestor, since the folder may not exist yet.
  let d = dir;
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  const inside = spawnSync('git', ['-C', d, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
  if (inside.status !== 0 || inside.stdout.trim() !== 'true') return null;
  const ignored = spawnSync('git', ['-C', d, 'check-ignore', '-q', abs]);
  if (ignored.status === 0) return null;
  return `${abs} is inside a git work tree and git does not ignore it; it holds live credentials. Use a path in your home folder, such as ~/.designc-auth/app.json`;
}

function writeAuth(file, doc) {
  const abs = path.resolve(expand(file));
  fs.mkdirSync(path.dirname(abs), { recursive: true, mode: 0o700 });
  fs.writeFileSync(abs, JSON.stringify(doc, null, 2), { mode: 0o600 });
  fs.chmodSync(abs, 0o600); // an existing file keeps its old mode through writeFileSync
  return abs;
}

async function save(o) {
  const why = refusePath(o.out);
  if (why) throw new Error(why);
  const { chromium } = require('playwright-core');
  const { loginWall } = require('../recorder/adapters/web.js');
  const readline = require('readline');
  const browser = await chromium.launch({ headless: false });
  try {
    const ctx = await browser.newContext();
    const page = await ctx.newPage();
    await page.goto(new URL(o.goto || '/', o.baseUrl).href);
    console.log('Sign in in the browser (MFA included), open a page that calls the API, then press Enter here.');
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    await new Promise(r => rl.question('', () => { rl.close(); r(); }));
    const origin = new URL(o.baseUrl).origin;
    if (new URL(page.url()).origin !== origin) throw new Error(`the page is at ${new URL(page.url()).origin}, not ${origin}; nothing saved`);
    const wall = await loginWall(page, o.baseUrl);
    if (wall) throw new Error(`still a login wall (${wall}); nothing saved`);
    const doc = { kind: Auth.KIND, origin, savedAt: new Date().toISOString(), storageState: await ctx.storageState(),
      sessionStorage: await page.evaluate(() => ({ ...sessionStorage })) };
    console.log(`saved ${writeAuth(o.out, doc)}`);
  } finally {
    await browser.close();
  }
}

function tokenOf(o, scope) {
  const a = Auth.load(expand(o.file), o.baseUrl);
  return { a, t: Auth.msalAccessToken(a.sessionStorage, scope) };
}

async function main(argv) {
  const o = parseArgs(argv);
  if (o.cmd === 'save') return save(o);
  if (o.cmd === 'token') {
    const { t } = tokenOf(o, o.apiScope);
    if (!t.token) throw new Error(t.reason);
    process.stdout.write(t.token);
    return;
  }
  const { a, t } = tokenOf(o, o.apiScope || '');
  console.log(`${o.file}: valid for ${a.origin}, saved ${a.savedAt}, ${Object.keys(a.sessionStorage).length} sessionStorage keys`);
  if (o.apiScope) console.log(t.token ? `access token for ${o.apiScope} expires ${new Date(t.expiresOn * 1000).toISOString()}` : `no usable token: ${t.reason}`);
  if (o.apiScope && !t.token) process.exitCode = 1;
}

module.exports = { parseArgs, refusePath, writeAuth };

if (require.main === module) {
  main(process.argv.slice(2)).catch(e => { console.error(`${e.message}\n${/^(first|--)/.test(e.message) ? USAGE : ''}`.trim()); process.exit(1); });
}
