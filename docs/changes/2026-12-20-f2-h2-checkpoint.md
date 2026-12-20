# 20 Dec 2026: the Factory's checkpoint on a sent change (F2 H2)

Plan: `AgenticHarnessSystems/plans/f2-design-merge.md`, slice H2.

- A sent change shows a **Factory** line in the Send off section, read from the registry's `pipeline.jsonl` rows for the change's handover (`renderer/factorystate.js`): Sent, awaiting build; Building (with the stage); Checkpoint; Parked; Failed; Built; Done.
- **Checkpoint.** The Factory parks a run as `run_ended` status `parked`; its reason is the checkpoint message. The view reads the unit and findings from that wording and says what to do: fix the design on the change branch, Send off again, approve the new commit on the PR, resume the run. It shows the resume flag, `--run-id <id>`.
- **Re-send keeps the handover name.** A change that was sent before re-freezes `handovers/<name>` in place when its design changed (same folder, new files), because the Factory run names that folder. An unchanged design is left alone. A new handover folder is no longer made per send. The one place a frozen handover is replaced is the `handover:replace` IPC: trusted folder, a `change/*` branch, and the folder must already be committed there (the old text stays in git).
- **Bring in main.** When `origin/<base>` has commits the branch lacks, one button fetches the base and merges it into the change branch. Clean: Send off again updates the PR. Conflict: the merge is given up, the conflicting files are listed, and you resolve by hand (no conflict view yet). Nothing is pushed.
- **Check the Factory** fetches the base and reads again. Done means the handover folder is on `origin/<base>` (the registry PR is squash-completed, so the branch commit is never an ancestor) or the Factory wrote `handover_closed`.
- Every git call goes through the trusted-folder check. No new setting.

Not recorded by the Factory in the registry (read from message wording, or not available): the checkpoint kind and failed unit as fields; `registry_approved`, `code_merged`, `registry_checked` and the code and registry PR urls (run ledger only); a "registry PR completed" row.
