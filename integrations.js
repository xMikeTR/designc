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

module.exports = { run, cliPath };
