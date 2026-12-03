# read-only references

Date: 2026-10-18

read-only references: `designc.json` `references` (`{key: {kind: "legacy", path}}`) read by `Dispatch.references`/`legacy` in `renderer/dispatch.js`; `Core.handoverPlan` takes `references`, lists `{key, kind}` (no path) in `handover.yaml` inside the id hash, and `buildBrief` adds a never-write rule; `{legacy}` fills dispatch and resume commands (`terminalview.js`); freeze confirmation names them unchecked; Set up has a Read-only references section. `fixtures/migration/` is a WPF-to-JS trial fixture (not app code).
Earlier the same day: exploration finished. canvas, agent panel, ACP hub, MCP server,
extract entry point and telemetry read and added. Verified by reading the code: `main.js`,
`preload.js`, `ledger-store.js`, `renderer/ledger.js`, `renderer/core.js`, `acp.js`,
`designc-mcp.js`, `extract/index.js`, the canvas `vocabulary`, `agentic-rules`, `dsl-edit`
and `layout`, and the registry, decision, handover, grill-me, policy, tool and write paths
of `renderer/app.js` and `renderer/agent.js`. Outlined only (function list, not bodies):
the views, Monaco setup, C4 drawing and dashboards in `app.js`, the AG-UI loop in
`agent.js`, `canvas.js`, `review.js`, `templates.js`, the scanners and linker under
`extract/`, and `telemetry.js`; for those `AGENTS.md` is the reference.
