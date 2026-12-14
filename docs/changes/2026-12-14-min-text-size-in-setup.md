# Smallest text allowed is a Set up field

Date: 2026-12-14

`ux.minTextSize` in designc.json (default 12) could only be changed by hand editing.

- Set up this folder has a "Smallest text allowed (px)" number field (own small section, shown for design and UI pack registries). It follows the `ui.required` pattern: `draft.ux = {minTextSize}` is loaded from the file, validated in `Setup.validate` (blank or a number from 1 to 100), and written by `Setup.merge`. Blank removes the key and an emptied `ux`; other keys in the file and in `ux` are kept; the default 12 is never written when unset. A `ux` that is not an object is left alone, with a note and an Open designc.json button (as for `ui`).
- The gate message and the Design-sidebar hint for a too-small text size now say "lower Smallest text allowed in Set up". The clause keeps its "Open tokens file" button and gains a "Set up" button that opens Set up scrolled to the field (`data-a="setupux"`).
- Tests: `test/setup-min-text.test.js`; two e2e journeys (design registry, UI pack registry).
- Docs: README.md, AGENTS.md, docs/pipeline-contract.md.
