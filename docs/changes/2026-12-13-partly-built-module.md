# Truthful code map for a partly built module (G1-G3)

Date: 2026-12-13

The next module at work is already partly built, so the code map has to say which endpoints and tables exist.

G1 Calls match on method and full route
- `extract/js-calls.js` puts `method` on http consumes where the code states it (`axios`/`ky` verbs, a literal `method` in `fetch` options, GET for a bare `fetch`, the member name of a wrapper module); an unreadable method is left off and matches on route alone.
- `extract/js.js` and `extract/csharp.js` put `method` (a verb, or `null` for any) on http provides; a provide with no `method` property (hubs, a route known only by its prefix) is still matched by whole-segment prefix. `extract/js.js` no longer collapses two verbs on one route.
- `extract/link.js`: an endpoint provide must equal the route and agree on the method. A call whose route exists with other methods only goes to Unresolved (method, route, file:line, closest endpoint); the container edge stays when the target is certain, uncounted in "Calls N endpoint(s)".
- Tests: `test/link.test.js`, `test/js-calls.test.js`, `test/js-packages.test.js`, `test/csharp.test.js`.

Limits: a call whose method cannot be read still links on the route alone; a route with no endpoint at all is the old "no provider found".

G2 get_code_map shows this codebase's endpoints and data
- `RefMap.codebaseExtras(facts, room)` (`renderer/refmap.js`) builds `endpoints` (the reference-map shape) and a compact `data` (nodes with kind, schema, name, column names, file:line; links; unresolved). `renderer/agent.js` and `headless/index.js` call it with what is left under the 24000-character cap after the existing keys; a cut says how many were left out (`leftOut`) and that `asbuilt/facts.json` has them all. Reference maps are unchanged.
- Tests: `test/code-map-own.test.js`.

G3 Say when SQL files are skipped
- `extract/data/index.js`: with `auto` and `dbt-files` chosen, one row in `data.unresolved` when `.sql` files with CREATE TABLE/VIEW/PROCEDURE sit outside every dbt project (count, first three paths, the Settings pointer). `extract/data/sql-ddl.js` exports `declaring(ctx)`, the same check `detect` makes, so roots and skipped folders agree. An explicit `dbt-files` choice adds nothing; reading both at once is out of scope.
- Tests: `test/data-skipped-sql.test.js`.

## Crash: calls made in a library

`extract()` threw `Cannot read properties of undefined (reading 'name')` (extract/dsl.js) when a library package made an HTTP call. The call was owned by the library, which is not an element, so the edge started at nothing. A library's calls (consumes, provides, outbound edges) are now owned by the apps that depend on it, and by none when no app does (`extract/js.js`).
