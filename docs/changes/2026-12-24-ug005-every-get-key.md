# UG005 covers every piece of data a screen loads

Date: 2026-12-24

## What changed

- UG005 used to fire only when some state already had `pending`. A popup that declared `tags` with source `GET /api/tags` and had only editing and invalid states got no warning, so the built page showed an empty dropdown when the list failed to load.
- Now, per data key whose source is a `GET`, UG005 warns when no state lists the key in `pending` or none lists it in `failed`. One finding per key: "'tags' is loaded from GET /api/tags, but no state shows it loading or failing." plus a fix line. Same code, same advice-only level; no new code because the meaning is the same (a load the screen does not say what to show for).
- Not reported: a key covered by a state with `failed`, a generic error state (an `error` message, no `failed` keys), or a failure state that sets the key in its `data`; a key that is `pending` when the screen-level finding (no failure state at all) already fires; a popup whose host page has the same `GET` source.
- Popups: the popup row (Design sidebar, change review, agent tools) shows its own finding. `UiScreenNotes` passes the host page to `analyse(popup, {host})`.

## Checked over the bundled specs

New warnings: `orders-grid-bulk-tag` (popup, real incident shape) and `orders-tag` in `fixtures/scenario-registry`: both true. The master/detail `selected` key in the showcase and `ui-project` fixtures stays silent because their error state sets it in `data`.

## Not in the machine

A popup's own `pending` and `failed` states are in the combined machine and in `paths`, with `data arrives` and `request fails` as steps. The overlay state's `meta` has no `pending`, `failed` or `error`, unlike a page state. Adding them is a change to the handover's `machine`, so it was left out; see the report.

## Tests

`test/ui-load-states.test.js` (neutral fixture), `test/ui-screen-notes.test.js`, and the study-scenarios e2e (the other popup of the page shows UG005 for `tags`; the fixed wait was replaced by a wait on the scenarios being loaded).
