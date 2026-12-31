# Mockup Look: the frame draws with the design tokens

Date: 2026-12-31

- `Mockup.render` takes an optional `tokens` (the parsed `design-tokens/tokens.json`) and emits the groups it knows (color, fontSize, radius, space, fontFamily) as CSS custom properties; the fixed CSS reads them with today's values as fallbacks. Values that are not plain CSS (the pack's colour names) are skipped. The frame's CSP, sandbox and script are unchanged.
- `mockup-serve.js` reads the project's tokens file, else the pinned pack registry's (`?tokens=<registry>`, read only).
- Edit panel, Look: colour pickers, number + unit for lengths and spacing, selects for font and density. Overrides live in `mockups/<name>/spec.json` under `look` ({"color.primary": "#0b5fff"}), validated by `checkDraft` (plain CSS only), one undo step each, redrawn at once. `look` is not part of the real spec schema: Start change and the real-components relay drop it.
- Keep in tokens file: diff of the overridden tokens against the file, written to the project's tokens file only after a confirm. Tokens that come from a pack registry are not written; the confirm offers to copy the changed values.
- Tests: `test/mockup-look.test.js`, `e2e/mockup-edit.spec.js` (change a colour, frame changes, undo, Keep). Docs: `docs/mockups.md`.
