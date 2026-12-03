# Bugs and requirement-free items

Date: 2026-12-01

Bugs and requirement-free items: `Work.validate` (and the Python mirror, word for word) lets a repo item name a `reason:` or `evidence:` instead of a requirement; evidence kind `bug` ({bug, expected, actual}) travels to `evidence.json` (schema branch `bug`) and BUILD.md's What's wrong. `Work.bugOf`, `escapeRow` for bug items (no `ref`, the item id as reference), `causeProblems` and `setCause` (the item's `cause:`). Grill-me's writer `propose_cause` (card; refused when a cited file is in neither the registry nor the codebase); Work's New bug and Why did this happen?; Done records `escape` and `escape_classified` from an approved cause. Set up's recommended layout (`Setup.layoutPlan`): folders, git-ignored `pages/` as the default import folder (main `restoreImportDir`, IPC `import:use`); Import reads the known folder with no dialog.
