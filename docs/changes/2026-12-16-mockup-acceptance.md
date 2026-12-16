# Mockup acceptance and scenarios (M4)

Date: 2026-12-16

- Mockups view: side panel "Acceptance and scenarios" with Write acceptance, Write scenario and Copy for Jira.
- Write acceptance reuses the by-hand acceptance form, prefilled from the mockup (element, states, selected locators); drafts are saved in `mockups/<name>/acceptance/` and `scenarios/`, never in the registry, so they never reach the gate.
- `mockupDrafts(name)` lists the drafts with their target paths for Start change.
- Limits: "Draft with the agent" only puts a request in the chat box; a requirement must exist to pick one.
