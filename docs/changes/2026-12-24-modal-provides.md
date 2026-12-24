# A modal popup needs something in the pack that provides modal behaviour

Date: 2026-12-24

## What changed

- A popup spec with `host.mode: "modal"` can use a template such as `confirm-dialog` whose description says the page behind is inert, while the library has no backdrop, focus or Escape component. The build then hand-writes a backdrop, which the page rules reject. designc now says so at design time.
- New optional `provides: ["modal"]` (closed list, one value) on a component manifest and on a template (a template that provides it needs a `layout`; without one it is a pack problem). It is a claim set only after reading the source: backdrop, page behind inert, focus kept inside, Escape. Never from a name alone.
- New warning UG012 (advice only, never blocks): a modal popup is satisfied when its template provides modal, or at least one `bound` or `planned` component does. `minted` and `deprecated` do not count. No link from a spec to a component name. Ways out: mark the library component or layout, or plan a new shared component.
- Shown in the Design sidebar UI list, the Approve and bind confirm, the change review "Screen advice" row (before Send off), `read_ui_spec` and mint-spec cards, and the CLI check (`gate.notes`).
- Handover: a frozen modal popup copies the manifests of all providers although no slot places them, and `ui.json` lists them under `screens[].modal.components` (`name`, `path`, `sha256`, `status: "planned"` when planned). The field stays in the frozen files.
- Agent: tool descriptions of `mint_ui_component`, `add_pack_component`, `mint_ui_template`, `add_pack_template` know the field; `ui-pack` and `compose-screen` skills say when to set it and, in compose-screen, to check `read_ui_pack` for a provider before minting. UI list rows show a small "modal" tag.

## Files

`renderer/ui-modal.js` (new, pure), `renderer/ui.js`, `renderer/ui-screen-notes.js`, `renderer/core-handover.js`, `renderer/app.js`, `renderer/changeview.js`, `renderer/agent.js`, `renderer/index.html`, `renderer/ui-schemas.js` (generated), `skills/ui-pack/SKILL.md`, `skills/compose-screen/SKILL.md`, docs, `test/ui-modal.test.js`.

## Schema and contract changes

- `docs/ui-component-manifest.schema.json`, `docs/ui-template.schema.json`: optional `provides`.
- `docs/handover-ui.schema.json`: optional screen property `modal` (additive; same `designc.handover.ui/1`). Older packs without the field stay valid and pin the same.

## Decisions

- A capability on the pack, not a pointer from the spec to a component name: the spec says what it needs, the pack says what it offers.
- UG012 uses the warning channel and the gate's notes; it is never a clause.
- Mockups and approved preview pictures draw the template layout and placed components only, never a modal component or backdrop. Not changed.
- Out of scope: detecting dialogs in code (role, aria-modal, native dialog) and one-click suggestions from that.
