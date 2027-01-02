/* designc desktop: the Connect telemetry card in Play's calibration bar. Classic script, shares the renderer's global scope with app.js and playview.js
   (loaded after both; nothing here runs at load except the two listeners).
   It lists the systems main knows (integration:list). For one with setup steps (all three: Snowflake, App Insights, New Relic) it runs probe, discover and (when the
   system has one) status through integration:setup and, on the system's "use" button, writes designc.json calibration.<id>.live itself: the button says exactly what it writes, so the click is the approval (like becomeBusinessOwner).
   The pull stays behind the calibrationLive gate. A system without setup shows where to set it up by hand. The texts, and the live key shown as connected, come from the system (setup.words, setup.shows).
   Every function here stays small on purpose: renderer files have no unit coverage, so the CRAP ratchet judges them at 0% (complexity 5 is the most that passes). */
const Connect = { id: 0, open: false, systems: [], cfg: {}, st: {} };
const connectButton = () => '<button type="button" data-connect="open" title="Find your signed-in CLI and write designc.json calibration for you">Connect telemetry</button>';
const connectBox = () => document.getElementById('plConnect');
const connectState = id => Connect.st[id] || {};
const connectName = s => (((s.conns || []).find(c => c.id === s.picked)) || { name: s.picked }).name;   // what the person picked, as the card names it
const connectLabel = id => (Connect.systems.find(x => x.id === id) || { label: id }).label;
const cnote = t => `<span class="note">${t}</span>`;
const cwarn = t => `<span class="warn">${esc(t)}</span>`;
const cdis = s => (s.busy ? ' disabled' : '');
// a system's extra picker (setup.extra, e.g. App Insights' gateway-logs workspace) keeps its own state under '<id>:<key>'; the IPC step is '<step>:<key>'
const connectSk = (id, key) => (key ? `${id}:${key}` : id);
const connectStepName = (step, key) => (key ? `${step}:${key}` : step);
const xsk = x => connectSk(x.id, x.key);
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);

// ---- what the card shows ----
function connectedNote(x) {
  const live = plain(Connect.cfg.calibration) && plain(Connect.cfg.calibration[x.id]) ? Connect.cfg.calibration[x.id].live : null, v = plain(live) ? live[x.shows] : undefined;
  return v === undefined ? '' : ' ' + cnote(`connected (${esc(v)})`);
}
const cwords = x => x.words || {};
function probePart(x, s) {
  const pr = s.probe;
  if (!pr) return s.error ? cwarn(s.error) : cnote(`looking for ${esc(x.exe)}...`);
  if (!pr.installed) return cnote(`${esc(x.exe)} not found: install the ${esc(x.label)} CLI, then reopen this card`);
  return `${cnote(`${esc(x.label)} CLI ${esc(pr.version)} found`)} <button type="button" data-connect="find" data-id="${esc(x.id)}"${cdis(s)}>${esc(cwords(x).find)}</button>`;
}
const connDetail = c => (c.detail ? ' ' + cnote(esc(c.detail)) : '');
const connItem = (x, s) => c => `<li><label><input type="radio" name="plConn-${esc(xsk(x))}" data-connect-pick="${esc(xsk(x))}" value="${esc(c.id)}"${s.picked === c.id ? ' checked' : ''}> ${esc(c.name)}${c.isDefault ? ' (default)' : ''}${connDetail(c)}</label></li>`;
function pickedButtons(x, s) {
  const id = esc(x.id), name = esc(connectName(s)), key = x.key ? ` data-key="${esc(x.key)}"` : '';
  const test = x.status ? ` <button type="button" data-connect="test" data-id="${id}" title="Checks that ${esc(x.exe)} is signed in for ${name}; it may open your browser to sign in"${cdis(s)}>Test</button>` : '';
  return test + ` <button type="button" data-connect="use" data-id="${id}"${key} title="Writes calibration.${id}.live for ${name} to designc.json"${cdis(s)}>${esc(cwords(x).use)}</button>`;
}
function connPart(x, s) {
  if (!s.conns) return '';
  if (!s.conns.length) return ' ' + cnote(cwords(x).empty);   // trusted static HTML from the module
  return `<ul class="pl-conns">${s.conns.map(connItem(x, s)).join('')}</ul>${s.picked ? pickedButtons(x, s) : ''}`;
}
const okText = t => ['account', 'subscription', 'user', 'role'].filter(k => t[k]).map(k => `${k} ${t[k]}`).join(', ') || 'signed in';
function testPart(s) {
  const t = s.test; if (!t) return '';
  if (t.ok) return ' ' + cnote(`OK: ${esc(okText(t))}`);
  return ' ' + cwarn(t.error || `not OK (${t.status || 'no status'})`);
}
function setupPart(x, s) {
  if (!s.probe || !s.probe.installed) return probePart(x, s);
  return probePart(x, s) + connPart(x, s) + testPart(s) + (s.error ? ' ' + cwarn(s.error) : '');
}
// one setup.extra picker of a system, shown as a second line of its row: same look as the main one, its own find / pick / use
function extraPart(x, e) {
  const y = { ...x, key: e.key, words: e.words, shows: e.shows, status: false }, s = connectState(xsk(y));
  const find = `<button type="button" data-connect="find" data-id="${esc(x.id)}" data-key="${esc(e.key)}"${cdis(s)}>${esc(e.words.find)}</button>`;
  return `<div class="pl-extra"><b>${esc(e.words.label)}</b>${connectedNote(y)} ${find}${connPart(y, s)}${s.error ? ' ' + cwarn(s.error) : ''}</div>`;
}
const extrasPart = x => (x.setup && connectState(x.id).probe && connectState(x.id).probe.installed ? (x.extra || []).map(e => extraPart(x, e)).join('') : '');
function connectRow(x) {
  const body = (x.setup ? setupPart(x, connectState(x.id)) : cnote(`set up by hand for now: designc.json calibration.${esc(x.id)}.live`)) + extrasPart(x);
  return `<li><b>${esc(x.label)}</b>${connectedNote(x)} ${body}</li>`;
}
function connectDraw() {
  const box = connectBox(); if (!box) return;
  box.innerHTML = Connect.open ? `<div class="pl-sug"><b>Connect telemetry</b> <button type="button" data-connect="close">Close</button><ul>${Connect.systems.map(connectRow).join('')}</ul></div>` : '';
}

