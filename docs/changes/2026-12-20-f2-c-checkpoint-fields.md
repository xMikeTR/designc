# 20 Dec 2026: checkpoint and code_merged as ledger fields (F2 slice C)

Plan: `AgenticHarnessSystems/plans/f2-design-merge.md`, slice C. Closes the gap H2 left: designc read the checkpoint kind and failed unit out of `run_ended.reason` text.

- **Schema** (`renderer/ledger.js`, generated `python/designc/ledger_schema.json`, Python mirror in `ledger.py`):
  - `run_ended` takes an optional `checkpoint`: `{kind: unit|full_check|drift|replan, unit?, findings?}`. `findings` is **one string** (the Factory's own message), not a list. New rule `checkpoint_shape`.
  - New pipeline kind `code_merged`: `run`, `code_pr` required; `handover`, `registry_pr`, `registry_commit` optional. Names follow the Factory run ledger's `code_merged` row.
  - Old rows stay valid: nothing new is required.
- **Reading** (`renderer/factorystate.js`): `run_ended.checkpoint` and `code_merged` are read first. The wording of `reason` is only a fallback for rows written before this change, or when the field is malformed. The Built state shows the code PR from `code_merged`.
- Findings from the field drop the trailing "Next: ..." advice, as the text fallback does.
- Docs: `docs/pipeline-contract.md`.
- The Factory writes both from its run ledger (checkpoint row, `code_merged` row, `registry_approved` PR) in its own slice C PR, pinned to this change.
