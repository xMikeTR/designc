'use strict';
const { execFile } = require('node:child_process');
const path = require('node:path');
const { childEnv } = require('./paths');
const FactoryCheck = require('./renderer/factorycheck');

const validId = id => typeof id === 'string' && /^[a-f0-9]{32}$/.test(id);
const unavailable = message => ({ unavailable: message });
const statuses = new Set(['starting', 'ready', 'stopped', 'failed', 'interrupted']);
const sandboxes = new Set(['docker', 'local']);
const validationStatuses = new Set(['pending', 'running', 'passed', 'failed', 'could_not_run', 'stale']);
const validationFields = ['name', 'status', 'revision', 'inputHash', 'harnessHash', 'modelRevision', 'durationMs', 'exitCode', 'message'];
const sha256 = value => typeof value === 'string' && value.length === 64 && /^[a-f0-9]+$/.test(value);
const nonnegativeInt = value => Number.isSafeInteger(value) && value >= 0;
const validationUnavailable = 'Factory returned an invalid source check status. Check the Factory version and refresh.';

function safeModelInput(value) {
  if (typeof value !== 'string' || value.length > 512 ||
      /^\p{White_Space}|\p{White_Space}$|[\\:*?"<>|\p{Cc}]/u.test(value)) return false;
  return value.split('/').every(part => {
    if (!part || part.endsWith('.') || part.endsWith(' ') || part.toLowerCase() === '.git') return false;
    if (process.platform !== 'win32') return true;
    const name = part.split('.')[0].trimEnd();
    return !part.includes('~') && !/^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[0-9¹²³])$/i.test(name);
  });
}

function parseValidation(value) {
  if (!value || Array.isArray(value) || typeof value !== 'object') return null;
  const bound = Object.hasOwn(value, 'modelInput');
  if (Object.keys(value).length !== validationFields.length + Number(bound) ||
      !validationFields.every(key => Object.hasOwn(value, key)) || (bound && !safeModelInput(value.modelInput)) ||
      typeof value.name !== 'string' || !value.name.trim() || value.name.length > 200 ||
      !validationStatuses.has(value.status) || !nonnegativeInt(value.revision) ||
      (value.inputHash !== null && !sha256(value.inputHash)) || !sha256(value.harnessHash) ||
      (value.modelRevision !== null && !sha256(value.modelRevision)) ||
      (value.durationMs !== null && !nonnegativeInt(value.durationMs)) ||
      (value.exitCode !== null && (!Number.isInteger(value.exitCode) || value.exitCode < -2147483648 || value.exitCode > 2147483647)) ||
      (value.message !== null && (typeof value.message !== 'string' || value.message.length > 1000))) return null;
  if (value.status === 'passed' && (value.inputHash === null || value.exitCode !== 0 || value.durationMs === null ||
      (bound && value.modelRevision === null))) return null;
  return value;
}

function command(dispatch, repo, id) {
  if (!validId(id)) return { error: 'Use the 32-character session ID printed by Factory.' };
  const d = FactoryCheck.derive(dispatch);
  if (d.error) return d;
  return { exe: d.exe, args: [...d.args.slice(0, -1), 'dev-session-status', '--repo', repo, '--session', id, '--json'] };
}

function browserUrl(value) {
  const match = typeof value === 'string' && /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/$/.exec(value);
  return match && Number(match[1]) >= 1024 && Number(match[1]) <= 65535 ? value : null;
}

function parse(stdout, repo, id) {
  const invalid = () => unavailable('Factory returned an invalid session status. Use a compatible Factory version.');
  let value;
  try { value = JSON.parse(stdout); } catch { return invalid(); }
  if (!value || value.schemaVersion !== 1 || value.sessionId !== id ||
      typeof value.repo !== 'string' || !path.isAbsolute(value.repo) || path.relative(repo, value.repo) !== '' ||
      !statuses.has(value.status) || !sandboxes.has(value.sandbox)) return invalid();
  const validation = value.validation == null ? null : parseValidation(value.validation);
  return {
    sessionId: id,
    status: value.status,
    sandbox: value.sandbox,
    worktree: typeof value.worktree === 'string' ? value.worktree.slice(0, 4096) : null,
    commit: typeof value.commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value.commit) ? value.commit : null,
    message: typeof value.message === 'string' ? value.message.slice(0, 1000) : null,
    updatedAt: typeof value.updatedAt === 'string' && Number.isFinite(Date.parse(value.updatedAt)) ? value.updatedAt : null,
    url: value.status === 'ready' && value.sandbox === 'local' ? browserUrl(value.url) : null,
    ...(validation ? { validation } : value.validation == null ? {} : { validationUnavailable }),
  };
}

async function status(cmd, { registry, repo, id }, run = execFile) {
  return new Promise(resolve => {
    run(cmd.exe, cmd.args, {
      cwd: registry, windowsHide: true, timeout: 15000,
      encoding: 'utf8', maxBuffer: 64 * 1024, env: childEnv(process.env),
    }, (error, stdout) => {
      if (error?.code === 'ENOENT') return resolve(unavailable('The configured Factory command was not found.'));
      if (error?.killed) return resolve(unavailable('The Factory status command timed out.'));
      if (error) return resolve(unavailable('Factory could not read this session. Check the original source folder, session ID and Factory version.'));
      resolve(parse(stdout, repo, id));
    });
  });
}

/* The open action. A status poll already in flight may predate the click, so wait for it to finish and read again.
   The reply always carries the refreshed snapshot, apart from the browser-action error, so the panel can show a
   stopped session even when opening is refused. Reply: { snapshot, ok } or { snapshot, unavailable }. */
async function open({ session, current, read, openExternal }) {
  while (session?.pending) { try { await session.pending; } catch { /* the poll's own error is not this read's */ } }
  const snapshot = await read(session);
  if (!current() || !snapshot.url) {
    return { snapshot, unavailable: snapshot.unavailable || 'Factory is not reporting a ready local preview.' };
  }
  try { await openExternal(snapshot.url); return { snapshot, ok: true }; }
  catch { return { snapshot, unavailable: 'Could not open the preview in your browser.' }; }
}

module.exports = { validId, command, status, open };
