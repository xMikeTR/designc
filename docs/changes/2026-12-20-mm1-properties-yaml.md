# 20 Dec 2026: the d.* properties are defined in one file (MM1)

Plan: `AgenticHarnessSystems/plans/metamodel-mm.md`, slice MM1. No behaviour change.

- `metamodel/designc.yaml` now holds every `d.*` property for elements and relationships: kind, allowed values, and (for the ones the inspector edits) group and help text. It replaces the hand-written `SPECS` in `renderer/core.js` and `CORE_PROPS` in `renderer/canvas/vocabulary.js`; both are built from it at load (`renderer/metamodel.js`). `registerProperties` and `registerRules` work as before; each load builds fresh tables.
- **Loading.** The renderer is sandboxed with plain script tags and cannot read or parse YAML, and no YAML parser may ship in it. So the YAML is converted by `node scripts/gen-metamodel.js` into `renderer/metamodel-data.js` (same pattern as `ui-schemas.js`), which both the renderer and Node load; `js-yaml`, already a dependency, is used only by that script. `--check` fails when the generated file is stale, and a test runs it.
- **Fails loudly.** A malformed entry (unknown field, bad kind, enum without values, name not `d.*`, unknown top-level key) throws at load and in the generator, naming the file, target, property and field.
- Test `test/metamodel.test.js` deep-equals the built tables to `test/fixtures/metamodel-snapshot.json`, the hand-written SPECS and CORE_PROPS captured before the change.
- `metamodel/**` is in `package.json` `build.files`.
- To add or change a property: edit the YAML, run `node scripts/gen-metamodel.js`, commit both files.
