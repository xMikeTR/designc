# One flow from the project (UI pack)

Date: 2026-12-14

A missing pack component used to mean leaving the project: open the pack registry, run Catalogue, Bind, then Re-pin here. It is now one flow in the project.

- Tools: `add_pack_component`, `add_pack_template` (Compose only, `WRITE_TOOLS`, always ask). Pure plan in `Ui.planPackEdit` (`renderer/ui.js`): schema, token groups against the pack registry's tokens and the project's, status `minted`/`none` only (an agent passing `bound` is refused), diff against the registry's current file, replaced minted file, other differences the re-pin brings.
- Card: "Add X to the pack acme-ui" / "Change X in the pack acme-ui". Approve writes the pack file as bound, re-pins and refreshes.
- Approve (`writeSourceAndRepin`, `renderer/app.js`): refuses if the source changed since the card or ui/pack has unsaved edits; dry-runs the pin; writes the source file; re-plans from disk; writes ui/pack; records `ui_pinned` last. Pin shares `uiPinPlan`/`uiPinApply` with it (no duplicate).
- Registry write: ONE narrow handler `registry:writeCatalogue` (main.js, `registryCatalogueFile` in paths.js): only `ui/components/<Name>.json` and `ui/templates/<name>.json`, only a registry whose designc.json is `kind: ui`, confined with symlinks resolved, content must be a JSON object named like the file. No agent path calls it (test greps agent.js, designc-mcp.js, acp.js, policy.js).
- Project UI list: minted files of the pinned pack's source with Bind, Bind all minted (n) and a Re-pin hint when source and ui/pack differ. Same `planBind`, one confirm.
- Words: when the pack registry is reachable, `checkSpec` and the gate point to Bind in the UI list here or to `add_pack_component`; otherwise the old pack registry wording stays. Compose instructions say never to send the person to another folder and never to invent a component.
- ACP agents: designc-mcp.js forwards generically from `toolSpecs(role)`, so they get the tools the way they get `mint_ui_spec`; no change there.
- Docs: README.md; docs/ui-contract.md changed the read-only rule (one exception, a person's Approve or Bind) and the agents table.
- Tests: `test/ui-one-flow.test.js`; e2e in e2e/journeys.spec.js (`MOCK_SCRIPT=addpack`): Approve, Decline, bound refused, Bind all from the project.
- Not done: the pack registry's own git commit (a person's), a catalogue_gap proposal tool for the unreachable case beyond the existing proposal.

Also fixed: opening a folder could start before all of the app's scripts had loaded (seen on a window reload), which stopped halfway with no ledger and no pinned pack. The app now waits for them.
