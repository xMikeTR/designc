'use strict';
// Each run starts a disposable copy with a local Node server and an advisory check.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const net = require('node:net');
const { spawn, execFileSync } = require('node:child_process');
const { createInterface } = require('node:readline');
const { childEnv } = require('../../paths');
const { modelInput, inputs, messages, withoutGitRepoVars, gitAttributes } = require('./binding.cjs');

const designc = path.resolve(__dirname, '../..');
const electron = process.argv.includes('--designc') ? require('electron') : null;
const factory = path.resolve(process.env.FACTORY_DLL ||
  path.join(designc, '../../System2/factory-augmented/src/Factory.S2/bin/Debug/net9.0/factory-s2.dll'));
if (!fs.existsSync(factory)) throw Error('Set FACTORY_DLL to the compiled factory-s2.dll. See demo/live-booking/README.md.');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designc-booking-'));
const repo = path.join(root, 'booking');
const report = path.join(root, 'check-result.json');
const binding = require.resolve('./binding.cjs');
const quote = value => "'" + value.replaceAll("'", "'\\''") + "'";
const env = { ...withoutGitRepoVars(childEnv(process.env)), FACTORY_STATE_DIR: path.join(root, 'state') };
const write = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
const demo = path.join(__dirname, '../agent-assurance');
fs.cpSync(path.join(__dirname, 'app'), repo, { recursive: true });
for (const name of inputs) {
  const from = name.startsWith('agent-assurance/') ? path.join(designc, name) : path.join(demo, path.basename(name));
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.copyFileSync(from, path.join(repo, name));
}
fs.writeFileSync(path.join(repo, '.gitignore'), '/registry/designc.json\n/registry/mockups/\n');
fs.writeFileSync(path.join(repo, '.gitattributes'), gitAttributes);
const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.autocrlf=false', ...args], { cwd: repo, env });
git('init', '-q', '--template=', '-b', 'main');
git('add', '-A');
git('-c', 'user.name=Booking demo', '-c', 'user.email=demo@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Sample booking');

const profile = path.join(root, 'check.json');
write(profile, {
  name: 'Booking authorization scenarios',
  command: 'node ' + quote(binding),
  inputs, modelInput, exitMessages: messages,
});
function prepareRegistry(registry, row) {
  const draft = path.join(registry, 'mockups/flight');
  fs.mkdirSync(draft, { recursive: true });
  write(path.join(draft, 'spec.json'), {
    screen: 'flight', component: 'Flight', intent: 'Review a proposed booking and its approval outcome.',
    template: 'list-detail', status: 'minted', data: {},
    slots: { header: [{ id: 'heading', component: 'PageHeader', props: { title: 'Flight itinerary' } }] },
    states: { pending: { initial: true }, approved: { description: 'Human approved' }, denied: { description: 'Human declined' } },
    transitions: [],
  });
  write(path.join(registry, 'designc.json'), {
    model: 'workspace.dsl', codebase: row.worktree,
    dispatch: { check: 'dotnet "' + factory + '" check' },
    ui: { preview: { url: row.url + 'preview.html' } },
  });
}

const socket = net.createServer();
socket.listen(0, '127.0.0.1', () => {
  const port = socket.address().port;
  socket.close(() => start(port));
});

function start(port) {
  const owner = spawn('dotnet', [factory, 'dev-session', '--repo', repo, '--port', String(port),
    '--command', 'exec node server.cjs ' + quote(binding) + ' ' + quote(report), '--check-profile', profile],
    { env: { ...env, FACTORY_SANDBOX: 'local' }, stdio: ['ignore', 'pipe', 'inherit'] });
  let started = false;
  const stop = () => { if (owner.exitCode == null && !owner.killed) owner.kill('SIGINT'); };
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, stop);
  owner.on('exit', code => { process.exitCode = code ?? 1; });
  createInterface({ input: owner.stdout }).on('line', line => {
    const row = JSON.parse(line);
    if (!row.worktree) return;
    const { status, revision } = row.validation;
    if (row.validation.modelInput !== modelInput && row.status === 'ready') {
      console.error('Rebuild Factory with saved model input support.');
      stop();
      return;
    }
    write(report + '.tmp', { owner: owner.pid, launcher: process.pid, runtime: row.status, validation: row.validation });
    fs.renameSync(report + '.tmp', report);
    console.log('Factory', row.status, '· check', status, '· revision', revision);
    if (started || row.status !== 'ready') return;
    started = true;
    const registry = path.join(row.worktree, 'registry');
    prepareRegistry(registry, row);
    console.log('Open', row.url, '\nSession', row.sessionId, '\nSource folder', repo,
      '\nEditable copy', row.worktree, '\nRegistry', registry, '\nPress Ctrl+C to stop.');
    if (electron) {
      // The settings filter strips AUTH variables. Only the desktop needs the X11 cookie path.
      const desktop = { ...env, XAUTHORITY: process.env.XAUTHORITY };
      spawn(electron, [designc, '--user-data-dir=' + path.join(root, 'profile'), registry],
        { env: desktop, stdio: 'inherit' }).on('error', error => console.error(error.message));
    }
  });
}
