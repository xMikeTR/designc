# Overlays in the page machine (O1)

Date: 2026-12-21

Plan: `AgenticHarnessSystems/plans/ui-overlay-machine.md`, slice O1 (designc). O2 is the Factory side.

## What changed

- Screen spec schema (`docs/ui-screen-spec.schema.json`, regenerated `renderer/ui-schemas.js`): `host.state` is optional; new `host.from`, `host.mode` (`anchored | modal`), `host.anchor` may be `<overlay screen>/<placement id>`; transition `sends` and `closes`; state `unsaved`. A spec with `host.state` behaves exactly as before.
- `renderer/ui.js`: `hostRules` skips the state and opening-transition checks for a new-style overlay; new `overlayRules` (same clause channel) for: unhandled `sends`, `unsaved` with no exit, replace-anchor problems and loops, missing `mode`, no way to close, `sends`/`closes` outside an overlay.
- `renderer/ui-graph.js`: `toXState`, `paths`, `analyse` take `{overlays}` and build one combined XState v5 machine (parallel `page` and `overlay` regions, plain JSON). `overlaysOf`, `isNewOverlay` exported. `unsaved` is in state `meta` for every spec.
- `renderer/core-handover.js`: the page's `ui.json` entry carries the combined `machine`, `paths` and `overlays`; new-style overlay screens have no `machine` or `paths`.
- `renderer/test-scenarios.js`: a scenario on an overlay opened from another overlay clicks the page anchor, then the option.
- `docs/handover-ui.schema.json`: additive (`overlays`, `machine.type` and `meta`, `target_pair`, step `from_pair`, `to_pair`, `sends`).
- Fixture `fixtures/scenario-registry`: the neutral tags flow (`orders-grid` and three overlays) and the `menu` and `confirm-dialog` pack templates.
- Docs: `docs/ui-state-graph.md` (Overlays), `docs/ui-contract.md`.

## Decisions the plan left open

- Event names: overlay events are `<overlay screen>/<EVENT>`; opening from a page placement is the plain click event.
- `host.from` cannot be a guard in plain JSON; it is in `meta` and enforced by `paths()`.
- `mode` is required for a new-style overlay (an error), because the close and focus rules depend on it.
- Paths are over pairs `page|overlay`; the page's own triggers are taken only while the overlay is closed.
- A replace overlay opens where the overlay it replaces opens; its `sends` are checked in those page states.
- Fixture: `Save` has `commits: true`, so the gate lists the usual "committing" scenario clause for it, as it does for `orders`; no UI clause.

## Follow-up (O1b): DISMISS

Every new-style overlay state in the combined machine now has `on.DISMISS: 'closed'` and `meta.events.DISMISS: {to: 'closed', on: {dismiss: 'escape' | 'outside'}}` (escape for modal, outside for anchored), so the Factory's `withDismiss` is a no-op and the brief shows designc's machine verbatim. Not in `paths` (the Factory's path steps cannot act on `dismiss`; it has per-overlay Escape and outside checks). Docs: `docs/ui-state-graph.md`; `docs/handover-ui.schema.json` (below).
