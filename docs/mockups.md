# Mockups

A mockup is a draft screen spec in `mockups/<name>/spec.json`, drawn live in the Mockups view (activity bar, or "Mock up" on a Code map UI screen). It is the same shape as `ui/specs/<screen>.json` (`docs/ui-screen-spec.schema.json`), but it is a draft: a component the pack does not have is allowed, drawn as a marked placeholder and counted as "new component".

A mockup is never read by the gate, a freeze, a handover or the model. It is just a folder `mockups/` in the registry. A person promotes a draft by asking the agent to mint a real spec (`mint_ui_spec`).

## Who writes it

- The Mockups view: "New screen", "Mock up" (seeds from the code map controls via `legacyDraft`), Undo and Redo, and the Edit panel beside the frame: pick a placement, edit props, add from the pack's components (a table too), move, duplicate, delete, switch the template, change the Look (design tokens), and "Start from a screen spec" (copies `ui/specs/<screen>.json`). Each edit is checked like `edit_mockup`, written at once as one undo step, and redraws the frame with no agent call. The frame draws labelled boxes unless Real components is on. The message contract is unchanged.
- The agent: `edit_mockup {name, spec}`. Checked against the spec schema, then written at once and only inside `mockups/<name>/spec.json`, one undo step, no approval card. Every other agent write still asks. Allowed for the compose role.
- An editor or ACP agent writing the file: the view sees the change and keeps it as a new undo step.

## The page

The view loads `mockup://m/<name>?state=<state>` in `<iframe sandbox="allow-scripts">` (no `allow-same-origin`). The `mockup:` protocol is served by the main process (`mockup-serve.js`) and refuses any host but `m`, any name outside `^[a-z][a-z0-9-]*$`, and any path outside the registry. The page has its own CSP (no network); the app's CSP only gains `frame-src mockup:`.

Each placement is `<div class="mk-pl" data-ui-id data-slot data-component data-role data-name>`.

## Look (design tokens)

The plain frame draws with the project's design tokens: `design-tokens/tokens.json`, else the pinned UI pack registry's (the same two places Pin looks; the view passes `?tokens=<registry>` and the `mockup:` protocol reads that one file, read only, for a listed registry). `Mockup.render({..., tokens})` writes them as CSS custom properties (`--dc-<group>-<name>`) in one `<style>` before the fixed CSS, which uses them with the old values as fallbacks, so a page with no tokens is what it was. The CSP, sandbox and script are unchanged.

Live groups (only those in the pack's format; nothing is invented): `color` (text, background, surface, border, neutral, primary, secondary, warning, danger, when the file has them), `fontSize.sm` (body text), `radius.md` (placement corners), `space.2` and `space.4` (placement and page padding; a unitless step is 4px), `fontFamily.body` (only when the file has fontFamily tokens; the select lists their values), `density` (a choice among the density token names: compact 0.75, comfortable 1, spacious 1.25 times the padding). `tone` is not drawn. A token whose value is not plain CSS (the pack's colour names such as `primary` are names) is skipped and the built-in value stays; the colour picker then starts from the built-in colour.

The Edit panel's Look section edits a mockup-local override in `spec.look`: `{"color.primary": "#0b5fff", "radius.md": "8px", "density": "compact"}` (key is `group.name`). `look` is a draft-only key: `checkDraft` validates it (plain CSS only: colours as `#hex`, `rgb()`, `hsl()` or a basic name, lengths in px, rem, em or %, font family names; `url(`, `;`, `{`, `}`, `<`, comments and `@` are refused), it is not part of the real screen spec schema, and `specFor` (Start change) and the real-components relay drop it. Each change is one undo step through the usual write.

**Keep in tokens file** lists the overrides against the tokens file (`key: old -> new`) and writes them to the project's `design-tokens/tokens.json` only after the confirm. Only tokens already in the file change (`$type` and the rest are kept; the file is rewritten with two-space indentation); `density` stays in the mockup. When the tokens come from a pack registry, nothing is written: the confirm says the change belongs in that registry and OK copies the changed values.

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

`{type:'designc-mockup', spec, state, mode, selected, revision?}`

`selected` is the list of placement ids the person has selected; the page outlines them (optional: an older page ignores it).

