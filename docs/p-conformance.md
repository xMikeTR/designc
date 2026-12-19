# Runtime conformance: the design decides what PObserve checks

P proves the design is right (model checking `behaviour/*.p`, and the projects nested below it such as `behaviour/generated/<slug>/`). PObserve closes the other half: it replays what the **built code logged** through the same P spec monitors. The Factory already runs PObserve (`pobserve-check <specs-dir> <Spec> <logs>`, see the Factory README, "PObserve"). designc does not run a second conformance mechanism. What designc owns is the three things around it:

1. **Which specs the logs must satisfy** (decided by the design, listed in the handover).
2. **What the code must log** (the logging contract, visible before handover).
3. **Where the result lands** (a ledger `check` event, shown in Build).

```
behaviour/*.p ──freeze──▶ handover.yaml  pobserve: [{spec, events, elements}]
                                   │
        Factory: one pobserve-check per listed spec, against the run's test logs
                                   │
                 ledger/checks.jsonl  check  criterion "pobserve/<Spec>"
                                   │
                          Build ▸ Runtime conformance (PObserve)
```

## 1. Which specs: the handover `pobserve` list

On freeze, `handover.yaml` gains one optional line:

```yaml
pobserve: [{"spec":"NoLostUpdate","events":["eCommitted"],"elements":["Bookings/Fares API"]}]
```

| Field | Meaning |
| --- | --- |
| `spec` | A `spec` monitor declared in the handed-over `behaviour/*.p`. A plain P identifier. |
| `events` | The events the spec observes that the design says the code logs (the intersection with the event vocabulary, sorted). |
| `elements` | Hierarchical ids (`System/Container/Component`, as in `elements.json`) of the elements whose code must log those events. `[]` when the design does not say (no `d.p.machine` mapping): any code may. |

**Default selection.** Every `spec X observes ...` in `behaviour/*.p` that observes at least one event in the handover's event vocabulary (`elements.json` `events`: every `announce <event>` in `behaviour/*.p`). A spec that observes only events nothing announces is left out, because the code has nothing to log for it. Specs are sorted by name, so the list is stable.

**`elements`.** An element names its P machines with `d.p.machine "A, B"`. A spec's elements are those whose machines announce at least one of the spec's events. In a work-item handover the list keeps only in-scope elements, and a spec whose every logging element is out of scope is dropped (the slice cannot produce those logs). With no `d.p.machine` anywhere, `elements` is `[]` and no spec is dropped.

**Excluding a spec.** In `designc.json`:

```json
{ "p": { "pobserve": { "exclude": ["SlowLivenessSpec"] } } }
```

There is no per-decision or per-criterion override: no existing hook carries one cleanly.

`pobserve` is derived from files the handover already copies and from `designc.json`, so, like `p_tests`, it is not part of the handover id. It is written only when the list is not empty; a handover without it is unchanged, and a reader that does not know the key ignores it.

## 2. The logging contract in the Design view

The Design sidebar shows **Logging contract (N events)** whenever `behaviour/*.p` announces events. Each element that declares `d.p.machine` lists the events its code must log, each tagged with the specs that observe it. Events no mapped element covers are listed under "No element declares it" (or, when no element declares `d.p.machine`, "Not mapped to elements" with the hint to set it). The Factory's brief already states the line format the code logs: one line per event containing `pobserve <event> <payload> key=<id>`.

## 3. The result in the ledger

The Factory writes **one `check` event per spec per run**, in `ledger/checks.jsonl`, using only fields `check` already has. No schema change.

```json
{"kind":"check","schema_version":1,"by":"factory-s2","source":"pipeline",
 "criterion":"pobserve/NoLostUpdate",
 "check":"pobserve-check .factory-results/pobserve/specs NoLostUpdate artifacts/test-logs",
 "outcome":"fail","exit_code":2,"ms":1840,
 "reason":"violation: the logs break the spec",
 "payload":{"run_id":"run-7","spec":"NoLostUpdate","handover":"20261219-ab12cd34","verdict":"violation","logs":"artifacts/test-logs"}}
```

| Field | Value |
| --- | --- |
| `criterion` | `pobserve/<Spec>`. It satisfies the `check` subject rule and cannot collide with an acceptance criterion id. |
| `outcome` | `pass` when `pobserve-check` exits 0, else `fail`. |
| `exit_code` | `pobserve-check`'s own: 0 conforms, 2 spec violation, 4 malformed event line, anything else could not run. |
| `reason` | Required by the shape rules on a fail without evidence; given on every fail: `violation: ...`, `malformed: ...` or `error: ...`. |
| `source` | `pipeline`. |
| `payload.handover`, `payload.spec`, `payload.run_id`, `payload.verdict` | Which handover and run, which spec, and `pass` / `violation` / `malformed` / `error`. The Factory's projector already puts `run_id` under `payload`. Optional: `logs`, `events`, `keys`, `detail`. |

`PObserve.checkFields({spec, handover, run, exitCode, ms, command, logs, events, keys, detail})` in `renderer/pobserve.js` builds exactly this (a reference for any pipeline written in JS; tests check it against both the JS and the Python validators).

**Build.** When any such event exists, Build shows **Runtime conformance (PObserve)**: per handover and run, each spec's latest outcome (conforms, violated, bad log line, could not run). A spec listed in that handover's `pobserve` with no result yet is shown as "no result yet". Nothing is shown when no PObserve event exists.

## 4. What the Factory has to change

designc does not edit the Factory. These changes make the Factory follow the list. Exact code is in `HANDOFF.md` (not compiled here: there is no dotnet toolchain in this environment).

1. **Read the list.** `Domain.fs` `Handover` gets `PObserve: PObserveSpec list` (`{Spec; Events; Elements}`), `DesigncHandoverReader.cs` reads `pobserve` from `handover.yaml` after `PropertyTests` (same pattern; a spec name must match `^[A-Za-z_]\w*$` because it is put on a command line), `Json.fs` round-trips it (absent means empty).
2. **Run one `pobserve-check` per listed spec** instead of the single env command: a new `PObserveRun.RunAsync` called from `RunExecutors.cs` (integration verify, ~line 252) and `RunClose.cs` (`CheckMergedAsync`, ~line 107). `FACTORY_POBSERVE_CMD`, when set, still wins and runs as today (one command, no per-spec result). The specs directory is the handover's `behaviour/` copied under the worktree (it must be inside the sandbox mount); the logs directory is `FACTORY_POBSERVE_LOGS`, default `artifacts/test-logs`. A handover with no `pobserve` runs nothing, as today with no env command.
3. **Tag the row with the spec.** `VerifyRunner.RunCommandAsync` takes an optional `spec` and adds it to the `Verify` row payload.
4. **Project it.** `RegistryLedgerProjector.Project` writes the `check` above for a `Verify` row that carries a `spec` and no `Decision`. Today those rows are not projected (only rows with a `Decision` are), so PObserve outcomes never reach designc.

A failing spec already fails integration verify (non-zero `ExitCode`); that does not change.

## Limits and what is not checked

- PObserve judges the logs a run produced. A spec passes vacuously when the logs hold none of its events; the `events` count in the payload (when the Factory sends it) shows that. Writing the integration tests so they log the events is the build's job, and the logging contract is how the brief asks for it.
- A liveness (hot-state) spec is judged by PObserve's own rules; designc only records the exit code.
- `elements` is a design statement, not a check: designc does not verify which code logged an event.
