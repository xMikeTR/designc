# The handover carries the design values on arrows

Date: 2027-01-01

## What changed
- `metamodel/designc.yaml` gains a per-property flag, `handover: true`. It is on `d.interaction`, `d.delivery`, `d.idempotent`, `d.retry`, `d.retry.max`, `d.timeout`, `d.encrypted`, `d.authenticated`, `d.concurrency`, `d.writes`, `d.calls`, `d.fanout`, `d.notify`, `d.poll.interval` and `d.why`, and off `d.operation`, `d.message`, `d.suppress` and `d.items`. `Metamodel.validate` refuses a non-boolean flag; `Metamodel.load().HANDOVER` lists the flagged names.
- New `renderer/handover-relationships.js` (pure, dual-loaded): `relationships.json` (`designc.handover.relationships/1`, `docs/handover-relationships.schema.json` and example). One entry per arrow with a coded end (own or inherited) that declares a flagged property: `{from, to, label, properties}`, ends as drawn, values typed (numbers stay numbers, lists stay arrays), no defaults. Structural and person arrows are skipped. Sorted by from, to, label, then serialised properties.
- `handoverPlan` writes, lists and hashes it (`relationships:` in `handover.yaml`) outside the id, as for `dependencies.json`, and adds one BUILD.md rule. No entries: no file, no key, no rule, so a handover without arrow values is byte-identical.
- `relationships.json` is a generated name for send-off and resend (`EarlierQuestions`).

## Decisions
- A value the checker cannot read (for example `d.timeout "soon"`) is left out rather than refusing the freeze: the checker already reports it, and the file never holds a guess.
- The module is loaded by `core-handover.js` (so through `core.js`) and by `index.html`; `core.js` itself, over the size limit, is unchanged.

## Not done
- `d.cache*` and `d.duration` are not in the metamodel yet; when added, the flag is all they need.
