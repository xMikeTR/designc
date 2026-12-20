// D4: agent reads are confined by real path, secret files are refused, obvious secrets are masked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const G = require('../read-guard');
const { AcpHub } = require('../acp');

const tmp = () => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'dc-guard-')));
function layout() {
  const top = tmp(), reg = path.join(top, 'reg'), code = path.join(top, 'code'), out = path.join(top, 'outside');
  for (const d of [reg, code, out, path.join(code, 'src'), path.join(code, '.ssh')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(code, 'src', 'a.js'), 'const a = 1;\n');
  fs.writeFileSync(path.join(code, '.env'), 'KEY=1\n');
  fs.writeFileSync(path.join(code, '.env.example'), 'KEY=\n');
  fs.writeFileSync(path.join(out, 'passwd.txt'), 'root\n');
  return { top, reg, code, out };
}
const hubFor = (reg, bases, problem = null) => new AcpHub({ getRoot: () => reg, getCodeBases: () => bases, codebaseProblem: () => problem, mcpServer: () => ({}), ui: async () => ({}) });
const read = (hub, p) => hub.handle('a', 'fs/read_text_file', { path: p });

test('normal reads still work, in the registry and in the codebase', async () => {
  const { reg, code } = layout();
  fs.writeFileSync(path.join(reg, 'designc.json'), '{}');
  const hub = hubFor(reg, [code]);
  assert.equal((await read(hub, path.join(code, 'src', 'a.js'))).content, 'const a = 1;\n');
  assert.equal((await read(hub, path.join(reg, 'designc.json'))).content, '{}');
  assert.equal((await read(hub, path.join(code, '.env.example'))).content, 'KEY=\n');
});

test('a symlink out of the base is refused, a symlink inside is followed', async () => {
  const { reg, code, out } = layout();
  fs.symlinkSync(out, path.join(code, 'link'));
  fs.symlinkSync(path.join(out, 'passwd.txt'), path.join(code, 'src', 'p.txt'));
  fs.symlinkSync(path.join(code, 'src', 'a.js'), path.join(code, 'alias.js'));
  const hub = hubFor(reg, [code]);
  await assert.rejects(read(hub, path.join(code, 'link', 'passwd.txt')), /outside/);
  await assert.rejects(read(hub, path.join(code, 'src', 'p.txt')), /outside/);
  assert.equal((await read(hub, path.join(code, 'alias.js'))).content, 'const a = 1;\n');
});

test('a symlink cannot hide a secret file under another name', async () => {
  const { reg, code } = layout();
  fs.symlinkSync(path.join(code, '.env'), path.join(code, 'notes.txt'));
  await assert.rejects(read(hubFor(reg, [code]), path.join(code, 'notes.txt')), /refused: secret file/);
});

test('deny list: refused inside the base, with a clear message and no content', async () => {
  const { reg, code } = layout();
  const hub = hubFor(reg, [code]);
  for (const f of ['.env', '.ssh/config']) await assert.rejects(read(hub, path.join(code, f)), /refused: secret file/);
  for (const f of ['.env.local', '.env.production', 'a.pem', 'tls.key', 'id_rsa', 'id_rsa.pub', 'id_ed25519', '.npmrc', '.pypirc', '.netrc', '.git-credentials', 'x.pfx', 'x.p12', 'credentials.json', 'credentials-prod.json', 'secrets.yaml', 'sub/.aws/credentials', 'sub/.azure/x', '.git/config'])
    assert.ok(G.isSecretFile(f), f);
  for (const f of ['.env.example', '.env.sample', 'src/a.js', 'keys.md', 'config', 'environment.ts', 'secrets-policy.md', 'a/.git/HEAD']) assert.ok(!G.isSecretFile(f), f);
  fs.writeFileSync(path.join(reg, '.env'), 'X=1');
  await assert.rejects(read(hub, path.join(reg, '.env')), /refused: secret file/);
});

test('codebase ../.. is refused with a reason; a sibling folder is fine', () => {
  const { top, reg, code } = layout();
  const deep = path.join(reg, 'sub'); fs.mkdirSync(deep);
  assert.match(G.folderProblem(deep, '../..'), /parent of the registry/);
  assert.match(G.folderProblem(reg, '..'), /will not let agents read codebase ".."/);
  assert.match(G.folderProblem(reg, path.parse(top).root), /filesystem root/);
  assert.match(G.folderProblem(reg, os.homedir()), /home folder/);
  assert.match(G.folderProblem(reg, path.dirname(os.homedir())), /home folder or a parent/);
  assert.equal(G.folderProblem(reg, '../code'), null);
  assert.equal(G.folderProblem(reg, 'sub'), null);
});

test('a codebase that is a symlink to a parent of the registry is refused too', () => {
  const { top, reg } = layout();
  fs.symlinkSync(top, path.join(top, 'up'));
  assert.match(G.folderProblem(reg, '../up'), /parent of the registry/);
});

test('with no usable code folder the agent can still read the registry but not the code', async () => {
  const { reg, code } = layout();
  fs.writeFileSync(path.join(reg, 'x.yaml'), 'a: 1');
  const hub = hubFor(reg, [], 'designc will not let agents read codebase "../..": a parent of the registry.');
  assert.equal((await read(hub, path.join(reg, 'x.yaml'))).content, 'a: 1');
  await assert.rejects(read(hub, path.join(code, 'src', 'a.js')), /outside the registry and codebase.*parent of the registry/);
});

test('redaction masks each pattern and leaves normal code alone', () => {
  const cases = {
    pem: '-----BEGIN RSA PRIVATE KEY-----\nMIIabc\n-----END RSA PRIVATE KEY-----',
    aws: 'AKIAIOSFODNN7EXAMPLE',
    ant: 'sk-ant-api03-abcdefghijklmnop1234',
    sk: 'sk-abcdefghijklmnopqrstuvwx',
    ghp: 'ghp_' + 'a'.repeat(36), gho: 'gho_' + 'b'.repeat(36), pat: 'github_pat_' + 'c'.repeat(40),
    pw: 'password = "hunter2hunter2hunter2"', secret: "client_secret: 'abc4efgh1jklmnop'", token: 'token=abcd3fghijk7mnopqrst',
  };
  for (const [k, v] of Object.entries(cases)) {
    const r = G.redact(`before\n${v}\nafter`);
    assert.match(r, /redacted/, k);
    assert.ok(r.startsWith('before\n') && r.endsWith('\nafter'), k);
    assert.ok(!/hunter2hunter2|AKIAIOSFODNN|abcdefghijklmnop|MIIabc|ghp_a/.test(r), k);
  }
  const code = 'const token = getToken();\nconst password = ask();\nif (password === "x") {}\nconst skip = "sk-short";\nfoo({ token: tok })\n';
  assert.equal(G.redact(code), code);
});

test('an ACP read masks secrets in the text', async () => {
  const { reg, code } = layout();
  fs.writeFileSync(path.join(code, 'src', 'cfg.js'), 'const k = "AKIAIOSFODNN7EXAMPLE";\n');
  assert.equal((await read(hubFor(reg, [code]), path.join(code, 'src', 'cfg.js'))).content, 'const k = "[redacted]";\n');
});

test('redaction leaves code that only names a token or password alone', () => {
  const { redact } = require('../read-guard');
  for (const line of ['this.tokenService = tokenServiceFactory.create()', 'const tokenUrl = "https://login.example.com/oauth2/token"',
    'const passwordPolicy = makePasswordPolicy(12)', 'secretName: kv-reinsurance-prod'])
    assert.equal(redact(line), line);
  assert.equal(redact('DB_PASSWORD=aB3dE5gH7jK9mN1pQ'), 'DB_PASSWORD=[redacted]');
});
