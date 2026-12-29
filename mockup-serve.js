// The mockup: protocol (main process). Serves only generated mockup pages: mockup://m/<name>?state=<state>[&real=1], where
// <name> is a screen-style name (lower case, digits, hyphens; no slash, dot or percent, so nothing can leave mockups/).
// It reads mockups/<name>/spec.json and the pack (ui/pack/{components,templates}) from the open registry and returns
// renderer/mockup.js's page. Nothing is written. Pure of Electron, so tests call serve() directly.
const fs = require('fs');
const path = require('path');
const { confine } = require('./paths');
const Mockup = require('./renderer/mockup.js');
const Ui = require('./renderer/ui.js');

const read = (root, rel) => fs.readFileSync(confine(root, rel), 'utf8');
function readDir(root, rel) {
  let names = [];
  try { names = fs.readdirSync(confine(root, rel)).filter(n => n.endsWith('.json')).sort(); } catch { return []; }
  const out = [];
  for (const n of names) { try { out.push(JSON.parse(read(root, `${rel}/${n}`))); } catch { /* the pack check reports it */ } }
  return out;
}
const text = (status, body) => ({ status, headers: { 'content-type': 'text/plain; charset=utf-8' }, body });
const NO_STORE = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };

// serve(root, url): {status, headers, body}. root null (no folder open) is a 404.
function serve(root, rawUrl) {
  let u;
  try { u = new URL(rawUrl); } catch { return text(400, 'Bad mockup URL'); }
  if (u.protocol !== 'mockup:' || u.hostname !== 'm') return text(404, 'Not a mockup');
  const m = /^\/([a-z][a-z0-9-]*)$/.exec(u.pathname);
  if (!m || !root) return text(404, 'Not a mockup');
  const name = m[1];
  let spec;
  try { spec = JSON.parse(read(root, Mockup.specPath(name))); } catch { return text(404, `No mockup named ${name}`); }
  const state = u.searchParams.get('state');
  if (u.searchParams.get('real') === '1') {
    let url = null;
    try { const s = JSON.parse(read(root, 'designc.json')); url = s && s.ui && s.ui.preview && s.ui.preview.url; } catch { /* none */ }
    if (typeof url !== 'string') return text(404, 'designc.json has no ui.preview.url');
    const checked = Mockup.checkDraft(name, spec, Ui);
    if (checked.error) return text(400, checked.error);
    const r = Mockup.relayPage(spec, state, url);
    if (r.error) return text(400, r.error);
    return { status: 200, headers: { ...NO_STORE, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': r.csp }, body: r.html };
  }
  const components = [...readDir(root, 'ui/pack/components'), ...readDir(root, 'ui/components')];
  const templates = [...readDir(root, 'ui/pack/templates'), ...readDir(root, 'ui/templates')];
  const r = Mockup.render({ spec, components, templates, state, name });
  return { status: 200, headers: { ...NO_STORE, 'content-type': 'text/html; charset=utf-8', 'content-security-policy': Mockup.PAGE_CSP }, body: r.html };
}

module.exports = { serve };
