/* designc integrations: designc reaching OUT to an external system. One file per system in this folder (snowflake.js, appinsights.js,
   newrelic.js), each a pure object (no process, no disk, no network; Node only, main process) and this registry over them. The top-level
   `integrations/` folder (the .NET sketches) is the opposite direction, things plugging IN to designc, and is not touched by this.

   Each system exports
     { id, label, exe, keys, limits, timeout,
       validate(raw)            -> {ok: true, cfg} | {ok: false, error}   strict check of designc.json calibration.<id>.live
       query(cfg, mapped, opts) -> [{file, args, display}]                the fixed read-only calls, in order (no free-text query, no extra argument)
       read(stdouts)            -> data                                    the CLI output as the export shape the calibration readers accept
       count(data)              -> number                                  rows/spans a pull holds
       notes(stdouts, cfg)      -> [sentence]                              limits reached, sampling }
   The program is the fixed `exe`, run with an argv array, never through a shell, by ../../integrations.js (which refuses any other program).

   The facade below keeps the API the live pull always had: EXE, LIMITS, validate(source, raw), plan(source, cfg, mapped, opts), summary(plan),
   timeoutOf(file), read, count, notes. list(), get(id) and exes() expose the registry.

   A system may also export `setup`, the steps that find and write its designc.json config (all three have it; a system without it is set up by hand):
     setup.probe.cmd() / .read(stdout)     is the CLI installed?         -> {installed, version}
     setup.discover.cmd() / .read(stdout)  what can I connect to?        -> [{id, name, isDefault?, detail?}]   id is what the card passes back to status and configure
     setup.status.cmd(id) / .read(stdout)  is it signed in? OPTIONAL     -> {ok, account?, user?, role?, warehouse?, subscription?}   (cmd may ignore id; no status: the card has no Test)
     setup.timeouts                        {probe, discover, status} in ms
     setup.configure(id)                   -> a designc.json patch {live: {...}}, never a whole file; validates the id, only keys of the system
     setup.words                           {find, empty, use}: the card's texts (`empty` is trusted static HTML from the module, the rest is escaped)
     setup.shows                           the live key the card shows as "connected (...)"
     setup.hint(stderr)                    OPTIONAL -> a plain sentence for a known stderr (not signed in, extension missing), or ''
     setup.extra                           OPTIONAL [{key, shows, timeout, words: {label, find, empty, use}, discover: {cmd(), read(stdout)}, configure(id)}]
                                           further pickers on the same card, each writing one more key of the same live block (App Insights: `workspace`, the Log Analytics
                                           workspace of the APIM gateway logs). The card runs them as the steps 'discover:<key>' and 'configure:<key>' (no probe or status of their own: the
                                           system's probe covers the CLI); configure(id) returns a patch {live: {<key>: ...}} that is MERGED into the existing live block, never replacing it.
                                           integration:list carries only {key, shows, words} of each (data, no functions). Keep the generic card generic: no system id checks.
   Every step is fixed argv; the only input is an id checked against a strict pattern. setupOf(id) returns it, or null. */
const systems = { snowflake: require('./snowflake.js'), appinsights: require('./appinsights.js'), newrelic: require('./newrelic.js') };

const get = id => (Object.prototype.hasOwnProperty.call(systems, id) ? systems[id] : null);
const list = () => Object.values(systems);
const setupOf = id => (get(id) && get(id).setup) || null;
const exes = () => list().map(s => s.exe);
const unknown = source => new Error(`unknown calibration source: ${String(source).slice(0, 40)}`);
const need = source => { const s = get(source); if (!s) throw unknown(source); return s; };

const EXE = Object.fromEntries(list().map(s => [s.id, s.exe]));
const LIMITS = { appinsightsRows: systems.appinsights.limits.rows, snowflakeRows: systems.snowflake.limits.rows, newrelicRows: systems.newrelic.limits.rows };

// raw: designc.json calibration.<source>.live. {ok: true, cfg} with defaults filled, or {ok: false, error}.
function validate(source, raw) {
  const s = get(source); if (!s) return { ok: false, error: unknown(source).message };
  return s.validate(raw);
}
// mapped: {warehouses: [names], services: [names]} the design's d.telemetry.* properties claim; they narrow the query. A name outside the pattern drops the narrowing (more data, never a free-text query).
function plan(source, rawCfg, mapped = {}, opts = {}) {
  const s = get(source), v = validate(source, rawCfg); if (!v.ok) throw new Error(v.error);
  return s.query(v.cfg, mapped, opts);
}
// What the approval dialog shows: the first command in full, every command of another kind in full (App Insights + a gateway workspace: az monitor log-analytics query),
// and how many more follow that only differ from a shown one in the table or the dates.
const kindOf = c => c.args.slice(0, 3).join(' ');
function summary(p) {
  const shown = [p[0], ...p.slice(1).filter(c => kindOf(c) !== kindOf(p[0]))], rest = p.length - shown.length;
  return shown.map(c => c.display).join('\n\n') + (rest ? `\n\n...and ${rest} more call${rest === 1 ? '' : 's'} like it, for other days` : '');
}
const timeoutOf = file => (list().find(s => s.exe === file) || { timeout: 5 * 60000 }).timeout;
const read = (source, stdouts) => need(source).read(stdouts);
const count = (source, data) => need(source).count(data);
const notes = (source, stdouts, cfg = {}) => (get(source) ? get(source).notes(stdouts, cfg) : []);
// the system's plain sentence for a known stderr (setup.hint), or '': the live pull shows it in place of the raw first line
const hint = (source, stderr) => { const st = setupOf(source); return (st && st.hint && st.hint(stderr)) || ''; };

const m = { systems, list, get, setupOf, exes, EXE, LIMITS, validate, plan, summary, timeoutOf, read, count, notes, hint };
module.exports = m;
