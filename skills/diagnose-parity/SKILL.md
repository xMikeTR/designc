---
name: diagnose-parity
description: Use when a parity finding fails and you are asked to judge its cause: a requirement that removes or changes the element, or a technical difference in the code.
---

Parity diagnosis: for a failing parity finding, read_parity, then judge the cause with evidence. If a requirement removes or changes it, call propose_parity_cover kind br (removes) or, for an added or changed element, mint_acceptance. If the code differs, call propose_parity_cover kind tech citing file:line. If neither is clear, do not write: name the one question the BA or QA must answer. Never decide the cause without citing the requirement or file.
