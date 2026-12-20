// designc desktop: what an agent may read. Main process, no Electron, no dependencies.
// Three layers on every agent read: the file must really sit (after symlinks) inside a base that main decided from the opened
// registry and its settings; it must not be a secret file even inside the base; and the text has obvious secrets masked.
const fs = require('fs');
const os = require('os');
const path = require('path');

// The real path of `abs`: symlinks resolved in the deepest part that exists, the rest appended.
function realish(abs) {
  const rest = [];
  let cur = path.resolve(abs);
  for (;;) {
    try { return path.join(fs.realpathSync(cur), ...rest.reverse()); } catch { /* not there yet */ }
    const up = path.dirname(cur);
    if (up === cur) return path.resolve(abs);
    rest.push(path.basename(cur)); cur = up;
  }
}
const within = (base, p) => p === base || p.startsWith(base.endsWith(path.sep) ? base : base + path.sep);

// Why a code folder from designc.json cannot be used for agent reads, or null. It must not be a filesystem root, the
// home folder (or a parent of it), or a parent of the registry: `codebase: ../..` would hand the agent the whole tree above.
function folderProblem(registry, folder, label = 'codebase') {
  const real = realish(path.resolve(registry, folder)), reg = realish(registry), home = realish(os.homedir());
  const why = reason => `designc will not let agents read ${label} "${folder}": it resolves to ${real}, ${reason}. Point ${label} at the project folder itself in designc.json.`;
  if (path.parse(real).root === real) return why('a filesystem root');
  if (within(real, home)) return why('your home folder or a parent of it');
  if (real !== reg && within(real, reg)) return why('a parent of the registry');
  return null;
}

// Secret files, matched on the path under the base. File names (case-insensitive) and folders at any depth.
const SECRET_NAMES = [/^\.env$/, /^\.env\.(?!example$|sample$).+/, /\.pem$/, /\.key$/, /^id_rsa/, /^id_ed25519/, /^\.npmrc$/, /^\.pypirc$/, /^\.netrc$/,
  /^\.git-credentials$/, /\.pfx$/, /\.p12$/, /^credentials.*\.json$/, /^secrets\..+/];
const SECRET_DIRS = new Set(['.aws', '.ssh', '.azure']);
function isSecretFile(rel) {
  const segs = String(rel).replace(/\\/g, '/').split('/').filter(s => s && s !== '.').map(s => s.toLowerCase());
  if (!segs.length) return false;
  const last = segs[segs.length - 1];
  if (segs.slice(0, -1).some(s => SECRET_DIRS.has(s)) || SECRET_DIRS.has(last)) return true;
  if (segs.length >= 2 && segs[segs.length - 2] === '.git' && last === 'config') return true;
  return SECRET_NAMES.some(rx => rx.test(last));
}
const REFUSED = 'refused: secret file. designc never shows credentials, keys or .env files to an agent.';

// The real path of `abs` when it is a file the agent may read inside one of `bases` (absolute folders main decided), else a throw.
// Both the name asked for and the name it really points at are checked against the deny list, so a symlink cannot rename a secret.
function readable(bases, abs) {
  if (typeof abs !== 'string' || !path.isAbsolute(abs)) throw new Error('refused: a full path inside the registry or codebase is needed');
  const real = realish(abs);
  for (const b of bases) {
    const rb = realish(b), lex = path.resolve(b);
    if (!within(rb, real)) continue;
    const lexRel = within(lex, path.resolve(abs)) ? path.relative(lex, path.resolve(abs)) : '';
    if (isSecretFile(path.relative(rb, real)) || (lexRel && isSecretFile(lexRel))) throw new Error(REFUSED);
    return real;
  }
  throw new Error('refused: outside the registry and codebase (symlinks are followed)');
}

// Mask obvious secrets in text on its way to an agent or model. Small on purpose: it catches the common shapes, not every secret.
const MASK = '[redacted]';
const REDACTIONS = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[redacted private key]'],
  [/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, MASK],
  [/\bsk-ant-[A-Za-z0-9_-]{16,}/g, MASK],
  [/\bsk-[A-Za-z0-9_-]{20,}/g, MASK],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/g, MASK],
  [/\bgithub_pat_[A-Za-z0-9_]{30,}/g, MASK],
  // password = "long value", secret: 'x', token=abc...; the name stays so the reader sees what was there.
  // The value must look like a secret (16+ chars, letters and digits, no `.`/`(`/`:`/`/`), so code such as
  // `token = tokenFactory.create()` or a token URL is left alone: an agent that reads a file to edit it must get real code.
  [/\b([A-Za-z0-9_.-]*(?:password|passwd|secret|token)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']?)(?=[A-Za-z0-9+=_!@#$%^&*-]*\d)(?=[A-Za-z0-9+=_!@#$%^&*-]*[A-Za-z])([A-Za-z0-9+=_!@#$%^&*-]{16,})(?=["'`\s,;]|$)/gim, `$1${MASK}`],
];
function redact(text) {
  let t = String(text);
  for (const [rx, to] of REDACTIONS) t = t.replace(rx, to);
  return t;
}

module.exports = { realish, folderProblem, isSecretFile, readable, redact, REFUSED };
