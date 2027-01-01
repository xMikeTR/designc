/* designc desktop: mockups. Pure, no I/O, no dependencies. Dual-load like renderer/ui.js: <script src="mockup.js"> in the renderer,
   require("./mockup.js") from main.js (the mockup: protocol) and tests.
   A mockup is a draft screen spec (mockups/<name>/spec.json, the same schema as ui/specs). render() draws it as plain HTML:
   the template's slots in order, each placement a labelled box holding its locator (role + name) as a real control, with
   data-ui-id on it. A component the pack lacks is a placeholder marked new, and counted. Nothing here reads or writes a file.
   The page it returns is a whole document for a sandboxed frame: one fixed inline script (select mode, state clicks), and no
   spec text ever reaches that script except as escaped JSON data. docs/mockups.md has the message contract. */
const Mockup = (() => {
  const SG = typeof module === 'object' && typeof require === 'function' ? require('./ui-graph.js') : UiStateGraph;
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const NAME_RE = /^[a-z][a-z0-9-]*$/;
  // The roles drawn as a real element. Any other role is a labelled box carrying that role.
  const HEADINGS = new Set(['heading']);

  // control(role, name): the element a locator names. Accessible name is the label or aria-label, so a recording and a mockup agree.
  function control(role, name) {
    const n = esc(name), r = String(role || '');
    switch (r) {
      case 'button': return `<button type="button" aria-label="${n}">${n}</button>`;
      case 'link': return `<a href="#" aria-label="${n}">${n}</a>`;
      case 'textbox': return `<label>${n} <input type="text" aria-label="${n}"></label>`;
      case 'searchbox': return `<label>${n} <input type="search" aria-label="${n}"></label>`;
      case 'spinbutton': return `<label>${n} <input type="number" aria-label="${n}"></label>`;
      case 'slider': return `<label>${n} <input type="range" aria-label="${n}"></label>`;
      case 'checkbox': return `<label><input type="checkbox" aria-label="${n}"> ${n}</label>`;
      case 'switch': return `<label><input type="checkbox" role="switch" aria-label="${n}"> ${n}</label>`;
      case 'radio': return `<label><input type="radio" aria-label="${n}"> ${n}</label>`;
      case 'combobox': return `<label>${n} <select aria-label="${n}"><option>Choose</option></select></label>`;
      case 'listbox': return `<label>${n} <select size="3" aria-label="${n}"><option>First</option><option>Second</option></select></label>`;
      case 'option': return `<div role="option" aria-label="${n}">${n}</div>`;
      case 'tab': return `<button type="button" role="tab" aria-label="${n}">${n}</button>`;
      case 'heading': return `<h2 aria-label="${n}">${n}</h2>`;
      default: return `<div role="${esc(r)}" aria-label="${n}" class="mk-generic">${esc(r)}: ${n}</div>`;
    }
  }

  // sampleHtml(value): a sample value as a small table (rows of objects), list, definition list or text.
  function sampleHtml(v) {
    if (v === null || v === undefined) return '<span class="mk-none">no value</span>';
    if (Array.isArray(v)) {
      if (!v.length) return '<span class="mk-none">no rows</span>';
      if (v.every(isMap)) {
        const cols = [...new Set(v.flatMap(r => Object.keys(r)))].slice(0, 8);
        return `<table><thead><tr>${cols.map(c => `<th>${esc(c)}</th>`).join('')}</tr></thead><tbody>${v.slice(0, 8).map(r => `<tr>${cols.map(c => `<td>${esc(typeof r[c] === 'object' && r[c] !== null ? JSON.stringify(r[c]) : r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      }
      return `<ul>${v.slice(0, 8).map(x => `<li>${esc(typeof x === 'object' ? JSON.stringify(x) : x)}</li>`).join('')}</ul>`;
    }
    if (isMap(v)) return `<dl>${Object.entries(v).slice(0, 10).map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(typeof x === 'object' && x !== null ? JSON.stringify(x) : x)}</dd>`).join('')}</dl>`;
    return esc(v);
  }

  // The template's slot paths in order (subslots as 'slot.sub'), then any slot the spec has that the template does not.
  function slotOrder(tpl, spec) {
    const out = [];
    const walk = (slots, prefix) => {
      for (const [k, s] of Object.entries(isMap(slots) ? slots : {})) {
        const p = prefix ? `${prefix}.${k}` : k;
        out.push(p);
        if (isMap(s)) walk(s.subslots, p);
      }
    };
    if (isMap(tpl)) walk(tpl.slots, '');
    for (const k of Object.keys(isMap(spec && spec.slots) ? spec.slots : {})) if (!out.includes(k)) out.push(k);
    return out;
  }

  // The state's view of one data key: the spec's sample, overridden by the state's data; pending and failed keys say so.
  function dataFor(spec, st, key) {
    const d = isMap(spec.data) ? spec.data : {};
    if (Array.isArray(st.pending) && st.pending.includes(key)) return { kind: 'loading' };
    if (Array.isArray(st.failed) && st.failed.includes(key)) return { kind: 'error', msg: typeof st.error === 'string' ? st.error : 'Request failed' };
    if (isMap(st.data) && key in st.data) return { kind: 'value', value: st.data[key] };
    return key in d ? { kind: 'value', value: isMap(d[key]) ? d[key].sample : undefined } : { kind: 'missing' };
  }

  const idOf = (pl, slot, i) => (typeof pl.id === 'string' && pl.id ? pl.id : `${slot}-${i + 1}`);

  /* render({spec, components, templates, state, name}): {html, state, states, placements, newComponents, newCount, problems}.
     components: array or Map of pack manifests (name -> manifest); templates likewise (name -> template). tokens: the parsed design-tokens/tokens.json (optional); with spec.look it becomes CSS custom properties in the page. Empty components means
     no pack: everything is plain HTML and nothing is marked new. */
  function render({ spec, components = [], templates = [], state = null, name = '', tokens = null } = {}) {
    const problems = [];
    if (!isMap(spec)) return { html: page(`<p class="mk-empty">${esc(name || 'This mockup')} has no spec yet.</p>`, {}), state: null, states: [], placements: [], newComponents: [], newCount: 0, problems: ['The spec is not an object.'], graphNotes: [] };
    const comps = components instanceof Map ? components : new Map((components || []).filter(c => c && c.name).map(c => [c.name, c]));
    const tpls = templates instanceof Map ? templates : new Map((templates || []).filter(t => t && t.name).map(t => [t.name, t]));
    const hasPack = comps.size > 0;
    const tpl = tpls.get(spec.template);
    if (hasPack && spec.template && !tpl) problems.push(`The pack has no template "${spec.template}"; the slots are drawn in the spec's order.`);
    const states = isMap(spec.states) ? Object.keys(spec.states) : [];
    const initial = states.find(s => isMap(spec.states[s]) && spec.states[s].initial) || states[0] || null;
    const cur = state && states.includes(state) ? state : initial;
    const st = cur && isMap(spec.states[cur]) ? spec.states[cur] : {};
    const placements = [], news = new Set();
    let body = '';
    for (const slot of slotOrder(tpl, spec)) {
      const list = Array.isArray(spec.slots && spec.slots[slot]) ? spec.slots[slot] : [];
      if (!list.length && !(tpl && slot.indexOf('.') < 0)) continue;
      let inner = '';
      list.forEach((pl, i) => {
        if (!isMap(pl)) return;
        const id = idOf(pl, slot, i), m = comps.get(pl.component);
        const isNew = hasPack && !m;
        if (isNew) news.add(String(pl.component));
        const loc = isMap(pl.locator) && pl.locator.role && pl.locator.name != null ? { role: String(pl.locator.role), name: String(pl.locator.name) } : null;
        const props = isMap(pl.props) ? pl.props : {};
        const label = ['label', 'text', 'title', 'name'].map(k => props[k]).find(v => typeof v === 'string' && v) || '';
        const role = loc ? loc.role : (m && typeof m.role === 'string' ? m.role : null);
        const ctlName = loc ? loc.name : (label || String(pl.component));
        let inside = role ? control(role, ctlName) : (label ? `<div class="mk-label">${esc(label)}</div>` : '');
        const propLine = Object.entries(props).filter(([, v]) => v === null || typeof v !== 'object').slice(0, 6).map(([k, v]) => `${esc(k)}=${esc(v)}`).join(' ');
        if (propLine) inside += `<div class="mk-props">${propLine}</div>`;
        for (const [prop, key] of Object.entries(isMap(pl.bind) ? pl.bind : {})) {
          const d = dataFor(spec, st, key);
          const view = d.kind === 'loading' ? '<span class="mk-loading">Loading...</span>' : d.kind === 'error' ? `<span class="mk-error" role="alert">${esc(d.msg)}</span>` : d.kind === 'missing' ? `<span class="mk-none">no data key "${esc(key)}"</span>` : sampleHtml(d.value);
          inside += `<div class="mk-data"><span class="mk-bind">${esc(prop)} from ${esc(key)}</span>${view}</div>`;
        }
        placements.push({ id, slot, component: String(pl.component || ''), role: loc ? loc.role : role, name: loc ? loc.name : null, isNew });
        inner += `<div class="mk-pl${isNew ? ' mk-new' : ''}" data-ui-id="${esc(id)}" data-slot="${esc(slot)}" data-component="${esc(pl.component)}"${role ? ` data-role="${esc(role)}" data-name="${esc(ctlName)}"` : ''}><div class="mk-tag">${esc(pl.component)}${isNew ? ' <b>new</b>' : ''}</div>${inside}</div>`;
      });
      body += `<section class="mk-slot" data-slot="${esc(slot)}"><h3>${esc(slot)}</h3>${inner || '<div class="mk-none">empty slot</div>'}</section>`;
    }
    if (!body) body = '<p class="mk-empty">No placements yet. Ask the agent to add some.</p>';
    const trans = (Array.isArray(spec.transitions) ? spec.transitions : []).filter(t => isMap(t) && t.from === cur && isMap(t.on) && isMap(t.on.click)).map(t => ({ to: t.to, role: t.on.click.role, name: t.on.click.name }));
    const head = `<header class="mk-top"><b>${esc(spec.screen || name)}</b> <span>${esc(spec.template || 'no template')}</span> <span class="mk-st">${esc(cur || 'no state')}</span>${news.size ? ` <span class="mk-badge">${news.size} new component${news.size === 1 ? '' : 's'}</span>` : ''}</header>`;
    return { html: page(head + body, { state: cur, transitions: trans }, tokenCss(tokens, spec.look)), state: cur, states, placements, newComponents: [...news].sort(), newCount: news.size, problems, graphNotes: SG.notes(spec) };
  }

  // The data the frame script reads: JSON with < escaped so no spec text can close the script element.
  const jsonData = o => JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');

  /* ---------- Look: the UI pack's design tokens as CSS custom properties ----------
     design-tokens/tokens.json is a W3C tokens file (the groups the pack names: space, color, density, tone, plus fontSize and radius, and
     fontFamily when a project has it). Only those groups are read; a token whose value is not a plain CSS value (the pack's own colour names
     such as "primary" are names, not colours) is skipped and the frame keeps its built-in value. A mockup may override tokens in spec.look
     ({ "color.primary": "#0b5fff" }, key = group.path). Values are validated as plain CSS (colour, length, font-family names): anything with
     url(, ;, {, }, < or a comment is refused, so a token can never fetch or inject anything and the frame's CSP and sandbox stay as they are. */
  // The tokens the frame's CSS reads, with the built-in value each stands for (kind: how it is edited and checked).
  const LOOK_LIVE = {
    'color.text': ['color', '#1b1f24'], 'color.background': ['color', '#ffffff'], 'color.surface': ['color', '#f6f8fa'], 'color.border': ['color', '#d0d7de'],
    'color.neutral': ['color', '#d0d7de'], 'color.primary': ['color', '#0969da'], 'color.secondary': ['color', '#57606a'], 'color.warning': ['color', '#bf8700'], 'color.danger': ['color', '#cf222e'],
    'fontSize.sm': ['length', '14px'], 'radius.md': ['length', '6px'], 'space.2': ['space', '8px'], 'space.4': ['space', '16px'],
    'fontFamily.body': ['family', 'system-ui, sans-serif'], density: ['density', '']
  };
  const DENSITY = { compact: 0.75, comfortable: 1, spacious: 1.25 };
  const COLOR_NAMES = new Set('black white red green blue yellow orange purple pink gray grey brown cyan magenta teal navy maroon olive lime aqua silver gold transparent currentcolor'.split(' '));
  const BAD_CSS = /url\(|[;{}<>\\@]|\/\*/i;
  const GROUPS = ['color', 'fontSize', 'radius', 'space', 'fontFamily'];
  const LOOK_KEY = /^(?:density|(?:color|fontSize|radius|space|fontFamily)\.[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+)*)$/;
  const kindOf = key => key === 'density' ? 'density' : ({ color: 'color', fontSize: 'length', radius: 'length', space: 'space', fontFamily: 'family' })[String(key).split('.')[0]] || null;
  // validValue(key, value): null when value is a plain CSS value for that token, else the reason.
  function validValue(key, value) {
    const kind = kindOf(key), v = typeof value === 'number' ? String(value) : value;
    if (!kind) return `${JSON.stringify(key)} is not a token the frame reads (color, fontSize, radius, space, fontFamily, density)`;
    if (typeof v !== 'string' || !v.trim() || v.length > 200) return `${key} must be a short text value`;
    if (BAD_CSS.test(v) || [...v].some(ch => ch.charCodeAt(0) < 32)) return `${key}: "${v.slice(0, 40)}" is not a plain CSS value (url(, ; { } < and comments are refused)`;
    const t = v.trim();
    if (kind === 'color') return /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(t) || /^(?:rgb|rgba|hsl|hsla)\(\s*[0-9a-z.\s,%/-]+\)$/i.test(t) || COLOR_NAMES.has(t.toLowerCase()) ? null : `${key}: "${t}" is not a colour (use #rrggbb, rgb(), hsl() or a basic colour name)`;
    if (kind === 'length') return /^(?:0|\d+(?:\.\d+)?(?:px|rem|em|%))$/.test(t) ? null : `${key}: "${t}" is not a length (a number with px, rem or em)`;
    if (kind === 'space') return /^(?:\d+(?:\.\d+)?|\d+(?:\.\d+)?(?:px|rem|em))$/.test(t) ? null : `${key}: "${t}" is not a spacing (a step number, or a length)`;
    if (kind === 'family') return /^[A-Za-z0-9 ,'"_-]+$/.test(t) && !/['"]/.test(t.replace(/'[^']*'|"[^"]*"/g, '')) ? null : `${key}: "${t}" is not a list of font family names`;
    return /^[a-z][a-z-]*$/.test(t) ? null : `${key}: "${t}" is not a density name`;
  }
  // A token value as plain CSS: a unitless space step is four pixels (the pack's space steps 0..8), a unitless 0 is 0.
  const cssValue = (key, v) => { const t = String(v).trim(); return kindOf(key) === 'space' && /^\d+(?:\.\d+)?$/.test(t) ? `${+t * 4}px` : t; };
  // flatTokens(doc): [{key, value}] for the W3C tokens document, only the groups above, only scalar values (a {value, unit} object is joined).
  function flatTokens(doc) {
    const out = [];
    if (!isMap(doc)) return out;
    const walk = (node, path) => {
      for (const [k, v] of Object.entries(node)) {
        if (k.startsWith('$') || !isMap(v)) continue;
        if ('$value' in v) {
          let val = v.$value;
          if (isMap(val) && 'value' in val) val = `${val.value}${typeof val.unit === 'string' ? val.unit : ''}`;
          if (typeof val === 'number') val = String(val);
          if (typeof val === 'string') out.push({ key: [...path, k].join('.'), value: val });
        } else walk(v, [...path, k]);
      }
    };
    for (const g of [...GROUPS, 'density']) if (isMap(doc[g])) { if (g === 'density') { for (const k of Object.keys(doc[g])) if (!k.startsWith('$')) out.push({ key: `density.${k}`, value: k }); } else walk(doc[g], [g]); }
    return out;
  }
  // lookProblems(look): [text], empty when spec.look is a valid map of token key to value.
  function lookProblems(look) {
    if (look === undefined) return [];
    if (!isMap(look)) return ['must be an object of token key to value, like {"color.primary": "#0b5fff"}'];
    const out = [];
    for (const [k, v] of Object.entries(look)) {
      if (!LOOK_KEY.test(k)) { out.push(`${JSON.stringify(k)} is not a token key (group.name from color, fontSize, radius, space, fontFamily, or density)`); continue; }
      const m = validValue(k, v);
      if (m) out.push(m);
    }
    return out;
  }
  // effectiveTokens(tokens, look): Map key -> value. The file's valid values, then the spec's look over them (invalid entries dropped).
  function effectiveTokens(tokens, look) {
    const m = new Map();
    for (const { key, value } of flatTokens(tokens)) if (LOOK_KEY.test(key) && key !== 'density' && !validValue(key, value)) m.set(key, value.trim());
    if (isMap(look)) for (const [k, v] of Object.entries(look)) if (LOOK_KEY.test(k) && !validValue(k, v)) m.set(k, String(v).trim());
    return m;
  }
  // tokenCss(tokens, look): the :root rule the page carries. '' when nothing is set, so a page without tokens is byte-for-byte what it was.
  function tokenCss(tokens, look) {
    const eff = effectiveTokens(tokens, look), decl = [];
    for (const [k, v] of eff) if (k !== 'density') decl.push(`--dc-${k.replace(/\./g, '-')}:${cssValue(k, v)}`);
    const d = eff.get('density');
    if (d && DENSITY[d] !== undefined) decl.push(`--dc-density:${DENSITY[d]}`);
    const tint = (k, name, pct) => { if (eff.has(k)) decl.push(`--dc-${name}:color-mix(in srgb,${eff.get(k)} ${pct}%,#fff)`); };
    tint('color.primary', 'primary-tint', 14); tint('color.warning', 'warning-tint', 12);
    return decl.length ? `:root{${decl.join(';')}}` : '';
  }
  const stripLook = spec => { if (!isMap(spec) || !('look' in spec || 'source' in spec)) return spec; const o = { ...spec }; delete o.look; delete o.source; return o; };
  // sourceProblems(source): [text], empty when spec.source is {relationship: "<model relationship>"} (the screen's data, bound to a model call; draft-only like look).
  function sourceProblems(source) {
    if (source === undefined) return [];
    if (!isMap(source) || typeof source.relationship !== 'string' || !source.relationship.trim()) return ['must be {"relationship": "<id, or From -> To: description>"}'];
    return Object.keys(source).filter(k => k !== 'relationship').map(k => `has no "${k}"; only "relationship"`);
  }

  // lookFields(tokens, look): the controls the Look section shows, only for tokens the frame reads and the file (or the density group) has.
  // [{key, kind, base (the file's value, or the built-in when the file's is not plain CSS), value, changed, options?}]
  function lookFields(tokens, look) {
    const flat = new Map(flatTokens(tokens).map(t => [t.key, t.value]));
    const ov = isMap(look) ? look : {}, out = [];
    const add = (key, kind, base, extra = {}) => out.push({ key, kind, base, value: key in ov ? String(ov[key]) : base, changed: key in ov && String(ov[key]) !== base, ...extra });
    for (const key of Object.keys(LOOK_LIVE)) {
      const [kind, dflt] = LOOK_LIVE[key];
      if (kind === 'density') { const opts = [...flat.keys()].filter(k => k.startsWith('density.')).map(k => k.slice(8)); if (opts.length) add(key, kind, '', { options: opts }); continue; }
      if (kind === 'family') { const fams = [...flat].filter(([k]) => k.startsWith('fontFamily.')).map(([, v]) => v); if (fams.length) add(key, kind, flat.has(key) && !validValue(key, flat.get(key)) ? flat.get(key) : dflt, { options: [...new Set(fams)] }); continue; }
      if (!flat.has(key)) continue;
      const f = flat.get(key);
      add(key, kind, validValue(key, f) ? dflt : f.trim());
    }
    return out;
  }
  // keepPlan({tokensText, look}): what writing the overrides into the tokens file changes. {changes: [{key, from, to}], skipped: [text], text}
  // text is the new file; null when nothing changes or the file does not parse. Only tokens already in the file are changed; density is a
  // name chosen among the density tokens, not a token value, so it stays in the mockup.
  function keepPlan({ tokensText, look }) {
    let doc; try { doc = JSON.parse(tokensText); } catch { return { changes: [], skipped: [], text: null, error: 'design-tokens/tokens.json does not parse as JSON.' }; }
    if (!isMap(doc)) return { changes: [], skipped: [], text: null, error: 'design-tokens/tokens.json is not a JSON object.' };
    const changes = [], skipped = [];
    for (const [key, v] of Object.entries(isMap(look) ? look : {})) {
      if (key === 'density') { skipped.push('density: a choice among the density tokens, not a token value, so it stays in the mockup'); continue; }
      let node = doc; for (const part of key.split('.')) node = isMap(node) ? node[part] : undefined;
      if (!isMap(node) || !('$value' in node)) { skipped.push(`${key}: not in the tokens file, so it stays in the mockup`); continue; }
      const from = isMap(node.$value) && 'value' in node.$value ? `${node.$value.value}${node.$value.unit || ''}` : String(node.$value), to = String(v).trim();
      if (from !== to) {
        changes.push({ key, from, to });
        const m = isMap(node.$value) ? /^(\d+(?:\.\d+)?)([a-z%]*)$/i.exec(to) : null;
        node.$value = m ? { ...node.$value, value: Number(m[1]), unit: m[2] } : to;
      }
    }
    return { changes, skipped, text: changes.length ? JSON.stringify(doc, null, 2) + '\n' : null };
  }

  const V = (name, fallback) => `var(--dc-${name},${fallback})`;
  const BORDER = V('color-border', V('color-neutral', '#d0d7de')), MUTED = V('color-secondary', '#57606a');
  const STYLE = `*{box-sizing:border-box}body{font-family:${V('fontFamily-body', 'system-ui,sans-serif')};font-size:${V('fontSize-sm', '14px')};margin:0;padding:calc(${V('space-4', '16px')}*${V('density', '1')});color:${V('color-text', '#1b1f24')};background:${V('color-background', '#fff')}}
.mk-top{display:flex;gap:12px;align-items:baseline;border-bottom:1px solid ${BORDER};padding-bottom:8px;margin-bottom:12px}.mk-top span{color:${MUTED}}.mk-top b{color:${V('color-primary', 'inherit')}}
.mk-st{background:${V('primary-tint', '#ddf4ff')};padding:1px 8px;border-radius:10px;color:${V('color-primary', '#0550ae')}!important}.mk-badge{background:${V('warning-tint', '#fff8c5')};color:#7d4e00!important;padding:1px 8px;border-radius:10px}
.mk-slot{margin:0 0 14px}.mk-slot h3{font:600 11px system-ui;text-transform:none;color:${MUTED};margin:0 0 4px}
.mk-pl{border:1px solid ${BORDER};border-radius:${V('radius-md', '6px')};padding:calc(${V('space-2', '8px')}*${V('density', '1')});margin:0 0 6px;background:${V('color-surface', '#f6f8fa')}}.mk-new{border:2px dashed ${V('color-warning', '#bf8700')};background:${V('warning-tint', '#fffdf0')}}
.mk-pl a,.mk-pl button{color:${V('color-primary', 'revert')}}
.mk-tag{font-size:11px;color:${MUTED};margin-bottom:4px}.mk-tag b{color:#7d4e00}.mk-props{font:11px ui-monospace,monospace;color:${MUTED};margin-top:4px}
.mk-data{margin-top:6px;font-size:12px}.mk-bind{display:block;color:${MUTED};font-size:11px}.mk-none,.mk-empty{color:#6e7781;font-style:italic}.mk-error{color:${V('color-danger', '#cf222e')}}.mk-loading{color:${MUTED}}
table{border-collapse:collapse;width:100%}th,td{border:1px solid ${BORDER};padding:2px 6px;text-align:left}dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:2px 8px}dd{margin:0}
button,input,select{font:inherit}.mk-generic{padding:4px;border:1px dashed #8c959f}
body.mode-select{cursor:crosshair}body.mode-select .mk-pl:hover{outline:2px solid ${V('color-primary', '#0969da')};background:${V('primary-tint', '#ddf4ff')}}body .mk-pl.mk-sel{outline:2px solid ${V('color-primary', '#0969da')};background:${V('primary-tint', '#ddf4ff')}}`;

  // The one inline script, fixed text. Messages: host -> frame {type:'mockup-mode', mode:'use'|'select'}; frame -> host
  // {type:'mockup-select', ...} on a click in select mode, {type:'mockup-state', to} on a click that a transition names.
  const SCRIPT = `(function(){var D=JSON.parse(document.getElementById('mk-data').textContent),mode='use';
addEventListener('message',function(e){if(e.source!==parent)return;var d=e.data;if(!d)return;if(d.type==='mockup-mode'){mode=d.mode==='select'?'select':'use';document.body.className='mode-'+mode;}else if(d.type==='mockup-selected'&&Array.isArray(d.ids)){Array.prototype.forEach.call(document.querySelectorAll('[data-ui-id]'),function(x){x.classList.toggle('mk-sel',d.ids.indexOf(x.getAttribute('data-ui-id'))>=0)});}});
document.addEventListener('click',function(e){var pl=e.target.closest&&e.target.closest('[data-ui-id]');
if(mode==='select'){if(!pl)return;e.preventDefault();e.stopPropagation();parent.postMessage({type:'mockup-select',id:pl.getAttribute('data-ui-id'),slot:pl.getAttribute('data-slot'),component:pl.getAttribute('data-component'),role:pl.getAttribute('data-role'),name:pl.getAttribute('data-name')},'*');return;}
if(!pl)return;var c=e.target.closest('button,a');if(c)e.preventDefault();var role=pl.getAttribute('data-role'),name=pl.getAttribute('data-name');
for(var i=0;i<D.transitions.length;i++){var t=D.transitions[i];if(t.role===role&&t.name===name){parent.postMessage({type:'mockup-state',to:t.to},'*');return;}}},true);})();`;

  function page(inner, data, vars = '') {
    return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mockup</title><style>${vars}${STYLE}</style></head><body class="mode-use">${inner}<script type="application/json" id="mk-data">${jsonData({ state: data.state || null, transitions: data.transitions || [] })}</script><script>${SCRIPT}</script></body></html>`;
  }

  // The CSP the mockup: protocol sends with a page: inline style and script only (the fixed ones), nothing fetched, no frames, no forms.
  const PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; form-action 'none'; base-uri 'none'";

  /* Undo and redo of spec versions: a plain value {versions: [text], at}. Every function returns a new stack. */
  const LIMIT = 50;
  const stackOf = text => ({ versions: [String(text)], at: 0 });
  function push(stack, text) {
    if (!stack) return stackOf(text);
    if (stack.versions[stack.at] === text) return stack;
    const versions = stack.versions.slice(0, stack.at + 1).concat(String(text)).slice(-LIMIT);
    return { versions, at: versions.length - 1 };
  }
  const canUndo = s => !!s && s.at > 0;
  const canRedo = s => !!s && s.at < s.versions.length - 1;
  const undo = s => (canUndo(s) ? { versions: s.versions, at: s.at - 1 } : s);
  const redo = s => (canRedo(s) ? { versions: s.versions, at: s.at + 1 } : s);
  const current = s => (s ? s.versions[s.at] : null);

  /* checkDraft(name, spec (object or text), Ui): {error} or {spec, text}. A draft is the spec schema with the screen named after the mockup;
     the pack is not consulted (a component it lacks is a placeholder). `Ui` is renderer/ui.js, passed in so this file stays dependency free. */
  function checkDraft(name, spec, Ui) {
    if (typeof name !== 'string' || !NAME_RE.test(name)) return { error: 'name must be lower case letters, digits and hyphens, starting with a letter.' };
    let doc = spec;
    if (typeof doc === 'string') { try { doc = JSON.parse(doc); } catch { return { error: 'spec does not parse as JSON.' }; } }
    if (!isMap(doc)) return { error: 'spec must be a JSON object.' };
    if (doc.screen !== name) return { error: `spec.screen is ${JSON.stringify(doc.screen)} but the mockup is ${name}; they must match.` };
    // Every failing clause at once, each with its rule, so a draft is fixed in one turn.
    const { look, source, ...rest } = doc; // look and source are the mockup's own (draft-only keys, never part of a real spec), checked below
    const clauses = Ui.validate('ui-screen-spec', rest).map(e => `${e.at}: ${e.msg}${e.rule ? `. Rule: ${e.rule}` : ''}`);
    for (const m of lookProblems(look)) clauses.push(`/look: ${m}`);
    for (const m of sourceProblems(source)) clauses.push(`/source: ${m}`);
    const init = isMap(doc.states) ? Object.values(doc.states).filter(s => isMap(s) && s.initial).length : 0;
    if (init !== 1 && isMap(doc.states)) clauses.push(`/states: Exactly one state must be initial, found ${init}. Mark one state with "initial": true.`);
    if (clauses.length) return { error: `The spec fails the screen spec schema (${clauses.length} to fix; read_ui_spec_schema shows the schema and a full valid example):\n${clauses.slice(0, 40).map(c => `- ${c}`).join('\n')}` };
    return { spec: doc, text: JSON.stringify(doc, null, 2) + '\n', notes: SG.notes(doc) };
  }

  /* Real-component mode. The registry's app serves its own preview page at designc.json ui.preview.url (its dev server). This page
     frames it and relays: the spec and state go in as {type:'designc-mockup', spec, state, mode} posted to that one child frame; what comes
     back ({type:'mockup-select', ...} and {type:'mockup-state', to}) is passed up to the host. Messages from any other source are dropped.
     The frame is sandboxed and the child inherits the sandbox, so the child's origin is opaque ("null"): a postMessage with the app's
     origin as target is never delivered, and e.origin can never match. The check is the window: e.source is the child frame we made,
     and the target is that window. The spec is a draft with no secrets. */
  // One clock per desktop view: each new frame gets a fresh tracker, each distinct snapshot a new revision.
  // An acknowledgement proves a kit rendered that snapshot, not that tests, the model gate or a production build passed.
  function previewSession(nextRevision) {
    let key = null, pending = null, observed = null, supported = false;
    return {
      matches(spec, state) { return key === JSON.stringify([stripLook(spec), state]); },
      request(spec, state) {
        spec = stripLook(spec);
        const k = JSON.stringify([spec, state]);
        if (k !== key) { key = k; pending = { type: 'mockup-update', spec, state, revision: nextRevision() }; }
        return pending;
      },
      acknowledge(d) {
        if (!pending || d.type !== 'mockup-rendered' || d.revision !== pending.revision || d.state !== pending.state) return false;
        observed = d.revision; supported = true; return true;
      },
      accepts(d) { return supported || d.revision !== undefined ? !!pending && observed === pending.revision && d.revision === observed : true; },
      get supported() { return supported; },
      get revision() { return pending && pending.revision; },
      get rendered() { return !!pending && observed === pending.revision; }
    };
  }
  const RELAY = `(function(){var D=JSON.parse(document.getElementById('mk-data').textContent),f=document.getElementById('mk-real'),mode='use',sel=[];
function send(){if(f.contentWindow)f.contentWindow.postMessage({type:'designc-mockup',spec:D.spec,state:D.state,mode:mode,revision:D.revision,selected:sel},'*');}
f.addEventListener('load',send);
addEventListener('message',function(e){var d=e.data;if(!d||typeof d!=='object')return;
if(e.source===parent){if(d.type==='mockup-mode'){mode=d.mode==='select'?'select':'use';send();}else if(d.type==='mockup-selected'&&Array.isArray(d.ids)){sel=d.ids.filter(function(x){return typeof x==='string'});send();}else if(d.type==='mockup-update'&&Number.isSafeInteger(d.revision)&&d.revision>0&&d.revision>(D.revision||0)&&d.spec&&d.spec.screen===D.spec.screen&&typeof d.state==='string'){D.spec=d.spec;D.state=d.state;D.revision=d.revision;send();}return;}
if(e.source!==f.contentWindow)return;
if(d.type==='mockup-rendered'&&D.revision!==undefined&&d.revision===D.revision&&d.state===D.state)parent.postMessage(d,'*');
else if((d.type==='mockup-select'||d.type==='mockup-state')&&(d.revision===undefined||d.revision===D.revision))parent.postMessage(d,'*');});})();`;
  const originOf = url => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; } };
  function relayPage(spec, state, url) {
    const origin = originOf(url);
    if (!origin) return { error: 'ui.preview.url must be an http or https URL.' };
    const data = jsonData({ spec: stripLook(spec), state: state || null, origin });
    return { origin, csp: `default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-src ${origin}`,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Mockup</title><style>html,body,iframe{margin:0;border:0;width:100%;height:100%}</style></head><body><iframe id="mk-real" src="${esc(url)}"></iframe><script type="application/json" id="mk-data">${data}</script><script>${RELAY}</script></body></html>` };
  }

  // The paths a mockup name maps to inside a registry, and the one test of a name, shared by the store, the protocol and the tool.
  const specPath = name => `mockups/${name}/spec.json`;
  const validName = n => typeof n === 'string' && NAME_RE.test(n);

  /* Seeds. A new mockup starts as a valid draft spec: seed() from a code map screen (Ui.legacyDraft's skeleton: placements {role, name, from},
     state names), blank() for a new screen. The agent then rearranges it. A placement takes the pack component whose manifest `role` is
     its role, else the usual name for the role (new, when the pack has no such component). */
  const DEFAULT_COMPONENT = { button: 'Button', link: 'Link', textbox: 'TextField', searchbox: 'SearchField', checkbox: 'Checkbox', radio: 'Radio', combobox: 'Select', listbox: 'ListBox', switch: 'Switch', slider: 'Slider', spinbutton: 'NumberField', tab: 'Tab', option: 'Option', menuitem: 'MenuItem', heading: 'Heading' };
  const slug = t => String(t || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const pascal = t => String(t || '').split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('');
  const templateOf = templates => {
    const t = (templates || []).find(x => x && x.status === 'bound') || (templates || [])[0];
    if (!t) return { name: 'page', slot: 'main' };
    return { name: t.name, slot: Object.keys(isMap(t.slots) ? t.slots : {})[0] || 'main' };
  };
  function seed({ screen, skeleton = null, components = [], templates = [] } = {}) {
    const name = slug(screen) || 'screen';
    const t = templateOf(templates), comps = components || [];
    const ids = new Set(), list = [];
    for (const p of (skeleton && skeleton.placements) || []) {
      const m = comps.find(c => c && c.role === p.role), dflt = DEFAULT_COMPONENT[p.role] || pascal(p.role) || 'Element';
      let id = slug(`${p.role}-${p.name}`) || 'item', n = 2; const base = id;
      while (ids.has(id)) id = `${base}-${n++}`;
      ids.add(id);
      list.push({ id, component: m ? m.name : dflt, props: { label: String(p.name) }, locator: { role: String(p.role), name: String(p.name) }, ...(p.from ? { why: `From ${p.from}` } : {}) });
    }
    const names = skeleton && Array.isArray(skeleton.states) && skeleton.states.length ? skeleton.states.filter(x => x !== 'initial') : [];
    const states = {};
    for (const n of names.length ? names : ['ready']) states[n] = {};
    states[Object.keys(states)[0]].initial = true;
    return { screen: name, component: `${pascal(name) || 'Screen'}Page`, intent: `Draft mockup of the ${name} screen, read from the code map. Ask the agent to rearrange it.`, template: t.name, data: {}, slots: { [t.slot]: list }, states, status: 'minted' };
  }
  function blank(name, templates = []) {
    const t = templateOf(templates);
    return { screen: name, component: `${pascal(name) || 'Screen'}Page`, intent: `A new ${name} screen. Ask the agent what it should show.`, template: t.name, data: {}, slots: { [t.slot]: [] }, states: { ready: { initial: true } }, status: 'minted' };
  }

  // The text a select click puts in the agent's chat box.
  function selectLine(name, m) {
    const what = m.role && m.name ? `${m.role} "${m.name}"` : m.component;
    return `[mockup ${name}: ${what}, data-ui-id ${m.id}, slot ${m.slot}, component ${m.component}] `;
  }


  /* Selection (host side, per mockup): a list of {id, line}; line is the text the select click put in the chat box. */
  function toggleSel(list, m, line) {
    const l = Array.isArray(list) ? list : [];
    return l.some(x => x.id === m.id) ? { list: l.filter(x => x.id !== m.id), removed: l.find(x => x.id === m.id).line } : { list: l.concat({ id: m.id, line }), added: line };
  }
  const pruneSel = (list, ids) => (Array.isArray(list) ? list : []).filter(x => ids.includes(x.id));
  // Removes one exact line from the chat box text (first occurrence); unchanged when it is not there any more.
  const removeLine = (text, line) => { const i = String(text).indexOf(line); return i < 0 ? String(text) : String(text).slice(0, i) + String(text).slice(i + line.length); };


  // ---- M3: Agreed and Start change (pure). mockups/<name>/agreed.json is the record: who agreed, when, and later which change took it.
  const agreedText = ({ by, at, ...more }) => JSON.stringify({ agreed: true, by: String(by || 'unknown'), at, ...more }, null, 2) + '\n';
  function parseAgreed(text) {
    let o = null; try { o = JSON.parse(text); } catch { return null; }
    return isMap(o) && o.agreed === true && typeof o.by === 'string' ? o : null;
  }
  const statusOf = rec => (!rec ? 'draft' : rec.change ? 'in change' : 'agreed');
  // The spec that goes to ui/specs/<screen>.json: the mockup with the person's screen, element (component) and requirement (ticket) filled in.
  // element: the model element the screen realises (any name); component: its React component (PascalCase), defaulting to element.
  // The draft's own element never survives: it is written only when it differs from the component.
  function specFor(spec, { screen, element, component, requirement }) {
    const out = { ...spec, screen, component: component || element, status: 'minted' };
    delete out.element; delete out.look; delete out.source; // the Look overrides and the data binding belong to the mockup, not to a real spec
    if (element && element !== out.component) out.element = element;
    if (requirement) out.ticket = requirement; else delete out.ticket;
    return out;
  }
  // diff(current, next): the placements by data-ui-id (idOf), as the change shows it. current null: a new screen, planned.
  const canonJson = v => JSON.stringify(v, (k, x) => isMap(x) ? Object.fromEntries(Object.keys(x).sort().map(y => [y, x[y]])) : x);
  function diff(current, next) {
    let positional = false;
    const place = spec => {
      const m = new Map();
      for (const [slot, list] of Object.entries(isMap(spec && spec.slots) ? spec.slots : {})) (Array.isArray(list) ? list : []).forEach((pl, i) => {
        if (!isMap(pl)) return;
        if (!(typeof pl.id === 'string' && pl.id)) positional = true;
        m.set(idOf(pl, slot, i), { id: idOf(pl, slot, i), slot, at: i + 1, component: String(pl.component || ''), detail: canonJson({ props: pl.props || {}, locator: pl.locator || null, bind: pl.bind || {} }) });
      });
      return m;
    };
    const b = place(next);
    if (!isMap(current)) return { planned: true, positional, added: [...b.keys()], removed: [], moved: [], changed: [] };
    const a = place(current), added = [], removed = [], moved = [], changed = [];
    for (const [id, p] of b) {
      const q = a.get(id);
      if (!q) added.push(id);
      else if (q.slot !== p.slot) moved.push(`${id} (${q.slot} to ${p.slot})`);
      else if (q.at !== p.at) moved.push(`${id} (${p.slot} ${q.at} to ${p.at})`);
      else if (q.component !== p.component) changed.push(`${id} (${q.component} to ${p.component})`);
      else if (q.detail !== p.detail) changed.push(`${id} (props, locator or data)`);
    }
    for (const id of a.keys()) if (!b.has(id)) removed.push(id);
    // The model element the screen realises: a change of mapping is a difference too.
    const elOf = sp => (sp && (sp.element || sp.component)) || '';
    const el = elOf(current) !== elOf(next) ? { from: elOf(current), to: elOf(next) } : null;
    // The page's own React component, apart from the element: changing only it is a difference too.
    const cmp = (current && current.component || '') !== (next && next.component || '') ? { from: current && current.component || '', to: next && next.component || '' } : null;
    return { planned: false, positional, added, removed, moved, changed, ...(el ? { element: el } : {}), ...(cmp ? { component: cmp } : {}) };
  }
  function diffText(d) {
    const note = d.positional ? ' Placements without data-ui-id are compared by position.' : '';
    if (d.planned) return `A new screen, planned: ${d.added.length} placement${d.added.length === 1 ? '' : 's'}.${note}`;
    const parts = [...(d.element ? [`element: ${d.element.from || 'none'} → ${d.element.to || 'none'}`] : []), ...(d.component ? [`component: ${d.component.from || 'none'} → ${d.component.to || 'none'}`] : []), ...[['added', d.added], ['removed', d.removed], ['moved', d.moved], ['changed', d.changed]].filter(([, l]) => l.length).map(([k, l]) => `${k}: ${l.join(', ')}`)];
    return (parts.length ? parts.join('. ') + '.' : 'No difference from the current spec.') + note;
  }
  // Draft manifests (status planned) for the components a spec places that the pack has not: name, the props the mockup sets, the data
  // shapes it binds, and the states it shows. pack: {components: Map|array of manifests, templates: Map(name -> {t})|array}. Needs a slot that
  // accepts a category, so the entry is valid where it is placed. -> {entries: [{name, doc}], errors: []}
  const PLANNED_STATES = ['loading', 'empty', 'error', 'ready', 'forbidden', 'disabled'];
  function plannedFor({ spec, name = '', have = [], templates = [], importFrom = 'TODO' }) {
    const haveSet = new Set(have), errors = [], byName = new Map();
    const tpls = templates instanceof Map ? templates : new Map((templates || []).filter(t => t && t.name).map(t => [t.name, { t }]));
    const tpl = tpls.get(spec && spec.template), slots = new Map();
    const flat = (o, pre) => { for (const [k, v] of Object.entries(isMap(o) ? o : {})) { if (!isMap(v)) continue; const p = pre ? `${pre}.${k}` : k; slots.set(p, v); flat(v.subslots, p); } };
    flat(tpl && (tpl.t || tpl).slots, '');
    for (const [slot, list] of Object.entries(isMap(spec && spec.slots) ? spec.slots : {})) (Array.isArray(list) ? list : []).forEach(pl => {
      if (!isMap(pl) || typeof pl.component !== 'string' || haveSet.has(pl.component)) return;
      const e = byName.get(pl.component) || byName.set(pl.component, { props: {}, data: {}, accepts: null }).get(pl.component);
      const acc = slots.get(slot) && Array.isArray(slots.get(slot).accepts) ? slots.get(slot).accepts : [];
      e.accepts = e.accepts === null ? [...acc] : e.accepts.filter(c => acc.includes(c));
      for (const [k, v] of Object.entries(isMap(pl.props) ? pl.props : {})) {
        const t = typeof v === 'number' ? 'number' : typeof v === 'boolean' ? 'boolean' : typeof v === 'string' ? 'string' : null;
        if (t && !(k in e.props)) e.props[k] = { type: t };
      }
      for (const [prop, key] of Object.entries(isMap(pl.bind) ? pl.bind : {})) {
        const d = isMap(spec.data) ? spec.data[key] : null;
        if (isMap(d) && typeof d.shape === 'string') e.data[prop] = { shape: d.shape, required: true };
      }
    });
    const states = (isMap(spec && spec.states) ? Object.keys(spec.states) : []).filter(s => PLANNED_STATES.includes(s));
    const entries = [];
    for (const [n, e] of [...byName].sort((x, y) => x[0].localeCompare(y[0]))) {
      if (!/^[A-Z][A-Za-z0-9]*$/.test(n)) { errors.push(`${n} is not a usable component name (letters and digits, starting with a capital), so no planned entry can be drafted for it.`); continue; }
      if (!e.accepts || !e.accepts.length) { errors.push(`${n}: no pack category fits every slot that places it, so no planned entry can be drafted. Place it in a slot of a template that accepts one category.`); continue; }
      entries.push({ name: n, doc: { name: n, import: importFrom, category: e.accepts[0], description: `Planned from mockup ${name || 'draft'}; not built yet. Replace this draft with the real manifest.`, props: e.props, data: e.data, states: states.length ? states : ['ready'], status: 'planned', source: { path: `src/components/${n}.tsx` } } });
    }
    return { entries, errors };
  }
  /* Acceptance and scenario drafts (M4): files in mockups/<name>/acceptance/ and scenarios/, the same shapes as the registry's acceptance/*.yaml
     and test-scenarios/*.yaml, so a later Start change can write them to `target` unchanged. Nothing outside mockups/ is read or written. */
  const draftPath = (name, kind, id) => `mockups/${name}/${kind === 'acceptance' ? 'acceptance' : 'scenarios'}/${id}.yaml`;
  const targetPath = (kind, id) => `${kind === 'acceptance' ? 'acceptance' : 'test-scenarios'}/${id}.yaml`;
  // A draft's text pointed at the requirement Start change chose: only the top-level `requirement:` line changes (a draft without one gets it after the id line).
  const retarget = (text, requirement) => {
    const line = `requirement: ${JSON.stringify(String(requirement))}`, t = String(text);
    return /^requirement:.*$/m.test(t) ? t.replace(/^requirement:.*$/m, line) : t.replace(/^(id:.*)$/m, `$1\n${line}`);
  };
  const has = s => s != null && String(s).trim() !== '';
  const q = s => JSON.stringify(String(s));
  // What the acceptance form starts with: the mockup's states (a given line for each state the form has a row for), the first two selected
  // controls with a role and a name as locators, and the element whose name is the spec's component (or null: the person picks).
  function prefill({ spec, sel = [], placements = [], elements = [], rows = [] } = {}) {
    const s = isMap(spec) ? spec : {}, states = isMap(s.states) ? Object.keys(s.states) : [];
    const cases = {};
    for (const r of rows) if (states.includes(r)) cases[r] = { given: `the ${s.screen || 'screen'} screen is in the ${r} state` };
    const ids = new Set((sel || []).map(x => x.id));
    const locators = placements.filter(p => ids.has(p.id) && p.role && p.name).slice(0, 2).map(p => ({ role: p.role, name: p.name }));
    const el = elements.find(e => e === (s.element || s.component)) || null;
    return { states, cases, locators, element: el };
  }
  // The scenario form's starting steps: one "use the <role> "<name>"" line per selected control, in When.
  function scenarioPrefill({ spec, sel = [], placements = [] } = {}) {
    const ids = new Set((sel || []).map(x => x.id));
    const when = placements.filter(p => ids.has(p.id) && p.role && p.name).map(p => `the user uses the ${p.role} "${p.name}"`);
    return { given: `the ${(spec && spec.screen) || 'screen'} screen is shown`, when: when.join('\n'), then: '' };
  }
  const lines = t => String(t || '').split('\n').map(x => x.trim()).filter(Boolean);
  function validateScenario(f, { taken = [] } = {}) {
    const out = [], id = String(f.id || '').trim();
    if (!id) out.push('Give the scenario an id.');
    else if (!/^[A-Za-z0-9._-]+$/.test(id)) out.push('The id may use letters, digits, ".", "_" and "-".');
    else if (taken.includes(id)) out.push(`${id} is already used.`);
    if (!has(f.requirement)) out.push('Pick the requirement.');
    if (!has(f.title)) out.push('Give the scenario a title.');
    for (const k of ['given', 'when', 'then']) if (!lines(f[k]).length) out.push(`Say what ${k === 'given' ? 'is given' : k === 'when' ? 'happens' : 'must be true then'} (one step per line).`);
    return out;
  }
  // The file text, the layout renderer/test-scenarios.js fileText writes for a flat scenario, by: human.
  function scenarioYaml(f) {
    const block = k => `${k}:\n${lines(f[k]).map(v => `  - ${q(v)}`).join('\n')}`;
    return `id: ${String(f.id).trim()}\nrequirement: ${q(String(f.requirement).trim())}\ntitle: ${q(String(f.title).trim())}\n${f.edge_case === true ? 'edge_case: true\n' : ''}${block('given')}\n${block('when')}\n${block('then')}\nby: human\n`;
  }
  // The Jira key: the mockup's ticket, else the work item that carries one of the drafts' requirements (item.jira, target.jira, evidence jira).
  function jiraKeyFor({ spec, items = [], reqs = [], keyOf = () => null } = {}) {
    for (const it of items) {
      if (!it || !Array.isArray(it.requirements) || !it.requirements.some(r => reqs.includes(String(r)))) continue;
      const k = (typeof it.jira === 'string' && it.jira.trim()) || (it.target && typeof it.target.jira === 'string' && it.target.jira.trim()) || keyOf(it);
      if (k) return k;
    }
    return isMap(spec) && typeof spec.ticket === 'string' && spec.ticket.trim() ? spec.ticket.trim() : null;
  }
  // The text "Copy for Jira" puts on the clipboard: markdown a person pastes into a ticket. acceptance: parsed drafts {id, element, cases:[{state, given, when, then}]},
  // scenarios: parsed drafts {id, title, given, when, then}. r is the render() result for the current state.
  function jiraText({ name, spec, r, acceptance = [], scenarios = [], jira = null } = {}) {
    const states = (r && r.states) || [], pls = (r && r.placements) || [], news = (r && r.newComponents) || [];
    const L = [`${jira ? `${jira}: ` : ''}Screen ${name}${isMap(spec) && spec.intent ? ` - ${spec.intent}` : ''}`, '', `States: ${states.length ? states.join(', ') : 'none'}`, '', 'Placements:'];
    if (pls.length) for (const p of pls) L.push(`- ${p.component}${p.role && p.name ? ` (${p.role} "${p.name}")` : ''}${p.isNew ? ' [new component]' : ''}`); else L.push('- none yet');
    L.push('', `New components: ${news.length ? news.join(', ') : 'none'}`, '', 'Acceptance:');
    if (acceptance.length) for (const a of acceptance) {
      L.push(`- ${a.id}${a.element ? ` (${a.element})` : ''}`);
      for (const c of a.cases || []) L.push(`  - ${c.state}: Given ${c.given}${c.when ? `, When ${c.when}` : ''}, Then ${c.then}`);
    } else L.push('- none yet');
    L.push('', 'Scenarios:');
    if (scenarios.length) for (const t of scenarios) { const j = v => (Array.isArray(v) ? v : [v]).filter(Boolean).join('; '); L.push(`- ${t.id}: ${t.title || ''}`, `  - Given ${j(t.given)}`, `  - When ${j(t.when)}`, `  - Then ${j(t.then)}`); }
    else L.push('- none yet');
    return L.join('\n') + '\n';
  }
  return { dataFor, agreedText, parseAgreed, statusOf, specFor, diff, diffText, plannedFor, draftPath, targetPath, retarget, prefill, scenarioPrefill, validateScenario, scenarioYaml, jiraKeyFor, jiraText, toggleSel, pruneSel, removeLine, render, control, sampleHtml, slotOrder, stackOf, push, undo, redo, canUndo, canRedo, current, checkDraft, validValue, lookProblems, sourceProblems, tokenCss, effectiveTokens, lookFields, keepPlan, flatTokens, stripLook, LOOK_LIVE, seed, blank, slug, previewSession, relayPage, originOf, specPath, validName, selectLine, PAGE_CSP, NAME_RE, esc };
})();
if (typeof module !== 'undefined') module.exports = Mockup;
