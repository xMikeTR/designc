# Mockups

A mockup is a draft screen spec in `mockups/<name>/spec.json`, drawn live in the Mockups view (activity bar, or "Mock up" on a Code map UI screen). It is the same shape as `ui/specs/<screen>.json` (`docs/ui-screen-spec.schema.json`), but it is a draft: a component the pack does not have is allowed, drawn as a marked placeholder and counted as "new component".

A mockup is never read by the gate, a freeze, a handover or the model. It is just a folder `mockups/` in the registry. A person promotes a draft by asking the agent to mint a real spec (`mint_ui_spec`).

## Who writes it

- The Mockups view: "New screen", "Mock up" (seeds from the code map controls via `legacyDraft`), Undo and Redo.
- The agent: `edit_mockup {name, spec}`. Checked against the spec schema, then written at once and only inside `mockups/<name>/spec.json`, one undo step, no approval card. Every other agent write still asks. Allowed for the compose role.
- An editor or ACP agent writing the file: the view sees the change and keeps it as a new undo step.

## The page

The view loads `mockup://m/<name>?state=<state>` in `<iframe sandbox="allow-scripts">` (no `allow-same-origin`). The `mockup:` protocol is served by the main process (`mockup-serve.js`) and refuses any host but `m`, any name outside `^[a-z][a-z0-9-]*$`, and any path outside the registry. The page has its own CSP (no network); the app's CSP only gains `frame-src mockup:`.

Each placement is `<div class="mk-pl" data-ui-id data-slot data-component data-role data-name>`.

## Messages (plain HTML mode)

Origin of the frame is the string `"null"` (sandbox). The view accepts a message only when `e.source` is the frame window and `e.origin === 'null'`.

| Direction | Message |
|---|---|
| host to frame | `{type:'mockup-mode', mode:'use'|'select'}` |
| frame to host | `{type:'mockup-select', id, slot, component, role, name}` (in select mode a click selects; the view puts `[mockup <name>: role "x", data-ui-id id, slot s, component C]` into the agent chat box) |
| host to frame | `{type:'mockup-selected', ids:[...]}` (the placements to keep outlined; the relay folds it into `designc-mockup.selected`) |
| frame to host | `{type:'mockup-state', to}` (a transition control in the page switches the state) |

## Real components mode (only when `ui.preview.url` is set)

The view shows a "Real components" toggle. The frame is `mockup://m/<name>?real=1`, a relay page whose CSP allows a frame of that one origin only. The relay frames `ui.preview.url` and posts to that one child frame:

`{type:'designc-mockup', spec, state, mode, selected}`

`selected` is the list of placement ids the person has selected; the page outlines them (optional: an older page ignores it).

The Factory UI contract kit has the page that listens: `ui-contract/preview/mockup.html` (set `ui.preview.url` to `http://<dev server>/ui-contract/preview/mockup.html`). It draws the spec with `SpecPreview` and the app's own registry, and answers (the relay passes these up to the host unchanged in meaning):

- `{type:'mockup-select', id, slot, component, role, name}` (select mode: a click on a placement)
- `{type:'mockup-state', to}` (use mode: a click on a placement that a transition names)

The nested frame inherits the sandbox (`allow-scripts` only), so the preview page has an opaque origin too: a message aimed at the app's origin would never arrive, and `e.origin` is `"null"`. So the relay targets the child window (`'*'`) and trusts `e.source === the child frame`; the page trusts `e.source === parent`. The draft spec holds no secrets. The page's module and asset requests carry `Origin: null`, so the dev server must allow that origin (Vite: `server.cors: { origin: true }`; the kit README has the section "Mockup preview page"). Cookies, storage and same-origin requests of the page do not work (the page needs none).

Proved on the Factory fixture app (real components, a state switch from the toolbar and from a click, a select click landing in the agent chat box): `Designc/m1-drive-real/run.sh`.

## Selecting

In Select mode a click on a placement toggles it: the view keeps the selection per mockup (ids), outlines those placements in the frame (plain page and real page), and appends or removes that placement's line in the agent chat box (it removes the line only while that exact line is still there). The agent panel is not opened by a click. The toolbar shows a chip "N selected" (hidden at 0) with "Ask the agent" (opens the panel, focuses the box) and "Clear" (empties the selection and removes its lines). The selection clears when you switch mockup, survives a state switch and a redraw after an agent edit, and drops ids that no longer exist.
