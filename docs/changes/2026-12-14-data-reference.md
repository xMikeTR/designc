# Data source references and the Compose pack notice

Date: 2026-12-14

D1 Data source reference (kind `data`)
- `renderer/dispatch.js`: `references` accepts `legacy` and `data`; a data reference may carry `data: {adapter, roots}`; `legacy()` counts only legacy.
- `extract/index.js` `extractData`: only the data scanner (no .NET/JS scanners), a clear error when no data model is found, and a hint when a dbt `models` folder was chosen by mistake.
- `renderer/refmap.js`: data summary and answer (`match`, `section`, `leftOut`), `dataSources`; the legacy summary is unchanged byte for byte.
- `renderer/datalevel.js` `withReferences` and `renderer/codemapview.js`: the Data tab shows source tables read-only, ids namespaced `ref:<key>:<id>`, no Touches; `A.facts` and `asbuilt/facts.json` never hold them.
- `renderer/setup.js`, `renderer/setupview.js`: a type choice per row, a reader and folders for a data source, Add a legacy reference / Add a data source.
- `renderer/agent.js`, `headless/index.js`: same `get_code_map` answer; without a reference it names the data sources.
- Handover: the reference entry is `{key, kind: data, map}`; `BUILD.md` says the tables are read-only.
- Not done: linking code in this repo to a table of the source.
- Tests: `test/data-reference.test.js`, journeys in `e2e/journeys.spec.js`.

D2 Compose pack notice
- With no pinned UI pack, a notice above the chat shows while composing a screen (the compose-screen skill in use, or its request in the box), with `Flow.packStep` (Set up a UI pack, or Pin the UI pack).
