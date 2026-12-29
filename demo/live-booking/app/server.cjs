'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const host = '127.0.0.1';
const port = Number(process.env.PORT);
if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('Set PORT to the port assigned by Factory.');
}

const authority = `${host}:${port}`;
const origin = `http://${authority}`;
const routes = new Map([
  ['/', ['index.html', 'text/html']],
  ['/preview.html', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.js', ['app.js', 'text/javascript']],
]);
const binding = require(process.argv[2]);
const report = process.argv[3];
const session = binding.createSession(__dirname, () => {
  try {
    const row = JSON.parse(fs.readFileSync(report, 'utf8'));
    if (row.runtime !== 'ready') return null;
    process.kill(row.owner, 0);
    process.kill(row.launcher, 0);
    return row.validation;
  } catch { return null; }
});

function readFile(name) {
  const file = path.join(__dirname, name);
  if (!fs.lstatSync(file).isFile()) return null;
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    return fs.fstatSync(fd).isFile() ? fs.readFileSync(fd, 'utf8') : null;
  } finally {
    fs.closeSync(fd);
  }
}

function send(response, status, type, body) {
  response.writeHead(status, {
    'Content-Type': `${type}; charset=utf-8`,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  response.end(body);
}

function sendJson(response, body) {
  send(response, 200, 'application/json', JSON.stringify(body));
}

async function changeApproval(request, response) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    return send(response, 415, 'text/plain', 'Expected JSON');
  }
  let body = '';
  for await (const chunk of request) {
    if (body.length + chunk.length > 512) return send(response, 413, 'text/plain', 'Request too large');
    body += chunk;
  }
  let want;
  try { want = JSON.parse(body); }
  catch { return send(response, 400, 'text/plain', 'Invalid JSON'); }
  const view = session.status();
  if (!['passed', 'failed'].includes(view.status) || !view.approval) {
    return send(response, 409, 'text/plain', 'Booking rule unavailable');
  }

  const before = binding.snapshot(__dirname);
  const text = before.model.toString('utf8');
  const rule = binding.approvalOf(text);
  if (!rule || before.inputHash !== view.inputHash || !Buffer.from(text).equals(before.model)) {
    return send(response, 409, 'text/plain', 'Booking rule changed');
  }
  // The browser names the rule it was shown; refuse before writing if the file has moved on.
  const approval = rule.value === 'human' ? 'none' : 'human';
  if (want?.revision !== view.revision || want.inputHash !== view.inputHash || want.modelRevision !== view.modelRevision
      || want.approval !== approval || rule.value !== want.from) {
    return send(response, 409, 'text/plain', 'Booking rule changed');
  }
  const updated = text.slice(0, rule.offset) + approval + text.slice(rule.offset + rule.value.length);
  const temporaryDirectory = fs.mkdtempSync(path.join(__dirname, '.booking-'));
  try {
    const temporaryFile = path.join(temporaryDirectory, 'workspace.dsl');
    fs.writeFileSync(temporaryFile, updated, { flag: 'wx' });
    if (binding.snapshot(__dirname).inputHash !== before.inputHash) {
      return send(response, 409, 'text/plain', 'Booking rule changed');
    }
    fs.renameSync(temporaryFile, path.join(__dirname, binding.modelInput));
  } finally {
    fs.rmSync(temporaryDirectory, { recursive: true, force: true });
  }
  sendJson(response, { approval });
}

async function applyRevision(request, response) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
    return send(response, 415, 'text/plain', 'Expected JSON');
  }
  let body = '';
  for await (const chunk of request) {
    if (body.length + chunk.length > 512) return send(response, 413, 'text/plain', 'Request too large');
    body += chunk;
  }
  let revision;
  try { revision = JSON.parse(body); }
  catch { return send(response, 400, 'text/plain', 'Invalid JSON'); }
  if (!session.apply(revision)) return send(response, 409, 'text/plain', 'No matching passing revision');
  sendJson(response, { appliedRevision: session.appliedRevision() });
}

function handle(request, response) {
  if (request.method === 'POST' && ['/apply', '/change'].includes(request.url)) {
    if (request.headers.host !== authority || request.headers.origin !== origin || request.headers['x-demo'] !== 'booking') {
      return send(response, 403, 'text/plain', 'Forbidden');
    }
    return request.url === '/apply' ? applyRevision(request, response) : changeApproval(request, response);
  }
  if (request.method !== 'GET') return send(response, 404, 'text/plain', 'Not found');
  if (request.url === '/status') return sendJson(response, session.status());

  const asset = routes.get(request.url);
  if (!asset) return send(response, 404, 'text/plain', 'Not found');
  const [file, type] = asset;
  const body = readFile(file);
  if (body === null) return send(response, 404, 'text/plain', 'Not found');
  if (file !== 'app.js') return send(response, 200, type, body);

  const guard = session.guard();
  const guardScript = `(() => {\n'use strict';\nconst module = { exports: {} };\n${guard}\nwindow.bookingGuard = module.exports; window.bookingGuard.appliedRevision = ${session.appliedRevision()};\n})();\n`;
  send(response, 200, type, guardScript + body);
}

http.createServer(async (request, response) => {
  try {
    await handle(request, response);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ELOOP') {
      send(response, 404, 'text/plain', 'Not found');
      return;
    }
    console.error(error);
    send(response, 500, 'text/plain', 'Booking server error');
  }
}).listen(port, host);
