# Mockups sample

One screen, taken from a requirement to an agreed mockup to a spec, with every file the flow writes already in place. It is made up (a reinsurance bordereaux portal) and uses no model, no dev server and no npm. Open it with File, Open Mockups Sample.

The folder is a git repo with one commit, because Start change is a git branch. Everything below is on `main`, as if the change had been merged.

| Step | What | Open this file | In this view |
| --- | --- | --- | --- |
| 1 Intent | Underwriters browse bordereaux, filter, see total premium. Mapped to the element it changes. | `requirements/RE-2001.yaml` | Design sidebar, Requirements; or Explorer |
| 2 Model | Underwriter, the Bordereaux app, its Portal (React) and API. The Portal is the UI element the screen belongs to. | `model/workspace.dsl` | Design, C4 sheet |
| 3 Agreed | The mockup v1, marked Agreed (read-only), with the change it started. Its drafts sit beside it. | `mockups/bordereaux/spec.json`, `agreed.json`, `acceptance/`, `scenarios/` | Mockups, pick `bordereaux` |
| 4 Spec | What Start change wrote from v1: the minted screen spec naming RE-2001, the one component the pack lacked as a planned pack entry, and the acceptance and scenario drafts moved to their real place. | `ui/specs/bordereaux.json`, `ui/pack/components/ExportMenu.json`, `acceptance/AC-RE2001-1.yaml`, `test-scenarios/TS-RE2001-1.yaml` | Explorer (open the files) |
| 5 Live | The mockup v2 is a draft (not agreed): v1 plus one more new component. Switch states, Select a control, Undo, press Agreed, then Start change. | `mockups/bordereaux-v2/spec.json` | Mockups, pick `bordereaux-v2` |

The ledger (`ledger/designc.jsonl`) holds the events the flow leaves: the pack pin, `mockup_agreed` and `change_started`, each marked `"sample": true`.

The gate is not ready on purpose, and has no errors: the one blocking clause is the next real step ("ui/specs/bordereaux.json: spec not bound", which needs the rendered previews from the Factory). ExportMenu is a planned component, so the gate notes it and the handover would list it as a build item before the screen.
