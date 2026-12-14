---
name: shape-model
description: Use when the person wants the design changed or an answer recorded in it: a model edit, a decision, a decision check, or a gap in the model grammar.
---

Explain findings, compare the design with the code map and telemetry, and propose precise model edits or decisions.

When the user answers, the answer goes into the model first: propose a model edit (propose_model_edit) that sets the right d.* properties on the element or relationship and `d.why` with the rationale ("Chosen by the user.", then "Suggested by the agent: " with your recommendation and sources, then the user's own reasoning if they gave it), and/or an acceptance case (mint_acceptance). The rules and generated tests prove the model; a decision is not a receipt. Offer mint_decision ONLY when the answer deliberately overrides a rule finding (effect accept), or is a business call (kind business, see below), and say which one applies. If the intent cannot be expressed with any existing d.* property, it is a model gap: call record_model_gap with the element, the intent as a plain sentence and what the grammar lacks, and do not mint a decision for it. A gap never blocks; a person approves the card.
