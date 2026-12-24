# Send off after a stopped build, and in a clone with no local main

## Questions from an earlier build

When a build stops, the questions it raised (ND-xxxx) stay open in the ledger. That history is never changed or deleted.

Send off treats an open question as **earlier** when all of these hold:

- the question names the run that raised it (`run_id`, or `payload.run_id`);
- that run is over (its last event is `run_ended`, not `run_started`);
- the handover the run built had, when the question was raised, a design revision (the `revision` on the `handover` event) that differs from the design being sent now.

Anything else keeps blocking: a question raised on the same design, a question whose run is still going, and a question with no run or no handover recorded.

Earlier questions are not counted by the gate for Send off (the preflight and the freeze both use the same filtered gate). The Send off pane lists them under "Questions from the earlier build", with the run and handover they came from, so they stay readable. The gate elsewhere (status bar, Gate view) still shows them as open until someone answers them.

"Design" means the model revision: the model text plus the files it includes. A change only to acceptance or requirement files does not change it.

The rule is one pure function, `EarlierQuestions.split` (`renderer/earlier-questions.js`), tested in `test/earlier-questions.test.js`.

When Approve on PR is not offered, the Factory section says why in one line (`data-fs-approve-why`).

## The base branch

The base of a change is found as the local branch, else `origin/<base>`. `git.resolveBase` (main process) and `BaseRef.find` (renderer) apply that rule; the base-moved check, the rebase and the design diff use it. No branch is created or moved. The base name is the change record's `base`, so a default branch with another name works the same way.
