# 20 Dec 2026: the full resume command (F2 slice C2)

Plan: `AgenticHarnessSystems/plans/f2-design-merge.md`, slice C2. Before, the resume command on a checkpoint said `run <the options of the first run> --run-id ...`, so the person had to remember how the first run was started.

- **Schema** (`renderer/ledger.js`, generated `python/designc/ledger_schema.json`, Python mirror in `ledger.py`): `run_started` takes an optional `resume: {args: string[]}`, the `run` subcommand's arguments as given. New rule `resume_shape` (a non-empty list of strings). Old rows stay valid.
- **Showing it** (`renderer/factorystate.js`, `renderer/changeview.js`): when the run's `run_started` has `resume.args`, the checkpoint shows `dotnet run --project src/Factory.S2 -- <args>` with a Copy button. An arg with a space or a quote is wrapped in single quotes (a single quote inside becomes `'\''`). Without `resume.args` (older rows, a malformed field) the old placeholder text stays.
- The Factory records the args on its run start row and projects them here in its own C2 PR, with `--run-id <id>` added when the first run had none and any option named like a token, key, secret or password dropped with its value.
- Docs: `docs/pipeline-contract.md`.
