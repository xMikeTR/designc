# ui.json says which file each popup belongs in

Date: 2026-12-26

## What changed

- Each new-style popup (a spec with `host.screen` and no `host.state`) in `ui.json` can carry `"layout": { "file": "src/loans/RenewDialog.tsx", "shared": false }`.
- Rules: the page file never moves. A popup goes in the page's feature folder (the page's own folder when it is named after the screen or component, else `<page folder>/<screen>`), as `<Component>` with the page file's extension. A `file` on the popup's own spec wins. The same component popped up from two pages goes to `shared/` beside their feature folders; this is worked out from all specs, not only those in the handover.
- The field is absent on pages and old-style popups, when `designc.json` `ui.layout` is `"own"`, and for every popup of a page when one of them falls outside the page element's code area (`d.code`, own or inherited).
- The paths use the same form as the page spec's `file`. In a split repo where `file` starts with the repo key, `d.code` is read with that prefix.
- Present layouts are part of the handover id. Without a layout, `ui.json` and the id are byte-identical to before.
- Consumers may ignore the field; nothing in designc or the Factory enforces it yet.

## Files

`renderer/core-handover.js`, `renderer/app.js` (one line), `docs/handover-ui.schema.json`, `docs/handover-ui.example.json`, `test/ui-layout-handover.test.js`.

## Schema changes

`docs/handover-ui.schema.json`: optional screen property `layout` (additive; same `designc.handover.ui/1`).
