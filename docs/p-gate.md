# The P gate

P checks a model of how the system behaves. The C4 model says what the system is. The P gate ties the two together, so a P proof does not outlive the design it proved. Everything below is a warning in the gate's "Worth a look" list. Nothing here blocks.

## Map elements to P machines: `d.p.machine`

On a container or component, name the P machines that model it:

```
db = container "Bookings Db" {
  properties { "d.p.machine" "BookingsDb, Writer" }
}
```

- The value is a comma list of machine names declared in `behaviour/*.p` or anywhere below `behaviour/` (generated drafts under `behaviour/generated/<slug>/PSrc/` count). The same machine name in two projects is fine.
- A name that no `.p` file declares is a warning: `Shop/Bookings Db: d.p.machine names machine "Ghost", which is not declared in behaviour/*.p`. Nothing is checked when `behaviour/` has no P files.
- Completion and hover know the property.

## Proofs go stale when the design changes

A P proof is fresh while a hash of what it ran against is unchanged. The hash always covered the schedule count, the `.pproj` and the `.p` files it lists. It now also covers the part of the design that the project's machines model:

- the elements whose `d.p.machine` names a machine declared in that project, with their properties, and
- every relationship that touches those elements, with its properties.

Change one of those (for example `d.retry` on a call, or `d.instances` on the element) and the proof reads as stale: "the design changed since the last run". Run it again to clear it.

This covers criterion P tests (the gate clause, the wizard and work badges) and the "Prove in model" idempotency proof under Properties in the Design sidebar.

Left out of the hash, because they do not change what P must prove: `d.why`, `d.suppress`, `d.code`, `d.repo`, `d.risk`, `d.aka`, and descriptions. A model with no `d.p.machine` hashes exactly as before, so existing records stay fresh.

Decision checks (`checks:` in `decisions/*.yaml`) are shell commands with no freshness hash, so they are not covered. See "Not done".

## Schedule count in decision checks

P explores one schedule by default, so a `p check` that passes proves little. A decision check that runs `p check` with no `-s` or `--schedules`, or with fewer than 1000, is a warning:

Only a real `p check` command is looked at: the command string is split on `&&`, `||`, `;`, `|` and newlines (quotes respected), and a part counts when its first word (after `VAR=value`) is `p` and its second is `check`. `echo p check` and `grep "p check" f` do not. `-s 1000`, `-s=1000`, `--schedules 1000` and `--schedules=1000` all set the count, and `1,000` or `1_000` are read as 1000.

```
D-12: check "p check -tc tcOptimistic" runs p check with no -s, so P explores one schedule. A pass proves little. Add -s 1000
```

Fix: write `p check -tc tcOptimistic -s 1000`. Superseded and retired decisions are skipped.

## Liveness nudge

P checks safety (nothing bad happens) with plain specs, and liveness (something good eventually happens) with a spec that has a `hot` state. Retries and at-least-once delivery are exactly where a system can be safe and still stall. You get a warning when:

- a relationship with `d.retry` (not `none`) or `d.delivery at-least-once` joins two elements that map to P machines, and no spec in `behaviour/*.p` has a hot state;
- the P specs have no hot state at all (the same note, without a relationship);
- a hot spec exists, but the retrying relationship names its event with `d.message` and no hot spec observes it.

Only safety is checked. Add a spec with a hot state so P also checks the system makes progress, for example that every escalated booking eventually gets a decision. No specs at all is not flagged here.

## Not done

- Decision check results carry no hash of what they ran against, so a passing decision check does not go stale when mapped design changes. Following up needs the check runner to record a `p_hash` for decision checks.
- `behaviour/` is read recursively (the app, the CLI and the handover). `PGenerated/`, `PCheckerOutput/`, `POutput/`, `bin/`, `obj/`, `node_modules/` and hidden folders are skipped.
- The mapping is by name only. P is not run to confirm that a machine really models the element.
