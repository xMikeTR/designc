'use strict';
// "Is each security scanner installed?" for the Set up page. Runs each program (the same one the scan would run, audit/security.js exe())
// with a harmless version argument, in parallel, and says: installed (with the version number if one is printed), missing, or failed
// (with a one-line reason). Never prints raw output. cwd is the home folder, never the opened folder, so a program named like a scanner
// inside the folder cannot be picked up (Windows looks in the current folder first). Nothing is installed.
const os = require('os');
const { execFile } = require('child_process');
const { exe, SECURITY_TOOLS } = require('./security.js');

const VERSION_ARGS = { gitleaks: ['version'], osv: ['--version'], semgrep: ['--version'] };
const TIMEOUT_MS = 20000;
const defaultRun = (cmd, args, opts) => new Promise((resolve, reject) => execFile(cmd, args, opts, (err, stdout, stderr) => (err ? reject(err) : resolve({ stdout, stderr }))));
const reasonOf = e => (e && e.killed ? `did not answer in ${TIMEOUT_MS / 1000} seconds` : e && e.code != null && typeof e.code === 'number' ? `exited with code ${e.code}` : `could not start (${String((e && e.code) || 'unknown error')})`);

async function checkOne(tool, env, run) {
  // semgrep otherwise asks the internet whether it is out of date
  const opts = { cwd: os.homedir(), env: tool === 'semgrep' ? { ...env, SEMGREP_ENABLE_VERSION_CHECK: '0', SEMGREP_SEND_METRICS: 'off' } : env, timeout: TIMEOUT_MS, windowsHide: true, maxBuffer: 1024 * 1024, encoding: 'utf8' };
  try {
    const r = await run(exe(tool, env), VERSION_ARGS[tool], opts);
    const m = /\d+\.\d+(?:\.\d+)?/.exec(`${r.stdout || ''}\n${r.stderr || ''}`);
    return { tool, state: 'installed', ...(m ? { version: m[0] } : {}) };
  } catch (e) {
    if (e && e.code === 'ENOENT') return { tool, state: 'missing' };
    return { tool, state: 'failed', reason: reasonOf(e) };
  }
}

// -> [{tool, state: 'installed'|'missing'|'failed', version?, reason?}] in the order gitleaks, osv, semgrep.
const check = ({ env = process.env, run = defaultRun } = {}) => Promise.all(SECURITY_TOOLS.map(t => checkOne(t, env, run)));

module.exports = { check, VERSION_ARGS };
