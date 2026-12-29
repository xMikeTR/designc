'use strict';
// Experimental standalone compiler; no gate integration, external commands, or overwrites.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { compileIR } = require('./ir.cjs');
const { generateScenarios } = require('./paths.cjs');
const { emitGuard } = require('./guard.cjs');
const { emitP } = require('./p.cjs');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';

function readText(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.size > 1024 * 1024) throw Error('Expected a regular input file (up to 1 MiB).');
  return fs.readFileSync(file, 'utf8');
}
function readInputs(options) {
  const agents = options.model
    ? require('../renderer/core.js').handoverAgents(readText(options.model))
    : JSON.parse(readText(options.agents));
  return { agents, behaviour: JSON.parse(readText(options.behaviour)) };
}
function compileBundle(agents, behaviour) {
  const ir = compileIR(agents, behaviour);
  const scenarios = generateScenarios(ir);
  const files = [
    { path: 'ir.json', text: json(ir) },
    { path: 'guard.cjs', text: emitGuard(ir) },
    { path: 'scenarios.json', text: json(scenarios) },
    ...emitP(ir),
  ];
  const entries = new Set();
  for (const file of files) {
    if (typeof file.text !== 'string' || typeof file.path !== 'string' ||
      !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+$/.test(file.path) ||
      file.path.split('/').some(s => s === '.' || s === '..') || entries.has(file.path))
      throw Error('Compiler produced an invalid or duplicate artifact path.');
    entries.add(file.path);
  }
  files.push({ path: 'manifest.json', text: json({
    schema: 'designc.agent.behaviour.bundle/1', designHash: ir.designHash,
    advisory: true, files: Object.fromEntries(files.map(f => [f.path, sha(f.text)])),
  }) });
  return { ir, scenarios, files };
}
function writeBundle(bundle, dir) {
  const out = path.resolve(dir);
  // Never overwrite or merge into an existing directory (including a registry).
  fs.mkdirSync(out);
  try {
    for (const { path: rel, text } of bundle.files) {
      const file = path.join(out, rel);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text, { flag: 'wx' });
    }
  } catch (error) {
    // Preserve partial work for inspection rather than deleting an untrusted path.
    throw Error('Could not write fresh output directory; partial artifacts may exist.', { cause: error });
  }
}
function options(argv, allowed, required) {
  const out = Object.create(null);
  for (let i=0; i<argv.length; i+=2) {
    const key = argv[i].startsWith('--') ? argv[i].slice(2) : '';
    if (!allowed.includes(key) || Object.hasOwn(out, key) || !argv[i+1] || argv[i+1].startsWith('--'))
      throw Error('Invalid or duplicate option: ' + argv[i]);
    out[key] = argv[i+1];
  }
  if (required.some(key => !out[key]) || Boolean(out.model) === Boolean(out.agents))
    throw Error('Provide exactly one of --model or --agents and the required options.');
  return out;
}
module.exports = { compileBundle, writeBundle, readInputs, options };
if (require.main === module) {
  try {
    const opts = options(process.argv.slice(2), ['model','agents','behaviour','out'], ['behaviour','out']);
    const {agents, behaviour} = readInputs(opts);
    const bundle = compileBundle(agents, behaviour);
    writeBundle(bundle, opts.out);
    console.log(json({ designHash: bundle.ir.designHash, files: bundle.files.map(f => f.path), scenarioCount: bundle.scenarios.scenarios.length, advisory: true }));
  } catch (err) {
    console.error('Agent behaviour compiler: ' + err.message);
    process.exitCode = 1;
  }
}
