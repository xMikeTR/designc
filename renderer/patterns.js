/* designc desktop: design patterns recognised in the person's own model, and the principle behind each finding.
   Pure, no I/O. Dual-load like renderer/work.js: <script src="patterns.js"> in the renderer (before canvas/review.js),
   require('./renderer/patterns.js') from tests.
   match(model, {domain, behaviour}) names a pattern only from what the model shows: relationships, technology strings,
   tags, names, descriptions, d.* properties, and domain-pack events. `match` means the evidence is there; `possible`
   means the shape is there but something needed to be sure is not, and says what (`missing`). A pattern with no
   evidence is not shown. A false positive teaches the wrong thing, so every detector prefers to stay silent.
   PRINCIPLES maps a rule id (and STRIDE / OWASP item) to the principle and the question a senior would ask. */
const Patterns = (() => {
  const DM = typeof Domain !== 'undefined' ? Domain : (typeof require === 'function' ? require('./domain.js') : null);

  // ---------------------------------------------------------------- catalogue
  const CATALOGUE = [
    { id: 'pubsub', name: 'Publish/subscribe', group: 'event-driven', why: 'A publisher emits events to a topic without knowing who listens; subscribers come and go independently.', tradeoff: 'Publishers and subscribers are decoupled, but nobody can see the whole flow and ordering is weak.', question: 'Who else can subscribe tomorrow, and how would we find out what breaks when an event changes?' },
    { id: 'event-notification', name: 'Event notification', group: 'event-driven', why: 'The event says only that something happened (an id); receivers call back for details.', tradeoff: 'Small, stable events, but receivers call the source back and so depend on it being up.', question: 'If every receiver calls back, is the source ready for that load?' },
    { id: 'event-carried-state', name: 'Event-carried state transfer', group: 'event-driven', why: 'The event carries the data receivers need, so they never call the source.', tradeoff: 'Receivers keep working when the source is down, but they hold copies that can be stale and the event is now a public contract.', question: 'How stale can the copy get, and who owns changing the event shape?' },
    { id: 'outbox', name: 'Transactional outbox', group: 'event-driven', why: 'The event is written in the same transaction as the data, and a relay publishes it later.', tradeoff: 'No lost or phantom events, but publishing is delayed and the relay is one more thing to run and monitor.', question: 'What happens if the service saves the data and crashes before it publishes?' },
    { id: 'idempotent-consumer', name: 'Idempotent consumer', group: 'event-driven', why: 'The receiver can process the same message twice with the same result.', tradeoff: 'Safe under at-least-once delivery, but needs a dedupe key and somewhere to remember it.', question: 'What is the dedupe key, and how long do we remember it?' },
    { id: 'competing-consumers', name: 'Competing consumers', group: 'event-driven', why: 'Several instances read one queue and share the work.', tradeoff: 'Throughput scales with instances, but ordering across instances is lost.', question: 'Does anything here need messages in order, and what keeps them in order?' },
    { id: 'dead-letter', name: 'Dead-letter queue', group: 'event-driven', why: 'Messages that keep failing are moved aside instead of blocking the queue.', tradeoff: 'One poison message cannot stall everything, but parked messages are silent failures unless someone watches them.', question: 'Who looks at the dead letters, and how are they replayed?' },
    { id: 'saga', name: 'Saga', group: 'event-driven', why: 'A business change across services is a series of local steps, each with a compensating step.', tradeoff: 'No distributed transaction, but you must design compensation and live with intermediate states.', question: 'What does the system look like halfway through, and what undoes each step?' },
    { id: 'cqrs', name: 'CQRS', group: 'event-driven', why: 'Writes and reads use separate models, often separate stores.', tradeoff: 'Each side can be shaped and scaled for its job, but reads lag writes and there are two models to keep in step.', question: 'Which reads can tolerate being stale, and how stale?' },
    { id: 'event-sourcing', name: 'Event sourcing', group: 'event-driven', why: 'State is stored as the sequence of events that produced it.', tradeoff: 'Full history and replay, but queries need projections and old event shapes live forever.', question: 'How will an event shape change after a year of history?' },
    { id: 'load-levelling', name: 'Queue-based load levelling', group: 'event-driven', why: 'A queue absorbs bursts so the consumer works at its own steady pace.', tradeoff: 'Spikes no longer overload the consumer, but work completes later and the caller gets no immediate result.', question: 'How long can work wait in the queue before it is useless?' },
    { id: 'api-gateway', name: 'API gateway', group: 'general', why: 'One entry point routes, authenticates and limits calls to many services.', tradeoff: 'Clients see one door, but the gateway is a shared dependency and a place where logic creeps in.', question: 'What must the gateway never contain, and what happens when it is down?' },
    { id: 'bff', name: 'Backend for frontend', group: 'general', why: 'Each kind of client gets its own backend shaped to its needs.', tradeoff: 'Each client gets a lean API, but there is more to build and the BFFs can drift apart.', question: 'Is the extra backend worth it, or would one API with a few fields do?' },
    { id: 'cache-aside', name: 'Cache-aside', group: 'general', why: 'The service checks the cache first, and on a miss reads the store and fills the cache.', tradeoff: 'Fast repeat reads and a lighter store, but the cache can serve stale data and a cold cache sends everything to the store.', question: 'What invalidates an entry, and can the store survive a cold cache?' },
    { id: 'circuit-breaker', name: 'Circuit breaker', group: 'general', why: 'After repeated failures calls stop for a while so the caller fails fast and the callee can recover.', tradeoff: 'Failure stays contained, but you need a fallback and a decision on when to try again.', question: 'What does the caller do while the circuit is open?' },
    { id: 'retry-backoff', name: 'Retry with backoff', group: 'general', why: 'A failed call is tried again after a growing delay.', tradeoff: 'Rides out brief failures, but retries multiply load on a callee that is already struggling and need an idempotent callee.', question: 'Is the callee safe to call twice, and who else is retrying at the same time?' },
    { id: 'acl', name: 'Anti-corruption layer', group: 'general', why: 'A translator keeps another system\'s model out of yours.', tradeoff: 'Your model stays clean, but you maintain the translation and it can hide real differences.', question: 'What does the external model say that ours cannot express?' },
    { id: 'strangler', name: 'Strangler fig', group: 'general', why: 'New code takes over a legacy system one route at a time behind a facade.', tradeoff: 'No big-bang cutover, but two systems run side by side until the last route moves.', question: 'What is the last thing to move, and what would make us stop?' },
    { id: 'db-per-service', name: 'Database per service', group: 'general', why: 'Each service owns its data and others reach it only through the service.', tradeoff: 'Services change and scale independently, but there are no cross-service joins or transactions.', question: 'How does a report that needs both services\' data get built?' },
    { id: 'shared-database', name: 'Shared database (anti-pattern)', group: 'anti-pattern', antiPattern: true, why: 'Several services read and write the same store, so the schema is an unwritten shared contract.', tradeoff: 'Easy joins and transactions today, but no service can change its tables alone and one slow query hurts everyone.', question: 'Who owns this schema, and what breaks when it changes?' },
    { id: 'sidecar', name: 'Sidecar', group: 'general', why: 'A helper process deployed beside a service adds a cross-cutting capability (proxy, secrets, telemetry).', tradeoff: 'The service stays simple and language-free, but every instance now runs two things.', question: 'What does a service lose if its sidecar is down?' },
  ];
  const BY_ID = new Map(CATALOGUE.map(p => [p.id, p]));

  // ---------------------------------------------------------------- reading the model
  const rx = (re, s) => re.test(String(s || ''));
  const raw = (o, k) => { const v = o && o.props ? o.props[k] : null; return v == null ? null : String(v).replace(/^"|"$/g, '').trim().toLowerCase(); };
  const text = e => `${e.name || ''} ${e.technology || ''} ${e.description || ''}`;
  const tagged = (e, t) => !!(e.tags && e.tags.has && e.tags.has(t));
  const BROKER_TECH = /kafka|rabbit|service ?bus|\bsns\b|\bsqs\b|event ?hub|event ?grid|event ?bridge|pub ?sub|\bnats\b|\bmqtt\b|activemq|\bamqp\b|masstransit|nservicebus|pulsar|kinesis/i;
  const TOPIC_WORD = /\btopic\b|\bsns\b|event ?grid|event ?bridge|pub ?sub|kafka|event ?hub|\bsubscri|\bfan.?out\b|pulsar|kinesis/i;
  const CONSUMER_WORD = /subscrib|consum|reads? from|listen|poll|receiv|pulls?|handles/i;

  function context(model, opts) {
    const els = [...model.elements.values()];
    const kids = new Set(els.filter(e => e.parent).map(e => e.parent));
    const leaves = els.filter(e => !kids.has(e.id));
    const el = id => model.elements.get(id);
    const structural = r => model.isAncestor(r.src, r.dst) || model.isAncestor(r.dst, r.src);
    const rels = model.rels.filter(r => el(r.src) && el(r.dst) && !structural(r));
    const isStore = e => (raw(e, 'd.store') != null ? raw(e, 'd.store') === 'yes' : tagged(e, 'Database'));
    const isBroker = e => tagged(e, 'Queue') || tagged(e, 'Topic') || (BROKER_TECH.test(`${e.technology || ''} ${e.name}`) && !isStore(e)) || /\b(queue|topic|event bus|message bus|broker)\b/i.test(e.name);
    const isExternal = e => tagged(e, 'External');
    const actor = e => e && e.kind !== 'person' && !isStore(e) && !isBroker(e);
    const out = id => rels.filter(r => r.src === id), inn = id => rels.filter(r => r.dst === id);
    // Which side of a broker an edge is: models draw "Consumer -> Queue" as often as "Queue -> Consumer".
    const consumerEdge = (r, b) => r.src === b.id || (r.dst === b.id && CONSUMER_WORD.test(`${r.description || ''} ${r.technology || ''}`));
    const producers = b => inn(b.id).filter(r => !consumerEdge(r, b)).map(r => el(r.src)).filter(actor);
    const consumers = b => rels.filter(r => consumerEdge(r, b)).map(r => (r.src === b.id ? el(r.dst) : el(r.src))).filter(actor);
    const consumerRels = b => rels.filter(r => consumerEdge(r, b));
    const uniq = xs => [...new Set(xs)];
    // Event payloads: pinned domain packs (name -> field names) and P behaviour files (event eName).
    const payloads = new Map();
    for (const p of (opts && opts.domain) || []) for (const ev of (p && p.events) || []) payloads.set(String(ev.name), (ev.fields || []).map(f => f.name));
    if (DM && opts && opts.behaviour && opts.behaviour.length) {
      for (const [n, ev] of DM.pEvents(opts.behaviour)) if (ev.fields) payloads.set(n.replace(/^e(?=[A-Z])/, ''), ev.fields.map(f => (typeof f === 'string' ? f : f.name)));
    }
    return { model, els, leaves, el, rels, isStore, isBroker, isExternal, actor, out, inn, consumerEdge, producers, consumers, consumerRels, uniq, payloads };
  }
  const hit = (pattern, elements, confidence, evidence, missing) => ({ pattern, elements, confidence, evidence, ...(missing && missing.length ? { missing } : {}) });
  const ids = xs => [...new Set(xs.map(e => e.id))];

  // ---------------------------------------------------------------- detectors (one per pattern)
  const DETECT = {
    pubsub(c) {
      const res = [];
      for (const b of c.leaves.filter(c.isBroker)) {
        const pubs = c.producers(b), subs = c.uniq(c.consumers(b)), topicish = tagged(b, 'Topic') || TOPIC_WORD.test(`${b.name} ${b.technology || ''}`);
        if (!pubs.length || subs.length < 2) continue;
        const ev = [`${b.name} has ${pubs.length} publisher(s): ${pubs.map(p => p.name).join(', ')}`, `${subs.length} distinct subscribers: ${subs.map(s => s.name).join(', ')}`];
        if (topicish) res.push(hit('pubsub', ids([b, ...pubs, ...subs]), 'match', [...ev, `${b.name} is a topic (name, tag or technology)`]));
        else res.push(hit('pubsub', ids([b, ...pubs, ...subs]), 'possible', ev, [`whether ${b.name} fans out to every subscriber (a topic) or shares work between them (a queue): tag it Topic or name the technology`]));
      }
      return res;
    },
    'event-notification'(c) { return payloadHits(c, fields => fields.length <= 2, 'event-notification', n => `carries only ${n}`); },
    'event-carried-state'(c) { return payloadHits(c, fields => fields.length >= 4, 'event-carried-state', n => `carries ${n}`); },
    outbox(c) {
      const res = [];
      for (const s of c.leaves.filter(c.actor)) {
        const stores = c.uniq(c.out(s.id).map(r => c.el(r.dst)).filter(c.isStore));
        const brokers = c.uniq(c.out(s.id).map(r => c.el(r.dst)).filter(c.isBroker));
        if (!stores.length || !brokers.length) continue;
        const named = c.els.filter(e => /outbox/i.test(`${e.name} ${e.technology || ''}`) || (raw(e, 'd.owns') || '').includes('outbox'));
        const relay = named.filter(e => c.actor(e) && c.out(e.id).some(r => brokers.includes(c.el(r.dst))));
        const withOutbox = named.length && (named.some(e => stores.includes(e) || c.isStore(e) || relay.includes(e)) || /outbox/i.test(text(s)));
        if (withOutbox) res.push(hit('outbox', ids([s, ...stores, ...brokers, ...named]), 'match', [`${s.name} writes ${stores.map(x => x.name).join(', ')} and publishes to ${brokers.map(x => x.name).join(', ')}`, `outbox named in the model: ${named.map(x => x.name).join(', ') || s.name}`]));
        else res.push(hit('outbox', ids([s, ...stores, ...brokers]), 'possible', [`${s.name} writes ${stores.map(x => x.name).join(', ')} and publishes to ${brokers.map(x => x.name).join(', ')}: two writes that can disagree`], ['an outbox table or CDC relay linking the write to the publish (name it in the model)']));
      }
      return res;
    },
    'idempotent-consumer'(c) {
      const res = [];
      for (const b of c.leaves.filter(c.isBroker)) {
        const yes = c.consumerRels(b).filter(r => raw(r, 'd.idempotent') === 'yes' || raw(c.el(r.src === b.id ? r.dst : r.src), 'd.idempotent') === 'yes');
        if (!yes.length) continue;
        const who = c.uniq(yes.map(r => c.el(r.src === b.id ? r.dst : r.src)));
        const noKey = !who.some(w => /dedup|idempoten|message ?id|inbox/i.test(text(w)) || raw(w, 'd.idempotency.key'));
        res.push(hit('idempotent-consumer', ids([b, ...who]), 'match', [`d.idempotent: yes on the path ${b.name} to ${who.map(w => w.name).join(', ')}`], noKey ? ['the dedupe key (not in the model)'] : null));
      }
      return res;
    },
    'competing-consumers'(c) {
      const res = [];
      for (const b of c.leaves.filter(c.isBroker)) {
        if (tagged(b, 'Topic') || TOPIC_WORD.test(`${b.name} ${b.technology || ''}`)) continue;
        for (const w of c.uniq(c.consumers(b))) {
          const n = parseInt(raw(w, 'd.instances'), 10);
          if (n >= 2) res.push(hit('competing-consumers', ids([b, w]), 'match', [`${w.name} runs ${n} instances (d.instances) reading ${b.name}`]));
          else if (raw(w, 'd.instances') == null && /workers?\b|competing/i.test(text(w))) res.push(hit('competing-consumers', ids([b, w]), 'possible', [`${w.name} is described as workers reading ${b.name}`], ['d.instances of 2 or more on the consumer']));
        }
      }
      return res;
    },
    'dead-letter'(c) {
      const dl = c.els.filter(e => /dead.?letter|\bdlq\b|poison|parking.?lot/i.test(`${e.name} ${e.technology || ''}`) || tagged(e, 'DLQ'));
      const res = [];
      for (const d of dl) {
        const linked = c.rels.filter(r => r.src === d.id || r.dst === d.id).map(r => c.el(r.src === d.id ? r.dst : r.src));
        res.push(hit('dead-letter', ids([d, ...linked]), 'match', [`${d.name} is a dead-letter queue${linked.length ? ` linked to ${linked.map(l => l.name).join(', ')}` : ''}`], linked.length ? null : ['which queue or consumer feeds it']));
      }
      if (!dl.length) for (const b of c.leaves.filter(c.isBroker)) {
        const retried = c.consumerRels(b).filter(r => { const v = raw(r, 'd.retry'); return v && v !== 'none'; });
        if (retried.length) res.push(hit('dead-letter', ids([b]), 'possible', [`consumers of ${b.name} retry (d.retry) so a failing message can come back repeatedly`], ['a dead-letter queue (none in the model)']));
      }
      return res;
    },
    saga(c) {
      const res = [];
      const named = c.leaves.filter(e => /\bsaga\b|process manager|compensat|orchestrat|step functions|durable (functions|task)|temporal|camunda|workflow engine/i.test(`${e.name} ${e.technology || ''} ${e.description || ''}`));
      for (const o of named) {
        const calls = c.uniq(c.out(o.id).map(r => c.el(r.dst)).filter(c.actor));
        if (calls.length >= 2) res.push(hit('saga', ids([o, ...calls]), 'match', [`${o.name} (${o.technology || 'named as a saga/orchestrator'}) coordinates ${calls.map(x => x.name).join(', ')}`]));
        else res.push(hit('saga', ids([o, ...calls]), 'possible', [`${o.name} is named as a saga/orchestrator`], ['at least two services it coordinates', 'compensating steps']));
      }
      const compRel = c.rels.filter(r => /compensat|rollback|undo|cancel/i.test(`${r.description || ''} ${r.technology || ''}`) && c.actor(c.el(r.src)) && c.actor(c.el(r.dst)));
      if (!named.length && compRel.length) res.push(hit('saga', ids(compRel.flatMap(r => [c.el(r.src), c.el(r.dst)])), 'possible', [`compensation named on: ${compRel.map(r => `${c.el(r.src).name} to ${c.el(r.dst).name}`).join('; ')}`], ['the sequence of steps across services and who coordinates it']));
      return res;
    },
    cqrs(c) {
      const cmd = c.leaves.filter(e => /\bcommands?\b|write (model|side|api)/i.test(`${e.name} ${e.technology || ''}`) && !c.isStore(e));
      const qry = c.leaves.filter(e => /\bquer(y|ies)\b|read (model|side|api)|projection/i.test(`${e.name} ${e.technology || ''}`) && !c.isStore(e));
      if (!cmd.length || !qry.length) {
        const proj = c.leaves.filter(e => /read model|projection/i.test(text(e)));
        return proj.length && !cmd.length ? [hit('cqrs', ids(proj), 'possible', [`${proj.map(p => p.name).join(', ')} looks like a read model`], ['a separate write side (command model) in the model'])] : [];
      }
      const stores = x => c.uniq(c.out(x.id).map(r => c.el(r.dst)).filter(c.isStore));
      const cs = c.uniq(cmd.flatMap(stores)), qs = c.uniq(qry.flatMap(stores));
      const sep = qs.length && cs.length && qs.every(s => !cs.includes(s));
      const ev = [`command side: ${cmd.map(x => x.name).join(', ')}`, `query side: ${qry.map(x => x.name).join(', ')}`];
      return [sep ? hit('cqrs', ids([...cmd, ...qry, ...cs, ...qs]), 'match', [...ev, `separate stores: ${cs.map(s => s.name).join(', ')} for writes, ${qs.map(s => s.name).join(', ')} for reads`])
        : hit('cqrs', ids([...cmd, ...qry, ...cs, ...qs]), 'possible', ev, ['separate read and write stores (or a projection feeding the read side)'])];
    },
    'event-sourcing'(c) {
      const res = [];
      for (const e of c.leaves) {
        if (/event ?store|eventstore|kurrent|marten|axon server|event ?sourc/i.test(`${e.name} ${e.technology || ''}`)) res.push(hit('event-sourcing', [e.id], 'match', [`${e.name} (${e.technology || 'named as an event store'}) holds events as the system of record`]));
        else if (c.isStore(e) && /\bevents?\b|event log|journal/i.test(e.name)) res.push(hit('event-sourcing', [e.id], 'possible', [`${e.name} is a store named for events`], ['whether it is append-only and rebuilds state by replay (technology or description)']));
      }
      return res;
    },
    'load-levelling'(c) {
      const res = [];
      for (const b of c.leaves.filter(c.isBroker)) {
        if (tagged(b, 'Topic') || TOPIC_WORD.test(`${b.name} ${b.technology || ''}`)) continue;
        const pubs = c.producers(b), subs = c.uniq(c.consumers(b));
        if (!pubs.length || subs.length !== 1) continue;
        const fronted = pubs.filter(p => c.inn(p.id).some(r => c.el(r.src).kind === 'person' || (raw(r, 'd.interaction') !== 'async')));
        const levelled = /level|buffer|spike|burst|throttl|absorb|smooth/i.test(`${b.description || ''} ${c.rels.filter(r => r.src === b.id || r.dst === b.id).map(r => r.description || '').join(' ')}`);
        if (levelled) res.push(hit('load-levelling', ids([b, ...pubs, ...subs]), 'match', [`${b.name} sits between ${pubs.map(p => p.name).join(', ')} and ${subs[0].name}, described as a buffer`]));
        else if (fronted.length) res.push(hit('load-levelling', ids([b, ...pubs, ...subs]), 'possible', [`${fronted.map(p => p.name).join(', ')} takes synchronous calls and hands work to ${subs[0].name} through ${b.name}`], ['evidence the queue is there to absorb bursts (description, or consumer capacity vs peak)']));
      }
      return res;
    },
    'api-gateway'(c) {
      const res = [];
      for (const g of c.leaves.filter(e => /api ?gateway|\bapim\b|\bkong\b|ocelot|yarp|envoy|ambassador|traefik|api management|reverse proxy|\bgateway\b/i.test(`${e.name} ${e.technology || ''}`) && !/llm|model|ai gateway/i.test(`${e.name}`))) {
        const backs = c.uniq(c.out(g.id).map(r => c.el(r.dst)).filter(c.actor)), callers = c.uniq(c.inn(g.id).map(r => c.el(r.src)));
        if (backs.length >= 2 && callers.length) res.push(hit('api-gateway', ids([g, ...callers, ...backs]), 'match', [`${g.name} receives from ${callers.map(x => x.name).join(', ')} and routes to ${backs.length} services: ${backs.map(x => x.name).join(', ')}`]));
        else res.push(hit('api-gateway', ids([g, ...callers, ...backs]), 'possible', [`${g.name} is named as a gateway`], backs.length < 2 ? ['routing to at least two backend services'] : ['any caller in the model']));
      }
      return res;
    },
    bff(c) {
      const res = [];
      for (const e of c.leaves.filter(e => /\bbff\b|backend.for.front|back.?end.for.front/i.test(`${e.name} ${e.technology || ''} ${e.description || ''}`))) {
        const callers = c.uniq(c.inn(e.id).map(r => c.el(r.src)));
        res.push(hit('bff', ids([e, ...callers]), callers.length ? 'match' : 'possible', [`${e.name} is named as a backend for frontend${callers.length ? `, called by ${callers.map(x => x.name).join(', ')}` : ''}`], callers.length ? null : ['the client it serves (no caller in the model)']));
      }
      return res;
    },
    'cache-aside'(c) {
      const isCache = e => tagged(e, 'Cache') || /redis|memcache|hazelcast|elasticache|\bcache\b/i.test(`${e.name} ${e.technology || ''}`);
      const res = [];
      for (const ca of c.leaves.filter(isCache)) {
        for (const s of c.uniq(c.inn(ca.id).map(r => c.el(r.src)).filter(c.actor))) {
          const st = c.uniq(c.out(s.id).map(r => c.el(r.dst)).filter(e => c.isStore(e) && e !== ca && !isCache(e)));
          if (!st.length) continue;
          const words = c.rels.filter(r => (r.src === s.id) && [ca, ...st].includes(c.el(r.dst))).map(r => `${r.description || ''} ${r.technology || ''}`).join(' ');
          const ev = [`${s.name} calls both ${ca.name} (cache) and ${st.map(x => x.name).join(', ')} (store)`];
          if (/cache.?aside|look.?aside|miss|populate|fills?|read.?through/i.test(words + ' ' + s.description)) res.push(hit('cache-aside', ids([s, ca, ...st]), 'match', [...ev, 'miss/populate behaviour named on the relationships']));
          else res.push(hit('cache-aside', ids([s, ca, ...st]), 'possible', ev, ['whether the service reads the cache first and fills it on a miss (name it on the relationships), and what invalidates entries']));
        }
      }
      return res;
    },
    'circuit-breaker'(c) {
      const res = [];
      const tech = /polly|resilience4j|hystrix|circuit.?break|outlier detection|failsafe|opossum/i;
      for (const r of c.rels) {
        const src = c.el(r.src), dst = c.el(r.dst);
        const keys = Object.keys(r.props || {}).filter(k => /circuit/i.test(k));
        const t = `${r.description || ''} ${r.technology || ''} ${src.technology || ''}`;
        if (keys.length || tech.test(t)) res.push(hit('circuit-breaker', ids([src, dst]), 'match', [`${src.name} to ${dst.name}: ${keys.length ? keys.join(', ') + ' declared' : 'circuit breaker named in technology or description'}`]));
        else if (/fallback|degraded|fail.?fast/i.test(r.description || '')) res.push(hit('circuit-breaker', ids([src, dst]), 'possible', [`${src.name} to ${dst.name} mentions a fallback`], ['a circuit breaker (or failure threshold) on that call']));
      }
      return res;
    },
    'retry-backoff'(c) {
      const res = [];
      for (const r of c.rels) {
        const v = raw(r, 'd.retry'), src = c.el(r.src), dst = c.el(r.dst);
        if (v === 'backoff') res.push(hit('retry-backoff', ids([src, dst]), 'match', [`${src.name} to ${dst.name}: d.retry: backoff`], raw(r, 'd.retry.max') == null ? ['d.retry.max (how many attempts)'] : null));
        else if (v === 'fixed') res.push(hit('retry-backoff', ids([src, dst]), 'possible', [`${src.name} to ${dst.name}: d.retry: fixed`], ['a growing delay between attempts (d.retry: backoff)']));
      }
      return res;
    },
    acl(c) {
      const res = [];
      for (const a of c.leaves.filter(e => !c.isExternal(e) && c.actor(e))) {
        const ext = c.uniq(c.out(a.id).map(r => c.el(r.dst)).filter(e => c.isExternal(e) || tagged(e, 'Legacy')));
        if (!ext.length) continue;
        if (/anti.?corruption|\bacl\b|translat|mapper|mapping layer/i.test(text(a))) res.push(hit('acl', ids([a, ...ext]), 'match', [`${a.name} translates between us and ${ext.map(x => x.name).join(', ')}`]));
        else if (/adapter|gateway|facade|connector|integration|client/i.test(a.name) && c.inn(a.id).length) res.push(hit('acl', ids([a, ...ext]), 'possible', [`${a.name} stands between our services and ${ext.map(x => x.name).join(', ')}`], ['evidence it translates the external model into ours (description or name says translate/anti-corruption)']));
      }
      return res;
    },
    strangler(c) {
      const res = [];
      const named = c.leaves.filter(e => /strangler/i.test(text(e)));
      for (const f of named) res.push(hit('strangler', ids([f, ...c.out(f.id).map(r => c.el(r.dst))]), 'match', [`${f.name} is named as a strangler facade`]));
      if (!named.length) for (const f of c.leaves.filter(e => c.actor(e) && /router|facade|proxy|gateway/i.test(e.name))) {
        const to = c.uniq(c.out(f.id).map(r => c.el(r.dst)));
        const old = to.filter(e => tagged(e, 'Legacy') || /legacy|monolith/i.test(text(e))), neu = to.filter(e => !old.includes(e) && c.actor(e));
        if (old.length && neu.length) res.push(hit('strangler', ids([f, ...old, ...neu]), 'possible', [`${f.name} routes to legacy ${old.map(x => x.name).join(', ')} and to ${neu.map(x => x.name).join(', ')}`], ['evidence the new side is replacing the legacy side route by route (strangler, migration in a description)']));
      }
      return res;
    },
    'db-per-service'(c) {
      const pairs = [];
      for (const s of c.leaves.filter(e => c.isStore(e))) {
        const users = c.uniq(c.inn(s.id).map(r => c.el(r.src)).filter(c.actor));
        if (users.length === 1) pairs.push([users[0], s]);
      }
      const owners = c.uniq(pairs.map(p => p[0]));
      if (owners.length < 2) return [];
      return [hit('db-per-service', ids(pairs.flat()), 'match', pairs.map(([u, s]) => `${s.name} is reached only by ${u.name}`))];
    },
    'shared-database'(c) {
      const res = [];
      for (const s of c.leaves.filter(c.isStore)) {
        const users = c.uniq(c.inn(s.id).map(r => c.el(r.src)).filter(e => c.actor(e) && e.kind !== 'component' && !c.isExternal(e)));
        if (users.length < 2) continue;
        const readOnly = u => c.inn(s.id).filter(r => r.src === u.id).every(r => /\b(reads?|queries|query|select|lookup|report)/i.test(r.description || '') && !/writ|updat|insert|save|stor/i.test(r.description || '') && !raw(r, 'd.writes'));
        const writers = users.filter(u => !readOnly(u));
        const ev = `${s.name} is used by ${users.map(u => u.name).join(', ')}`;
        if (writers.length >= 2) res.push(hit('shared-database', ids([s, ...users]), 'match', [ev, 'no relationship says any of them is read-only']));
        else res.push(hit('shared-database', ids([s, ...users]), 'possible', [ev], [`whether ${users.filter(readOnly).map(u => u.name).join(', ')} only reads (a read-only view or replica is fine)`]));
      }
      return res;
    },
    sidecar(c) {
      const res = [];
      for (const e of c.leaves) {
        if (/sidecar|\bdapr\b|linkerd|istio-proxy/i.test(`${e.name} ${e.technology || ''} ${e.description || ''}`)) {
          const peers = c.uniq(c.rels.filter(r => r.src === e.id || r.dst === e.id).map(r => c.el(r.src === e.id ? r.dst : r.src)).filter(x => x.parent === e.parent && x !== e));
          res.push(hit('sidecar', ids([e, ...peers]), 'match', [`${e.name} is named as a sidecar${peers.length ? ` beside ${peers.map(p => p.name).join(', ')}` : ''}`], peers.length ? null : ['which service it runs beside']));
        } else if (/\benvoy\b|\bistio\b/i.test(`${e.name} ${e.technology || ''}`) && !/gateway/i.test(e.name)) res.push(hit('sidecar', [e.id], 'possible', [`${e.name} uses ${e.technology || e.name}, which is often run as a sidecar`], ['whether it is deployed beside a service (sidecar) or standalone']));
      }
      return res;
    },
  };

  function payloadHits(c, test, id, phrase) {
    const res = [];
    for (const r of c.rels) {
      const msg = raw(r, 'd.message'); if (!msg) continue;
      const key = [...c.payloads.keys()].find(k => k.toLowerCase() === msg || ('e' + k).toLowerCase() === msg || k.toLowerCase() === msg.replace(/^e(?=[a-z])/, ''));
      if (!key) continue;
      const fields = c.payloads.get(key);
      if (!test(fields)) continue;
      const src = c.el(r.src), dst = c.el(r.dst);
      res.push(hit(id, ids([src, dst]), 'match', [`${src.name} to ${dst.name}: event ${key} ${phrase(fields.length === 0 ? 'nothing' : fields.join(', '))}`]));
    }
    return res;
  }

  // match(model, {domain, behaviour}) -> [{pattern, elements[], confidence, evidence[], missing?}]. Elements are element ids.
  // A leaf detector that throws on an odd model is skipped: a pattern label is never worth breaking the view.
  function match(model, opts = {}) {
    if (!model || !model.elements) return [];
    const c = context(model, opts), out = [];
    for (const p of CATALOGUE) { try { out.push(...DETECT[p.id](c)); } catch { /* skip this pattern */ } }
    return out;
  }

  // The matches that touch one element, ordered match before possible, for a badge.
  function forElement(matches, id) {
    return (matches || []).filter(m => m.elements.includes(id)).sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'match' ? -1 : 1));
  }
  const entry = id => BY_ID.get(id);
  // Plain text for a tooltip or the review.
  function describe(m) {
    const p = BY_ID.get(m.pattern) || { name: m.pattern, why: '', tradeoff: '', question: '' };
    return `${p.name}${m.confidence === 'possible' ? ' (possible)' : ''}${p.antiPattern ? ' [anti-pattern]' : ''}. ${p.why} Trade-off: ${p.tradeoff} Ask: ${p.question}${m.missing && m.missing.length ? ` Not shown in the model: ${m.missing.join('; ')}.` : ''}`;
  }

  // ---------------------------------------------------------------- principles
  // Rule id -> the principle it enforces and the question a senior would ask. Looked up, never baked into rule messages,
  // so the rules' own text (and the parity of the command line with the app) is untouched.
  const PRINCIPLES = {
    DC000: ['Say what you mean, precisely: a design property is a claim the tools can check.', 'Is this a typo, or a property the model should know about?'],
    DC001: ['Delivery guarantees decide who must tolerate duplicates.', 'If this message arrives twice, what happens?'],
    DC002: ['Two writers need a rule for who wins.', 'Two people update this at once: whose change survives?'],
    DC003: ['Availability multiplies down a synchronous chain.', 'If the slowest dependency is down, is this still up?'],
    DC004: ['A retry is a second call; only idempotent calls are safe to repeat.', 'What does the receiver do with the same request twice?'],
    DC005: ['Anything critical needs a plan for losing it.', 'What happens when this one instance dies at 3am?'],
    DC006: ['Every trust boundary needs authentication and encryption you can point to.', 'Who can call this, and how do we know?'],
    DC007: ['A caller must wait at least as long as the callee can take, retries included.', 'What is the callee\'s worst case, and is our timeout above it?'],
    DC008: ['Retries multiply along a call chain.', 'If every layer retries three times, how much traffic does the bottom layer see?'],
    DC009: ['One file, one owner.', 'Who is allowed to change this code, and who is surprised when it changes?'],
    DC010: ['Code lives in a repo someone has named.', 'Which repo does this ship from?'],
    DC011: ['A boundary without a named contract is a guess.', 'What exactly crosses here, and who owns its shape?'],
    DC012: ['Mixing synchronous calls into an event-driven design couples the services in time.', 'Why must the sender wait for this answer?'],
    DC013: ['API-first means the contract exists before the caller.', 'Which operation in the API does this call use?'],
    DC014: ['A thin UI keeps rules in one place.', 'Is this logic the UI\'s job, or does another client need it too?'],
    DC016: ['Starting a job twice for the same item wastes a run or corrupts it.', 'If two people press start on the same item, what happens to the second?'],
    DC017: ['A cache can hand out an answer that is no longer true, or skip a call that had to happen.', 'How old can the answer be before someone acts on the wrong number?'],
    AG001: ['Never give one agent untrusted input, private data and a way out together.', 'If an attacker controls the input, what can leave?'],
    AG002: ['An agent should have the least agency that does the job.', 'Who approves this write before it happens?'],
    AG003: ['Loops need a stop.', 'What stops this agent if it keeps going?'],
    AG004: ['One gateway gives one place for keys, limits and logs.', 'Who sees every model call?'],
    AG005: ['If you cannot see what an agent did, you cannot trust it.', 'Where would I look to see why it did that?'],
    AG006: ['Run generated code where it cannot hurt you.', 'What can this code touch if it is wrong or malicious?'],
    AG007: ['Shared memory is a shared attack surface.', 'Can one user\'s data end up in another\'s answer?'],
    AG008: ['A single supplier is a single point of failure.', 'What do we do when the model provider is down?'],
    AG009: ['Agents calling agents need the same authentication as services.', 'How does the callee know which agent is calling?'],
    AG010: ['Separate identities make blame and revocation possible.', 'If one agent is compromised, what else falls?'],
    AG011: ['Use the simplest pattern that works.', 'What does the extra autonomy buy over a fixed workflow?'],
  };
  const STRIDE = {
    Spoofing: ['Authenticate every caller across a trust boundary.', 'Who can call this, and how do we know it is them?'],
    Tampering: ['Data crossing a boundary can be altered unless it is protected.', 'Can someone change this message in transit or replay it?'],
    Repudiation: ['If actions are not logged with who did them, nobody can be held to them.', 'If this call is disputed, what proves who made it?'],
    'Information disclosure': ['Send only what the receiver needs.', 'What in this payload does the receiver not need?'],
    'Denial of service': ['Anything reachable can be flooded.', 'What stops one caller using all the capacity?'],
    'Elevation of privilege': ['A service should act with no more power than the caller has.', 'Does the receiver check the caller\'s rights, or use its own?'],
  };
  const ASI = {
    ASI01: ['Treat content the agent reads as data, not instructions.', 'What if the retrieved text says "ignore your task"?'],
    ASI02: ['Least agency on every tool.', 'Which tool call here can do damage, and who approves it?'],
    ASI03: ['Each agent gets its own identity and least privilege.', 'Whose credentials is the agent using?'],
    ASI04: ['Everything the agent loads is supply chain.', 'Who vetted this tool and pins its version?'],
    ASI05: ['Sandbox anything generated.', 'What can generated code reach on the host?'],
    ASI06: ['Memory is input too.', 'How does bad data get into memory, and how does it get out?'],
    ASI07: ['Agent-to-agent calls are trust boundaries.', 'How does one agent know the other is who it says?'],
    ASI08: ['Cap steps, tokens and time.', 'What is the most one run can cost or do?'],
    ASI09: ['An approval is only as good as what the human sees.', 'Does the approver see evidence, or just a yes button?'],
    ASI10: ['Trace everything an agent does.', 'Can we stop it and reconstruct what it did?'],
  };
  const pair = t => (t ? { principle: t[0], ask: t[1] } : null);
  const principleFor = code => pair(PRINCIPLES[code]);
  const strideFor = cat => pair(STRIDE[cat]);
  const owaspFor = id => pair(ASI[id]);

  return { CATALOGUE, match, forElement, entry, describe, PRINCIPLES, STRIDE, ASI, principleFor, strideFor, owaspFor };
})();
if (typeof module !== 'undefined') module.exports = Patterns;
