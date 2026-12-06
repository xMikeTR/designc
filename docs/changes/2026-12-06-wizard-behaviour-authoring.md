# Item wizard D3: author behaviour from the diagram

Date: 2026-12-06

Slice D3 of `plans/item-wizard.md`. In wizard step 3 (Behaviour) the diagram is where criteria and scenarios are added and counted. Other steps are unchanged; no structure is drawn or edited.

- **Right-click.** On an element in step 3: + Acceptance criterion, + Test scenario, + Quality scenario. Each calls the existing `addSnippet` (the + Add flow, `renderer/add-snippets.js`): a pre-filled buffer, nothing written until Save. `AddSnippets.build` takes an optional `element`; for `ac` and `qas` it replaces the requirement's own guess (artifact, `element:`), for `ts` it adds an `element:` line. Without `element` the output is byte for byte what it was.
- **Which requirement.** The one the wizard is open on (first still open), else the first; with several requirements, "Author for" buttons in the step choose. An item with no requirement: the criterion and quality entries are greyed with the reason (they belong to a requirement); a bug item offers a test scenario for one of its bug lines (asks which when there are several), written with `repro_of` and no requirement.
- **Badges.** `Wizard.badges` (pure) counts, per element, the criteria (`requirement` is the item's, `element`), quality scenarios (`artifact`) and test scenarios (`element`, and a requirement of the item or a `repro_of` of the item). The view folds counts onto the drawn box and draws them with the existing node badge. Red when a criterion verified by `p` on the element has a failing last run, via the new `PRun.state` (same last-run rule as `PRun.clauses`); stale, could-not-run (toolchain) and no run stay neutral. Counted elements are not dimmed.

## Decisions

- Test scenarios had no element field, so they could not be counted per element. The snippet now writes an optional `element:` (records.schema.json lists it; display only, never a gate input). Existing test scenarios carry none and are not counted on any element.
- "Approval" is Save in the + Add buffer, the existing flow; the mint_* cards are Grill-me's route and were not reused for hand authoring.
- A failing run is red whatever hash it ran against, as the gate clause is (`p_hash` is only compared on a pass).

Tests: `test/wizard.test.js` (badges: bundle item, bug item, unresolved element, failing, passing, stale, no run, toolchain, latest wins, non-p), `test/add-snippets.test.js` (picked element); e2e "user can add an acceptance criterion by right-clicking an element in wizard step 3" and "a failing P run turns the element badge red in wizard step 3" (a fake `p` that passes `--version` and fails the rest).
