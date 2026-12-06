# Check subject schema: `decision` is optional, the Python reader mirrors it

Date: 2026-12-06

PRs #59/#61 made `decision` optional on ledger `check` events (`check_needs_subject`: decision, criterion, or element with property), but two places still disagreed.

- **`renderer/ledger.js`** `check` now lists `decision` in `optional` and `types` (string), so the generated `python/designc/ledger_schema.json` states it. Strict consumers no longer reject decision checks. `element` is already an envelope field.
- **`python/designc/registry.py`** `GATE_KINDS['check']` mirrors ledger.js: required `check`, `outcome`, `source`; optional adds `decision`, `criterion`, `p_hash`, `property`, `proof`, `commit`; `proof` is `model` or `code`. `_valid` enforces the subject rule, so criterion and property checks are kept and a check with no subject is dropped. `verify.py` reads checks by `decision` with `.get`, so events without it are skipped there.

Tests: `python/tests/test_check_subject.py`; the schema sync test in `test/ledger.schema.test.js` covers the regenerated file.
