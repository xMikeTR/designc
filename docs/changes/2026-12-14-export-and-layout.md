# A component's export and a template's layout module

Date: 2026-12-14

Slice G4 of plans/ui-pack-gaps.md. The Factory (G3) generates the app's component registry from these fields.

- `docs/ui-component-manifest.schema.json`: optional `export`, `"default"` or `"named"`. Absent means a named export with the manifest's name.
- `docs/ui-template.schema.json`: optional `layout` `{import, export}`, both required, `import` non-empty, `export` a JS identifier or `"default"`. Absent means the slots are stacked as plain blocks in template order.
- `renderer/ui-schemas.js` regenerated. Packs without the fields validate, pin and hash exactly as before; handover copies are verbatim, so they carry the fields unchanged.
- Catalogue sets `export` for a default export and `layout` only for a layout module it has read, never invented. It does not catalogue a prop a component lacks: that is a small component in the app with its own module.
- Generated scenario tests (`ui-contract/tests/<screen>.scenarios.page.test.tsx`) take the page as a named or a default export and render inside `ui-contract/setup.{tsx,jsx}` when the app has one (plain pass-through when not). The test text changed, so scenario handovers of existing screens get a new hash once.
- The UI view has no panel that shows a component's import or a template's detail beyond the minted file in the card, which shows both fields as written, so no view change.
- Tests: `test/ui-export-layout.test.js`; golden `test/golden/orders.scenarios.page.test.tsx` updated.
- Docs: docs/ui-contract.md.
