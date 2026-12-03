# Guided flow

Date: 2026-12-01

Guided flow: `renderer/flow.js` (pure: `Flow.of` gives a requirement's steps mapped, landed, described, specified, itemised, frozen, done, and the one next action) drawn by `flowHtml` (workview.js) on each requirement row, its Next button run by `flowNext` (app.js); the parity line shows only for a requirement a parity scenario proves. `Work.fromRequirement` derives a repo item from the model (writes from `d.code`, repo from `d.repo` through `designc.json` repos, `ui:` per spec whose component is an element, `review: landing` when approved, gate from `designc.json` `work.gate`) and lists what the person still decides; `workFromRequirement` writes it through `workNew`. `draftAcceptance` asks Grill-me for a requirement's criteria.
