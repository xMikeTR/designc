// designc desktop: the only code that starts the CLIs of external systems (az, snow, newrelic). Main process, no Electron, no dependencies.
// What to run comes from renderer/integrations/ (fixed read-only queries); this file only runs it: execFile with an argv array, no shell, our
// environment untouched (the CLI's own login). A program that is not in the registry is refused before any process starts.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const Registry = require('./renderer/integrations/index.js');

// az is az.cmd on Windows, which execFile cannot start without a shell: run the Python that ships with az instead.
// env = {platform, env, exists}: injectable for tests.
const cliPath = (file, args, { platform = process.platform, env = process.env, exists = fs.existsSync } = {}) => {
  if (platform !== 'win32' || file !== 'az') return [file, args];
  // az.cmd itself runs "%~dp0..\python.exe" -IBm azure.cli: find az.cmd on PATH (covers per-user and winget installs), then the usual machine-wide places
  const onPath = String(env.PATH || '').split(path.delimiter).filter(d => d && exists(path.join(d, 'az.cmd'))).map(d => path.join(d, '..', 'python.exe'));
  const machine = [env.ProgramFiles, env['ProgramFiles(x86)']].filter(Boolean).map(b => path.join(b, 'Microsoft SDKs', 'Azure', 'CLI2', 'python.exe'));
  for (const py of [...onPath, ...machine]) if (exists(py)) return [py, ['-IBm', 'azure.cli', ...args]];
  return [file, args];
};

// run(file, args, {timeout}) -> Promise<{stdout}>; rejects (starting nothing) when file is not a registered program. opts.execFile: injectable for tests.
const run = (file, args, { timeout, execFile: exec = execFile } = {}) => new Promise((resolve, reject) => {
  if (!Registry.exes().includes(file)) return reject(new Error(`not an integration program: ${String(file).slice(0, 40)}`));
  const [exe, argv] = cliPath(file, args);
  exec(exe, argv, { timeout, maxBuffer: 128 * 1024 * 1024, windowsHide: true, encoding: 'utf8' }, (err, stdout, stderr) => {
    if (err) return reject(Object.assign(new Error(err.killed ? `${file} timed out` : err.message), { code: err.code, stderr: String(stderr || '') }));
    resolve({ stdout });
  });
});

// The setup steps of a system (renderer/integrations/<id>.js `setup`): is the CLI there, what can it connect to, is it signed in, and the designc.json patch for a choice.
// step: probe | discover | status (optional) | configure. -> {ok, result} | {notInstalled: true} (no such program) | {error}. `configure` runs nothing. opts.execFile: injectable for tests.
const STEPS = ['probe', 'discover', 'status', 'configure'];
const firstLine = (text, fallback) => (String(text || '').split('\n').map(l => l.trim()).find(Boolean) || fallback).slice(0, 300);
async function setup(id, step, input, opts = {}) {
  const sys = Registry.get(id), st = Registry.setupOf(id);
  if (!sys || !st) return { error: `no setup for: ${String(id).slice(0, 40)}` };
  if (!STEPS.includes(step) || !st[step]) return { error: `unknown setup step: ${String(step).slice(0, 40)}` };
  try {
    if (step === 'configure') return { ok: true, result: st.configure(input) };
    const c = st[step].cmd(input);   // throws on a name outside the pattern, before anything starts
    const { stdout } = await run(c.file, c.args, { timeout: st.timeouts[step], execFile: opts.execFile });
    return { ok: true, result: st[step].read(stdout) };
  } catch (e) {
    if (e && e.code === 'ENOENT') return { notInstalled: true };
    return { error: (st.hint && st.hint(e && e.stderr)) || firstLine(e && e.stderr, (e && e.message) || 'failed') };   // a known stderr gets the system's plain sentence
  }
}
// [{id, label, exe, setup, words?, shows?, status?}]: what the Connect telemetry card lists
// a system with setup also carries the card's texts, the live key it shows, and whether it has a status step (Test)
const listed = s => { const st = Registry.setupOf(s.id), base = { id: s.id, label: s.label, exe: s.exe, setup: !!st }; return st ? { ...base, words: st.words, shows: st.shows, status: !!st.status } : base; };
const list = () => Registry.list().map(listed);
// IPC for the Connect telemetry card. No trust dialog on these steps, the same as llm-net.js running gcloud: the argv is fixed by designc (renderer/integrations/), the only
// input is a connection name the person clicked, checked against a pattern before it is used, and nothing is read from the repository. The pull itself stays behind calibrationLive.
function ipc(handle) {
  handle('integration:list', () => list());
  handle('integration:setup', (id, step, input) => setup(id, step, input));
}

module.exports = { run, cliPath, setup, list, ipc };
