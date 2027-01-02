# Send off after a stopped build, and in a clone with no local main

## Questions from an earlier build

When a build stops, the questions it raised (ND-xxxx) stay open in the ledger. That history is never changed or deleted.

Send off treats an open question as **earlier** when all of these hold:

- the question names the run that raised it (`run_id`, or `payload.run_id`);
- that run is over (its last event is `run_ended`, not `run_started`);
- the handover that run built (the latest `handover` ledger event at or before the question) carried a different design from the one a freeze would carry now (below).

Anything else keeps blocking: a question raised on the same design, a question whose run is still going, a question with no run or no handover recorded, and a question whose earlier design cannot be read.

Earlier questions are not counted by the gate for Send off (the preflight and the freeze both use the same filtered gate). The Send off pane lists them under "Questions from the earlier build", with the run and handover they came from, so they stay readable. The gate elsewhere (status bar, Gate view) still shows them as open until someone answers them.

### What "the same design" compares

Not the model text alone: a ui spec, a preview, a scenario or an acceptance criterion can change while the model revision stays the same. The comparison is between two `handover.yaml` texts, the earlier one and the one a freeze would write now (a dry run of the same freeze plan; nothing is written). Each lists every frozen file as `path` and `hash`.

- **Compared**: the path and hash of every file in the two `files:` lists that is a design input: the model and its includes, requirements, decisions, evals, scenarios, acceptance criteria, tokens, behaviour, vocabulary, ui specs, previews, the component pack, domain packs, contracts, features. A file added, removed or changed is a changed design.
- **Ignored, header lines**: `id`, `created`, `by` and `revision`. They say who froze it, when and under which name, not what it holds. (The revision is only a shortcut: a different model text is a changed design without reading anything.)
- **Ignored, generated files**: `elements.json`, `BUILD.md`, `dependencies.json`, `relationships.json`, `events.json`, `tests.json`, `landing.json`, `evidence.json`, `agents.json`, `acceptance-checks.json`, `domain.json`, `ui.json`, `scenarios.json`, `tests/acceptance/**`, `references/*.map.json`, `ui-contract/tests/**`. designc derives them from the inputs, so a generator upgrade with the same inputs is not a changed design. The list is `EarlierQuestions.isGenerated`; a unit test fails if `core-handover.js` writes a top-level file it does not know.
- **Revision form**: the `handover` ledger event stores `7de46471`, `handover.yaml` has `r-7de46471`. `EarlierQuestions.normRev` is the one place that makes them comparable.

Where the earlier text comes from: the handover event's `commit` is the head before the freeze, and a re-freeze keeps the handover's name, so designc reads `handovers/<id>/handover.yaml` from the oldest commit titled "Freeze handover <id>" or "Re-freeze handover <id>" made at or after the event's second. If there is no such commit, git cannot be read, or the dry freeze is refused, the answer is "unreadable" and the question keeps blocking.

The rule is pure (`EarlierQuestions.judge` and `split`, `renderer/earlier-questions.js`). The reads are `renderer/earlier-inputs.js`, which the synchronous `sendGate()` reads from; until it has answered, questions block. Send off asks again for the design as it is at the click. Tests: `test/earlier-questions.test.js` (the rule), `test/earlier-inputs.test.js` (through the real `sendGate`, including the same design resent), `e2e/earlier-questions.spec.js`.

When Approve on PR is not offered, the Factory section says why in one line (`data-fs-approve-why`).

## The base branch

The base of a change is found as the local branch, else `origin/<base>`. `git.resolveBase` (main process) and `BaseRef.find` (renderer) apply that rule; the base-moved check, the rebase and the design diff use it. No branch is created or moved. The base name is the change record's `base`, so a default branch with another name works the same way.
