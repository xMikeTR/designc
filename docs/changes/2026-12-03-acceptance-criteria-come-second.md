# Acceptance criteria come second

Date: 2026-12-03

Behaviour-first session BF2 (plans/behaviour-first.md).

- `Flow.STEPS`: `specified` (acceptance criteria) now follows `mapped`, before `described` and `qualified`, for every requirement. Stage and "n of 8" follow the new order; Next names the first step not passed.
- `Domain.terms(packs)`, `Domain.linkTerms(list, packs)`, `Domain.vocabulary(packs)` (renderer/domain.js, pure, unit-tested). `Core.termNotes` now uses `linkTerms`, so the gate note and the chips share one matching (bare `Name` or `pack/Name`).
- `draftAcceptance` adds the vocabulary paragraph (built from the pinned packs by name and kind) when packs are pinned; words outside a pack remain allowed (notes only).
- Term chips (`termChipsHtml`, app.js) on the Acceptance list in the Design sidebar and on the mint card: a pack entry links to the pack file at its line, with its kind; an unknown term has a warning mark and the tooltip "not in a pinned domain pack (warning only)".
- Each `scopedOnly` entry in the Design gate panel has a Draft acceptance criteria button (`data-flow="acceptance"`, the flow's own action).
- 4a (Next after approving "Tag X as UI?"): at main the label already moved on to Draft acceptance criteria in the e2e journey, so no code defect was found. The journey now also asserts the tag prompt and No UI here are gone and the acceptance dot is still open. It deliberately does not click Next: the e2e app offers the default ACP agents, so the click would start a real agent.
- Not changed: canvas files, ARCHITECTURE.md.
