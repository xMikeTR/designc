// Cross-scanner linking: matches consumes against provides to produce edges, and reports
// anything that couldn't be matched.
// - queue: exact key match only (unchanged since slice 1).
// - http/hub: a consume matches a provide of the same kind when the normalised keys are equal,
//   or when the provide is a whole-segment prefix of the consume (longest wins). Matches are
//   grouped by provider deployable: exactly one -> one sync/realtime edge; more than one ->
//   tie-break by the consume's devTarget port against each candidate's element.ports, else one
//   unresolved entry naming every candidate and no edge; no match -> unresolved.
//   A provide that states its method (own property `method`: a verb, or null for any) is an endpoint: a call must equal its
//   full route and agree on the method (a call, or an endpoint, with no method matches any). Only a provide without a
//   `method` (a hub, a route known only by its prefix) is matched by prefix. A call whose route has endpoints but none for
//   its method is unresolved with the closest endpoint; the container edge stays but the call is not counted.
// - gateway: a keyed consume whose env is in opts.bindings goes consumer -> bound element ("Calls", HTTPS)
//   and the key's provider match becomes bound element -> provider ("Routes to"); no direct consumer edge.
// - bindings: a consume with no key (env-only: a hub/http var, or an unresolved "%Name%" queue
//   setting) whose env matches a key in opts.bindings links to the element with that binding's
//   name (created if it doesn't exist yet), with synthetic evidence pointing at designc.json.
function link(facts, opts = {}) {
  const { elements, consumes, provides } = facts;
  const nameOf = k => (elements.get(k) || { name: String(k) }).name;
  const keyOf = s => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const edges = [];
  // pair = { from: evidence, to: evidence|null, call?: string } pins the edge end to end for the
  // component layer; it is collected on e.pairs and never reaches facts.edges.
  const addEdge = (from, to, kind, label, tech, evidence, pair) => {
    let e = edges.find(x => x.from === from && x.to === to && x.kind === kind);
    if (!e) { e = { from, to, kind, label, tech, evidence: [] }; edges.push(e); }
    e.evidence.push(evidence);
    if (pair) (e.pairs = e.pairs || []).push(pair);
    return e;
  };
  const unresolved = [];
  const internal = []; // queue links whose send and receive sit in the same deployable
  const bindings = opts.bindings || {};

  const segsOf = k => String(k).split('/').filter(Boolean);
  const isProperPrefix = (provideKey, consumeKey) => {
    const pSegs = segsOf(provideKey), cSegs = segsOf(consumeKey);
    if (pSegs.length >= cSegs.length) return false;
    return pSegs.every((seg, i) => seg === cSegs[i]);
  };

  // An endpoint route against a call route, segment by segment. `{}` in an endpoint is any one segment of the call, `*` takes the rest;
  // `{}` in a call is a value only known at run time, so it never stands for a literal segment of an endpoint.
  const hasParam = seg => seg.includes('{}');
  const segHit = (e, c) => {
    if (e === c || e === '{}') return true;
    if (!hasParam(e) || hasParam(c)) return false;
    return new RegExp('^' + e.split('{}').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+') + '$').test(c);
  };
  const hit = (eSegs, cSegs) => {
    for (let i = 0; i < eSegs.length; i++) {
      if (eSegs[i] === '*') return true;
      if (i >= cSegs.length || !segHit(eSegs[i], cSegs[i])) return false;
    }
    return eSegs.length === cSegs.length;
  };
  const specificity = eSegs => eSegs.filter(x => !hasParam(x) && x !== '*').length * 2 + (eSegs.includes('*') ? 0 : 1);
  const GENERIC = /^(api|apis|rest|v\d+|odata|public|internal)$/;
  // how many leading segments an endpoint and a call share, 0 unless one of them is more than a generic first segment
  const sharedPrefix = (eSegs, cSegs) => {
    let n = 0, real = false;
    while (n < eSegs.length && n < cSegs.length && segHit(eSegs[n], cSegs[n])) { if (!hasParam(eSegs[n]) && !GENERIC.test(eSegs[n])) real = true; n++; }
    return real ? n : 0;
  };

  // ---- http (sync) and hub (realtime) route linking, keyed consumes only
  const gatewayOf = name => {
    const k = keyOf(name);
    if (!elements.has(k)) elements.set(k, { name, kind: 'external', tech: 'External system', evidence: [] });
    return k;
  };
  function linkRouted(kind, edgeKind, tech) {
    const cs = consumes.filter(c => c.kind === kind && c.key != null);
    const ps = provides.filter(p => p.kind === kind && p.key != null);
    const agg = new Map(); // `${from}|${to}` -> Set of matched consume keys

    for (const c of cs) {
      // A binding on an env var whose calls also carry a path makes the bound element a gateway: consumer -> gateway -> provider.
      const gwName = c.env && bindings[c.env];
      const gwKey = gwName ? gatewayOf(gwName) : null;
      if (gwKey) addEdge(c.owner, gwKey, edgeKind, 'Calls', 'HTTPS', { file: 'designc.json', line: 1, text: `binding ${c.env} -> ${gwName} (declared in designc.json, not extracted)` }, { from: c.evidence, to: null, call: c.key });
      const isEndpoint = p => 'method' in p;
      const cSegs = segsOf(c.key);
      // endpoint-level providers whose route this call reaches (a router's rules), then those whose method agrees
      const reached = ps.filter(p => isEndpoint(p) ? hit(segsOf(p.key), cSegs) : p.key === c.key);
      let matches = reached.filter(p => !isEndpoint(p) || !c.method || !p.method || p.method === c.method);
      // the most specific endpoint wins, as a router picks /widgets/summary before /widgets/{id}
      if (matches.length > 1) {
        const best = Math.max(...matches.map(p => isEndpoint(p) ? specificity(segsOf(p.key)) : -1));
        matches = matches.filter(p => (isEndpoint(p) ? specificity(segsOf(p.key)) : -1) === best);
      }
      const what = c.method ? `${c.method} "${c.key}"` : `"${c.key}"`;
      const where = gwKey ? gwName : nameOf(c.owner);
      // a dependency on a deployable that is certain, but not an endpoint that was found: the edge stays, counts nothing
      const certainEdge = owners => {
        if (owners.length !== 1) return;
        addEdge(gwKey || c.owner, owners[0], edgeKind, gwKey ? 'Routes to' : 'Calls', tech, c.evidence, { from: c.evidence, to: null, call: c.key });
      };
      if (!matches.length && reached.length) {
        // the route exists, but no endpoint of it takes this method
        const owners = [...new Set(reached.map(p => p.owner))];
        const closest = [...new Set(reached.map(p => `${p.method || 'ANY'} ${p.key}`))].join(', ');
        unresolved.push({ where, what: `calls ${what}, but ${owners.map(nameOf).join(', ')} only has ${closest}`, ...c.evidence });
        certainEdge(owners);
        continue;
      }
      if (!matches.length) {
        const prefixed = ps.filter(p => !isEndpoint(p) && isProperPrefix(p.key, c.key));
        if (prefixed.length) {
          const maxLen = Math.max(...prefixed.map(p => segsOf(p.key).length));
          matches = prefixed.filter(p => segsOf(p.key).length === maxLen);
        }
      }
      if (!matches.length) {
        // Endpoints that share this call's longest literal prefix (beyond a generic first segment such as /api) say whose it is.
        const near = ps.filter(p => isEndpoint(p)).map(p => ({ p, n: sharedPrefix(segsOf(p.key), cSegs) })).filter(x => x.n > 0);
        const top = near.length ? Math.max(...near.map(x => x.n)) : 0;
        const closeBy = near.filter(x => x.n === top).map(x => x.p);
        if (closeBy.length) {
          const closest = [...new Set(closeBy.map(p => `${p.method || 'ANY'} ${p.key}`))].slice(0, 3).join(', ');
          let owners = [...new Set(closeBy.map(p => p.owner))];
          if (owners.length > 1 && c.devTarget) {
            let port; try { port = new URL(c.devTarget).port; } catch { port = null; }
            const byPort = port ? owners.filter(o => ((elements.get(o) || {}).ports || []).includes(port)) : [];
            if (byPort.length === 1) owners = byPort;
          }
          unresolved.push({ where, what: `calls ${what}, but ${owners.length === 1 ? nameOf(owners[0]) : `no single deployable (${owners.map(nameOf).join(', ')})`} has no such endpoint; closest: ${closest}`, ...c.evidence });
          certainEdge(owners);
          continue;
        }
        unresolved.push({ where, what: gwKey ? `gateway "${gwName}" routes ${what} but no provider of it was found in this repo` : `calls ${what} but no provider of it was found in this repo`, ...c.evidence });
        continue;
      }
      const owners = [...new Set(matches.map(p => p.owner))];
      let targetOwner = owners.length === 1 ? owners[0] : null;
      if (targetOwner == null && c.devTarget) {
        let port; try { port = new URL(c.devTarget).port; } catch { port = null; }
        if (port) {
          const byPort = owners.filter(o => ((elements.get(o) || {}).ports || []).includes(port));
          if (byPort.length === 1) targetOwner = byPort[0];
        }
      }
      if (targetOwner == null) {
        const names = owners.map(nameOf).join(', ');
        unresolved.push({ where: nameOf(c.owner), what: `calls "${c.key}", which is provided by more than one deployable (${names}) and could not be disambiguated`, ...c.evidence });
        continue;
      }
      const from = gwKey || c.owner;
      const aggKey = `${from}|${targetOwner}`;
      if (!agg.has(aggKey)) agg.set(aggKey, new Set());
      agg.get(aggKey).add(c.key);
      const provider = matches.find(p => p.owner === targetOwner);
      const e = addEdge(from, targetOwner, edgeKind, gwKey ? 'Routes to' : 'Calls', tech, c.evidence, { from: c.evidence, to: provider.evidence, call: c.key });
      if (!gwKey) e.label = `Calls ${agg.get(aggKey).size} endpoint(s)`;
    }
  }
  linkRouted('http', 'sync', 'HTTP');
  linkRouted('hub', 'realtime', 'SignalR');

  // The messaging service is one external element, from the shared catalogue.
  const serviceBus = () => { const c = require('./catalogue').SERVICE_BUS, k = keyOf(c.name); if (!elements.has(k)) elements.set(k, { name: c.name, kind: c.kind, tech: c.tech, evidence: [] }); return k; };

  // ---- queue: exact key match only
  const sends = consumes.filter(c => c.kind === 'queue');
  const receives = provides.filter(p => p.kind === 'queue');
  for (const snd of sends) {
    if (snd.key == null) continue; // env-only: deferred to the bindings pass below
    const same = receives.filter(r => r.key === snd.key && r.owner === snd.owner);
    for (const r of same) internal.push({ owner: nameOf(snd.owner), kind: 'queue', key: snd.key, send: snd.evidence, receive: r.evidence });
    const rcv = receives.filter(r => r.key === snd.key && r.owner !== snd.owner);
    // Sending to a named queue nobody in this repo receives is still a dependency on the messaging service, which is outside it.
    if (!rcv.length && !same.length) addEdge(snd.owner, serviceBus(), 'async', `Sends to "${snd.key}"`, 'Azure Service Bus', { ...snd.evidence, text: `send to "${snd.key}", received outside this repo (${snd.evidence.text})` }, { from: snd.evidence, to: null });
    for (const r of rcv) addEdge(snd.owner, r.owner, 'async', `Sends via "${snd.key}"`, 'Azure Service Bus',
      { ...snd.evidence, text: `send to "${snd.key}" (${snd.evidence.file}:${snd.evidence.line}), received at ${r.evidence.file}:${r.evidence.line}` },
      { from: snd.evidence, to: r.evidence });
  }
  for (const r of receives) {
    if (r.key == null) { if (r.env) unresolved.push({ where: nameOf(r.owner), what: `provides a queue whose name depends on unbound setting "${r.env}"`, ...r.evidence }); continue; }
    if (!sends.some(s => s.key === r.key)) addEdge(serviceBus(), r.owner, 'async', `Receives from "${r.key}"`, 'Azure Service Bus', { ...r.evidence, text: `receive from "${r.key}", sent outside this repo (${r.evidence.text})` }, { from: null, to: r.evidence });
  }

  // ---- designc.json bindings: any env-only consume (key === null, env set), regardless of kind
  const envOnly = consumes.filter(c => c.key == null && c.env);
  for (const c of envOnly) {
    const targetName = bindings[c.env];
    if (!targetName) {
      unresolved.push({ where: nameOf(c.owner), what: `needs "${c.env}" but no binding for it was found in designc.json (add "extract": { "bindings": { "${c.env}": "<system name>" } })`, ...c.evidence });
      continue;
    }
    const targetKey = keyOf(targetName);
    if (!elements.has(targetKey)) elements.set(targetKey, { name: targetName, kind: 'external', tech: 'External system', evidence: [] });
    const edgeKind = c.kind === 'hub' ? 'realtime' : c.kind === 'queue' ? 'async' : 'sync';
    const tech = c.kind === 'hub' ? 'SignalR' : c.kind === 'queue' ? 'Azure Service Bus' : 'HTTP';
    const evidence = { file: 'designc.json', line: 1, text: `binding ${c.env} -> ${targetName} (declared in designc.json, not extracted)` };
    addEdge(c.owner, targetKey, edgeKind, 'Calls', tech, evidence, { from: c.evidence, to: null, call: c.key || c.env });
  }

  return { edges, unresolved, internal };
}

module.exports = { link };
