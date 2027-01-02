# The handover carries event contracts

Date: 2027-01-01

## What changed
- New `renderer/handover-events.js` (pure, dual-loaded): `events.json` (`designc.handover.events/1`, `docs/handover-events.schema.json` and example). One entry per event that an in-scope element publishes or consumes: pack, name, version, publishers, consumers, the payload with the pack's exact field names, and the value objects it reaches as named `definitions` (a field that holds one says `object: <Name>`).
- `handoverPlan` writes, lists and hashes it (`events:` in `handover.yaml`) outside the id, and adds one BUILD.md rule. No event: no file, no key, no rule.
- The interface version in elements.json (`attachInterfaces`) now covers the definitions an event reaches, so a change inside Money is a new version. An event with no value object gets the hash it always had.
- `events.json` is a generated name for send-off and resend (`EarlierQuestions`).

## Decisions
- Value objects are named definitions, not inlined, so a generator writes each type once. A field says `object: Money`; a primitive says `type`. This avoids a value object named like a primitive being ambiguous.
- An event is in the file when any element that publishes or consumes it is in scope (or there is no scope). The interface is on both ends anyway.
- `core-handover.js` gets wiring only (one `HE` const and about ten changed lines); it is still under 1000 lines.

## Not done
- `min`, `max`, `minLength`, `maxLength` and `pattern` are dropped by `Domain.read`, so they are not in the file and nothing generated from it enforces them.
- Transport, topics and envelopes.