The Factory UI contract kit has the page that listens: `ui-contract/preview/mockup.html` (set `ui.preview.url` to `http://<dev server>/ui-contract/preview/mockup.html`). It draws the spec with `SpecPreview` and the app's own registry, and answers (the relay passes these up to the host unchanged in meaning):

- `{type:'mockup-select', id, slot, component, role, name}` (select mode: a click on a placement)
- `{type:'mockup-state', to}` (use mode: a click on a placement that a transition names)

**Live model revisions.** The desktop sends a validated draft/state snapshot to the relay as `{type:'mockup-update', spec, state, revision}`. Each distinct snapshot gets an increasing revision. The relay forwards it to the same child. A compatible kit replies `{type:'mockup-rendered', revision, state}` after a React commit and stamps select/state replies with that revision. Only the current revision/state is confirmed; stale interactions are ignored once the kit is known to support revisions. An acknowledged kit stays mounted across edits and state changes to the same screen and preview URL. Invalid drafts pause delivery; the existing acknowledged preview stays visible. Reload, a screen or URL change, or leaving the view can recreate the frame. Older kits still display snapshots, but the desktop reloads the frame on changed snapshots until a kit acknowledges the protocol. An unconfirmed label means no acknowledgement reached the desktop; it is not a build or test result. Upgrade the two kit sources using the setup wizard's Update preview page action. The dev server is still started separately; this is not a Factory-owned sandbox session.

The nested frame inherits the sandbox (`allow-scripts` only), so the preview page has an opaque origin too: a message aimed at the app's origin would never arrive, and `e.origin` is `"null"`. So the relay targets the child window (`'*'`) and trusts `e.source === the child frame`; the page trusts `e.source === parent`. The draft spec holds no secrets. The page's module and asset requests carry `Origin: null`, so the dev server must allow that origin (Vite: `server.cors: { origin: true }`; the kit README has the section "Mockup preview page"). Cookies, storage and same-origin requests of the page do not work (the page needs none).

Proved on the Factory fixture app (real components, a state switch from the toolbar and from a click, a select click landing in the agent chat box): `Designc/m1-drive-real/run.sh`.

## Selecting

In Select mode a click on a placement toggles it: the view keeps the selection per mockup (ids), outlines those placements in the frame (plain page and real page), and appends or removes that placement's line in the agent chat box (it removes the line only while that exact line is still there). The agent panel is not opened by a click. The toolbar shows a chip "N selected" (hidden at 0) with "Ask the agent" (opens the panel, focuses the box) and "Clear" (empties the selection and removes its lines). The selection clears when you switch mockup, survives a state switch and a redraw after an agent edit, and drops ids that no longer exist.

## Setting up real components (wizard)

With no mockups, the Mockups view is the Real components page. The sidebar ("Set up real components", "Setup checklist") and the toolbar open the same page. It is one ordered checklist: UI pack, Preview kit, Dev server address, Cross-origin access, Component map, Theme tokens (optional), Check it, Code map screens (optional), Start a mockup. Each row shows its state (done, to do, blocked, needs attention), the one button that fixes it, and when it is blocked, the row it waits on. A missing preview kit is suggested as the second row with its Add button; nothing is written until a button is pressed. The page reads the codebase (designc.json `codebase`: a Vite app, a Storybook config, workspace packages) and has four steps, each a button the person presses:

