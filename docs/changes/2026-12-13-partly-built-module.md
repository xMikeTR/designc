# Truthful code map for a partly built module (G1-G3)

Date: 2026-12-13

The next module at work is already partly built, so the code map has to say which endpoints and tables exist.

G1 Calls match on method and full route
- `extract/js-calls.js` puts `method` on http consumes where the code states it (`axios`/`ky` verbs, a literal `method` in `fetch` options, GET for a bare `fetch`, the member name of a wrapper module); an unreadable method is left off and matches on route alone.
- `extract/js.js` and `extract/csharp.js` put `method` (a verb, or `null` for any) on http provides; a provide with no `method` property (hubs, a route known only by its prefix) is still matched by whole-segment prefix. `extract/js.js` no longer collapses two verbs on one route.
- `extract/link.js`: an endpoint provide must equal the route and agree on the method. A call whose route exists with other methods only goes to Unresolved (method, route, file:line, closest endpoint); the container edge stays when the target is certain, uncounted in "Calls N endpoint(s)".
- Tests: `test/link.test.js`, `test/js-calls.test.js`, `test/js-packages.test.js`, `test/csharp.test.js`.

Limits: a call whose method cannot be read still links on the route alone; a route with no endpoint at all is the old "no provider found" unless endpoints that share more than a generic first segment point to one deployable (see the follow-up below).

G2 get_code_map shows this codebase's endpoints and data
- `RefMap.codebaseAnswer(base, facts, args)` (`renderer/refmap.js`) builds `endpoints` (the reference-map shape) and a compact `data` (nodes with kind, schema, name, column names, file:line; links; unresolved). `renderer/agent.js` and `headless/index.js` call it with what is left under the 24000-character cap after the existing keys; a cut says how many were left out (`leftOut`) and that `asbuilt/facts.json` has them all. Reference maps are unchanged.
- Tests: `test/code-map-own.test.js`.

G3 Say when SQL files are skipped
- `extract/data/index.js`: with `auto` and `dbt-files` chosen, one row in `data.unresolved` when `.sql` files with CREATE TABLE/VIEW/PROCEDURE sit outside every dbt project (count, first three paths, the Settings pointer). `extract/data/sql-ddl.js` exports `declaring(ctx)`, the same check `detect` makes, so roots and skipped folders agree. An explicit `dbt-files` choice adds nothing; reading both at once is out of scope.
- Tests: `test/data-skipped-sql.test.js`.

## Crash: calls made in a library

`extract()` threw `Cannot read properties of undefined (reading 'name')` (extract/dsl.js) when a library package made an HTTP call. The call was owned by the library, which is not an element, so the edge started at nothing. A library's calls (consumes, provides, outbound edges) are now owned by the apps that depend on it, and by none when no app does (`extract/js.js`).

## Follow-up after review

- G1 `extract/link.js`: an endpoint parameter matches any one segment of a call (`/api/widgets/1` reaches `/api/widgets/{}`); `*` (a C# `{*rest}`, kept as `*` in `extract/csharp.js`) takes the rest; the endpoint with more literal segments wins; a `{}` in the call never matches a literal endpoint segment. A call to an endpoint that does not exist yet keeps the uncounted container edge when exactly one deployable owns the endpoints sharing the longest prefix beyond a generic first segment (`api`, `v1`, `rest`, ...), or a dev proxy port decides; otherwise a row only. Rows show method and route.
- G2 `RefMap.codebaseAnswer`: sections share the room by need (smallest first), `leftOut` is the first key so the cap cannot cut it, and `get_code_map` takes `section` (`endpoints` or `data`) and `match` to read one section, filtered, under the cap (app and headless).

## A React app must not vanish silently

- `extract/js.js`: a package is a SPA also when `react-dom` is in its `dependencies` and there is app evidence: an `index.html` in the package, its `public/` or `src/`, or webpack, parcel, `@rspack/core` or `@rsbuild/core` in its dependencies (label "React SPA", with the bundler when its own dependencies name it). Node triggers still win; a component library with `react-dom` only as a peer or dev dependency stays a library.
- A library that makes calls while no app depends on it gets one Unresolved row per package (name, number of calls, that it is not recognised as an app and no app depends on it, so the calls are not on the map, file:line of the first call), instead of dropping them silently.
- Tests: `test/js-packages.test.js`.