// ---- what the buttons do ----
async function connectReadCfg() { try { const t = await readText('designc.json'); return t ? JSON.parse(t) : {}; } catch { return {}; } }
const connectCall = async (id, step, input, key) => { try { return await host.integrationSetup(id, connectStepName(step, key), input); } catch (e) { return { error: e.message }; } };
// what a step answered, put on the row's state; the result to go on with, or null
function connectLand(s, step, r) {
  if (r.notInstalled) { s.probe = { installed: false }; return null; }
  if (r.error) { if (step === 'status') s.test = { ok: false, error: r.error }; else s.error = r.error; return null; }
  return r.result;
}
// one setup step; ignored when the card was closed or reopened meanwhile
async function connectStep(id, step, input, key) {
  const run = Connect.id, sk = connectSk(id, key), s = (Connect.st[sk] = connectState(sk));
  s.busy = true; s.error = ''; connectDraw();
  const r = await connectCall(id, step, input, key);
  if (run !== Connect.id) return null;
  s.busy = false; const out = connectLand(s, step, r); connectDraw(); return out;
}
const connectShown = () => { const b = connectBox(); return Connect.open && !!b && !!b.firstChild; };
async function connectList() { try { return await host.integrationList(); } catch { return []; } }
async function connectProbe(x) { const r = await connectStep(x.id, 'probe'); if (r) { connectState(x.id).probe = r; connectDraw(); } }
async function connectOpen() {
  if (connectShown()) { Connect.open = false; Connect.id++; return connectDraw(); }
  Connect.open = true; const run = ++Connect.id; Connect.st = {}; Connect.systems = []; Connect.cfg = await connectReadCfg();
  Connect.systems = await connectList();
  if (run !== Connect.id) return;
  connectDraw(); await Promise.all(Connect.systems.filter(x => x.setup).map(connectProbe));
}
async function connectFind(id, key) {
  const sk = connectSk(id, key), s = (Connect.st[sk] = connectState(sk)), r = await connectStep(id, 'discover', undefined, key); if (!r) return;
  s.conns = r; s.picked = (r.find(c => c.isDefault) || r[0] || {}).id; s.test = null; connectDraw();
}
async function connectTest(id) {
  const s = connectState(id); s.test = null; const r = await connectStep(id, 'status', s.picked);
  if (r) { s.test = r; connectDraw(); }
}
// designc.json with calibration.<id>.live = { ...existing live, ...live }; every other key stays. Throws when a part on the way is not an object.
function objectAt(parent, key, label) {
  const v = parent[key] === undefined ? {} : parent[key];
  if (!plain(v)) throw new Error(`designc.json ${label} is not an object; fix it first.`);
  return v;
}
function connectMerge(cfg, id, live) {
  const cal = objectAt(cfg, 'calibration', 'calibration'), cur = objectAt(cal, id, `calibration.${id}`), old = objectAt(cur, 'live', `calibration.${id}.live`);
  return { ...cfg, calibration: { ...cal, [id]: { ...cur, live: { ...old, ...live } } } };
}
// false when designc.json is not valid JSON (readCfgFile says so, nothing is written)
async function connectSave(id, choice, key) {
  const r = await connectCall(id, 'configure', choice, key); if (r.error) throw new Error(`Cannot connect: ${r.error}`);
  const cfg = await readCfgFile(); if (!cfg) return false;
  const next = connectMerge(cfg, id, r.result.live);
  await host.write('designc.json', JSON.stringify(next, null, 2) + '\n'); Connect.cfg = next; return true;
}
async function connectUse(id, key) {
  const s = connectState(connectSk(id, key)); if (!s.picked) return;
  try { if (!await connectSave(id, s.picked, key)) return; } catch (e) { return toast(e.message, 'warning'); }
  connectDraw(); await playCalLoad(); PlayView.calKey = ''; playDraw();
  toast(`${connectLabel(id)}${key ? ' ' + key : ''} connected (${connectName(s)}). Refresh calibration pulls from it; the first pull asks you to approve the exact command.`);
}
const CONNECT_ACT = Object.assign(Object.create(null), { open: () => connectOpen(), close: () => connectOpen(), find: connectFind, test: connectTest, use: connectUse });
function connectClick(ev) {
  const b = ev.target.closest && ev.target.closest('[data-connect]');
  if (!b || !PlayView.rt) return;
  const act = CONNECT_ACT[b.dataset.connect]; return act ? act(b.dataset.id, b.dataset.key) : undefined;
}
function connectPick(ev) {
  const r = ev.target.closest && ev.target.closest('[data-connect-pick]'); if (!r) return;
  const s = connectState(r.dataset.connectPick); s.picked = r.value; s.test = null; connectDraw();
}
document.addEventListener('click', connectClick, true);   // capture: the run bar stops clicks before they bubble
document.addEventListener('change', connectPick, true);
