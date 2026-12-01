/* designc desktop: where one requirement is on the way from page to built, and the one next step. Pure, no I/O, dual-loaded like
   work.js: <script src="flow.js"> in the renderer, require('./renderer/flow.js') from tests. Display and navigation only: never a gate
   input. The steps are the same for a new module and a migration; parity, when a requirement has it, is shown on its own line.
   Every `next` names an action the Design sidebar runs with one click (a card or a dialog still asks the person where it decides). */
const Flow = (() => {
  const STEPS = [
    { key: 'mapped', label: 'mapped to elements' },
    { key: 'described', label: 'test scenarios' },
    { key: 'specified', label: 'acceptance criteria' },
    { key: 'itemised', label: 'work item' },
    // The change is drawn for the item (landings/<item>.yaml): one layer for all its requirements, each change naming its own.
    { key: 'landed', label: 'where it lands approved' },
    { key: 'frozen', label: 'frozen' },
    { key: 'done', label: 'done' },
  ];
  // s: {elements: n, codeMap: bool, landing: 'none'|'proposed'|'approved' (the layer of the open item, or the requirement's own
  //     from before items had layers), scenarios: n, ui: bool (an element is tagged UI),
  //     acceptance: n, items: [{id, frozen: bool, state: 'backlog'|'active'|'done'}]}.
  // A step that does not apply is done: no acceptance criteria are asked of a requirement with no UI element.
  // Returns {steps: [{key, label, done}], stage (the last step done in order, or 'imported'), index, total, next: {action, label, item?} | null}.
  function of(s) {
    const items = Array.isArray(s.items) ? s.items : [];
    const done = {
      mapped: s.elements > 0,
      landed: s.landing === 'approved',
      described: s.scenarios > 0,
      specified: !s.ui || s.acceptance > 0,
      itemised: items.length > 0,
      frozen: items.length > 0 && items.every(i => i.frozen || i.state === 'done'),
      done: items.length > 0 && items.every(i => i.state === 'done'),
    };
    const steps = STEPS.map(x => ({ ...x, done: done[x.key] }));
    let stage = 'imported', index = 0;
    for (const x of steps) { if (!x.done) break; stage = x.key; index++; }
    const first = steps.find(x => !x.done);
    const open = items.find(i => !i.frozen && i.state !== 'done') || items.find(i => i.state !== 'done');
    const NEXT = {
      mapped: { action: 'map', label: 'Map to elements' },
      landed: !s.codeMap ? { action: 'extract', label: 'Extract the code map, to say where it lands' }
        : { ...(s.landing === 'proposed' ? { action: 'reviewland', label: `Review where ${open ? open.id : 'it'} lands` } : { action: 'land', label: `Propose where ${open ? open.id : 'it'} lands` }), item: open ? open.id : null },
      described: { action: 'scenarios', label: 'Draft test scenarios' },
      specified: { action: 'acceptance', label: 'Draft acceptance criteria' },
      itemised: { action: 'item', label: 'New work item' },
      frozen: { action: 'freeze', label: `Freeze ${open ? open.id : 'the item'}`, item: open ? open.id : null },
      done: { action: 'work', label: `Build ${open ? open.id : 'the item'} and mark it done`, item: open ? open.id : null },
    };
    return { steps, stage, index, total: steps.length, next: first ? NEXT[first.key] : null };
  }
  return { STEPS, of };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Flow;