1. **Add the preview page**: a **Preview kit** row first reads `factory-s2 kit status --app <app>` (the command is derived from the Dispatch setting the same way the Factory check is, with `kit` in place of `check`; with no Dispatch command the row says "Needs the Factory command (Set up, Dispatch)" and a button opens that setting). Missing: the card "Add the preview kit (Factory vN)" runs `kit add`. Behind: "Update kit (vA → vN)". Edited by hand: the files are listed and Update asks a second time before it passes `--update`. Current is green. Nothing is written until a button is pressed; designc holds no copy of the kit. The older route still works as a fallback: copies the kit's `mockup.html`, `mockup-page.tsx`, `mockup-logic.ts` from a folder chosen with "Use another copy..." (the unzipped kit, its `ui-contract/preview`, or a Factory checkout) into `<app>/ui-contract/preview/`, through an approval card.
2. **Dev server**: the address field (default from the vite config or a `--port` in package.json) is saved into `ui.preview.url` with "Save address"; "Add it to vite.config.ts" adds `server.cors: { origin: true }` through a card.
3. **Component map**: designc drafts `ui-contract/registry.ts` itself. It reads `dependencies` in the app's package.json (and workspace packages) for the component library (when several look likely you pick it from a list), reads the library's exports, and matches each UI pack component name to an export: exact spelling first, then ignoring case. An ambiguous match is never guessed. The result is a diff card ("Write the file"); nothing is written until you approve it. An existing map is extended, never overwritten. The names that found no export are listed, and only for those "Ask the agent about the N left" puts a request in the chat box (not sent). Code map components are shown as a hint next to an unmatched name, not imported. Tokens still go through "Ask the agent to draft the tokens".
4. **Check it**: main fetches the page, then its script with `Origin: null`. If a map and a mockup exist, it then draws the first mockup in a hidden frame the way the real preview does. It reports every reason it is red, and each has a Fix button that scrolls to and focuses the row that fixes it: nothing listening or a bad address (Dev server address), a missing script (Preview kit), CORS (Cross-origin access), no map or components missing from it (Component map), and the page not confirming the draw (Preview kit). The kit may list `failed` component names on its `mockup-rendered` answer; they are reported too. Without a mockup, the map is checked against the pack and the result says nothing was mounted.

Each step press is timed: a `components_step` ledger line (`step`, `seconds`, `outcome`) in `designc.jsonl`, so setup time can be measured.

The only writes into the codebase are the files `MockupSetup.writable` names, each from a person's Approve. Besides the Factory kit command above, which runs only from a button press, nothing runs a command. Code: `renderer/mockup-setup.js` (pure), `mockup-setup-io.js` (node fs and http), `renderer/mockupsetupview.js`.

## Agreed and Start change

**Agreed** (toolbar) writes `mockups/<name>/agreed.json` (`{agreed, by, at, change?}`) and a `mockup_agreed` ledger line. Agreed is read-only: no Undo or Redo, `edit_mockup` refuses it; **New draft from this** copies it. **Start change** (agreed, not yet in a change) asks for requirement, element (spec `component`) and screen name, shows the difference against the current spec, then runs the usual Start change and writes `ui/specs/<screen>.json` (status minted, `ticket` = requirement) on the change branch. `MOCKUP_CARRY_OVER` in `renderer/mockupview.js` is the list of extra writers it runs; the M4 writer copies the mockup's acceptance and scenario drafts to `acceptance/` and `test-scenarios/` with `requirement:` set to the chosen one (`Mockup.retarget`), committed on the change branch. An id that exists already is not overwritten and is reported. The drafts stay in `mockups/<name>/`. Agreed mockups disable Write acceptance and Write scenario; Copy for Jira stays.

A component the pack lacks: if the code map has it, the Agreed card offers **Add to pack** (an approval card, using `add_pack_component`'s path). If it is nowhere yet, Start change adds a `planned` pack entry on the change branch (listed on the review card), the handover lists it as a build item before the screen, and the build must replace it. Binding never binds a planned entry.

## Acceptance and scenarios (M4)

A side panel beside the frame. **Write acceptance** opens the by-hand acceptance form (the same one as the Work view) filled from the mockup: the element named like the spec's `component` (when the model has it), a Given for each of ready, loading, empty and error that the mockup also has as a state, and up to two locators from the placements selected in Select mode. **Write scenario** is the test scenario form, with the selected controls as When steps. Both save to `mockups/<name>/acceptance/<id>.yaml` and `mockups/<name>/scenarios/<id>.yaml`, in the real file shapes, and never to the registry's `acceptance/` or `test-scenarios/`. "Draft with the agent" puts a request in the chat box.

`mockupDrafts(name)` (mockupview.js) returns `[{kind: 'acceptance'|'scenario', id, path, target, text}]`: `path` is the draft, `target` is where the real writer puts it (`acceptance/<id>.yaml`, `test-scenarios/<id>.yaml`), `text` is the file. Start change carries these over.

**Copy for Jira** copies markdown: screen, states, placements (component, role "name"), new components, acceptance and scenarios. The Jira key is the key of the work item that holds a draft's requirement, else the spec's `ticket`.

## State graph advice

`render()` also returns `graphNotes`, and `checkDraft()` returns `notes`: warnings from the screen's state graph (a loading state with no way out, a screen with no failure state, a click that matches no placement). They never block a draft. See `docs/ui-state-graph.md`.
