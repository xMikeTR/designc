/* designc desktop: UG012, a modal popup that nothing in the pack provides modal behaviour for. Pure, no I/O, dual-load like renderer/ui-writes.js.
   docs: docs/ui-state-graph.md (UG012), docs/ui-contract.md (`provides`)

   A popup with `host.mode: "modal"` needs a backdrop, an inert page behind, focus kept inside and Escape. The pack says what provides that
   with `provides: ["modal"]`, on a component manifest or on a template (a claim about its `layout`). The spec says what it needs, and this
   compares the two: satisfied when its template provides modal, or at least one component in the pack does (bound, or planned: the "we
   will build one" route; a minted or deprecated one does not count). Otherwise the build would have to invent the behaviour (a hand-written
   backdrop with inline styles, which the Factory's page rules reject). `anchored` popups are not affected.
   Advice only: a warning, never a gate clause. A template that provides without a `layout` is a pack error (Ui.readPack). */
const UiModal = (() => {
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  const isModal = spec => isMap(spec) && isMap(spec.host) && spec.host.mode === 'modal';
  const provides = (x, what) => isMap(x) && Array.isArray(x.provides) && x.provides.includes(what);
  const counts = m => m.status === 'bound' || m.status === 'planned';
  // The manifests that satisfy it, sorted by name: bound or planned components that provide modal.
  const providers = comps => (Array.isArray(comps) ? comps : []).filter(m => isMap(m) && provides(m, 'modal') && counts(m)).sort((a, b) => (a.name < b.name ? -1 : 1));
  const FIX = 'Mark the library component (or the template layout) that provides modal behaviour with provides: ["modal"], or plan a new shared component for it (a manifest with status planned and provides: ["modal"])';
  // null, or {message, fix}. `tpl` is the template the spec names (unknown is the pack check's to say); `comps` the pack's manifests.
  function gap(spec, tpl, comps) {
    if (!isModal(spec) || !isMap(tpl) || (provides(tpl, 'modal') && isMap(tpl.layout)) || providers(comps).length) return null;
    return { message: `Popup ${spec.screen} is modal and uses template ${spec.template}, but nothing in the pack provides modal behaviour (no template or component says provides: modal). The build would have to invent the backdrop, the inert page behind, focus handling and Escape.`, fix: FIX };
  }
  return { gap, provides, providers, isModal, FIX };
})();
if (typeof module === 'object' && module.exports) module.exports = UiModal;
