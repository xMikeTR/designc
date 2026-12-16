# Mockups: Agreed and Start change (M3)

Date: 2026-12-16

- Toolbar **Agreed**: a card shows the count of new components (not in the pack), then writes `mockups/<name>/agreed.json` (who, when) and a `mockup_agreed` ledger line. An agreed mockup is read-only: Undo and Redo are disabled and `edit_mockup` refuses it. **New draft from this** copies it to a new name.
- On an agreed mockup, **Start change**: a form (Requirement, Element, Screen name; "New requirement…" writes a stub), a review card with the difference against the current `ui/specs/<screen>.json` (added, removed, moved, changed by data-ui-id; a new screen is "planned"), then the existing Start change flow. The spec is checked with `mint_ui_spec`'s rules and written, with `ticket` set to the requirement, and committed on the change branch.
- The mockups folder is committed on the base branch first (a change needs a clean tree), so other drafts do not block it.
- `agreed.json` on the branch records the change; the Mockups list and toolbar show draft, agreed or "in change: <id>".
- Hook for later slices: `MOCKUP_CARRY_OVER` (renderer/mockupview.js), an array of async writers Start change runs after the spec is written, each `({name, screen, element, requirement, change, write}) => {done: [paths]} | {error}`. Empty by default.
- Limits: the spec must pass the pack checks (a pinned pack, components the pack has); a mockup with new components cannot start a change until the pack has them.
