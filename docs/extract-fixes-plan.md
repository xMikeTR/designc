# Plan: extraction fixes from the Workbench-MaPS run (2 Dec 2026)

Source: a colleague's report from running designc on Workbench-MaPS (Api + Ui repos, APIM in between).
Each slice fits one Sonnet session. Slices E1 to E6 are independent, and E1 comes first.

## What the code says (verified)

| Report item | Verdict | Where |
|---|---|---|
| `apiClient.get<T>(...)` calls give no edge and no Unresolved line | **Bug.** `MEMBER_CALL_RE` needs `(` right after the method name, so a generic type argument hides the call. The wrapper's own `fetch` is skipped as plumbing, so nothing is reported. Reproduced. | `extract/js-calls.js:178`, `:313` |
| Calls with a query string never match an API route | **Bug.** `normaliseRoute` keeps `?…`, so the key is `/api/v1/programmes/search?{}` and the last segment never equals `search`. Reproduced. | `extract/js-calls.js:14` |
| The binding to API Management does nothing | **Gap.** Bindings are only used for consumes with no key (env only). A wrapper call has a key (the fallback `'/api'` plus the path), so the binding is never read and APIM is never created. | `extract/link.js:89`, `:104` |
| `d.code` `Ui/src/**` matches 0 files | **User error that the tool should catch.** Patterns are relative to the `d.repo` repo (README, Code areas), so `Ui/src/**` becomes `Ui/Ui/src/**`. | README "Code areas" |
| `.claude/worktrees` are scanned and cause duplicate type names | **Refuted.** The walk skips every dot folder. `layerTree` declared twice has another cause. | `extract/index.js:33` |
| Vendored `public/tinymce` gets scanned | **True.** There is no exclude setting, only a fixed skip list. | `extract/index.js:19` |
| `codebase` next to `repos` | Harmless: `repos` wins and `codebase` is ignored (README `repos`). Remove it from `designc.json` to avoid confusion. | |
| Handlers in UnderwritingEndpoints.cs | **Gap.** All 8 are `MapPost(route, NotImplemented())`, a call to a `Func<Delegate>` field that returns a 501 lambda. The handler is a call, neither a lambda nor a name, so no node is made. These are deliberate stubs. | `extract/endpoints.js:220` |
| `layerTree` declared twice | **Bug.** An import is resolved by the module file name, not the path, so `utils/layerTree.ts` and `layerSets/layerTree.ts` collide. | `extract/code-js.js:176`, `extract/code.js:42` |
| The duplicate warning points at the wrong line (94, not 89) | **Not reproduced from the code.** `blank()` keeps offsets, and the import line is taken from the match start. Need lines 85 to 95 of LayerSetsTab.tsx to reproduce. | `extract/code-js.js:178` |
| DI stub-or-Snowflake registrations | Working as designed (never guess). Picking by configuration is parked. | |

## E1: wrapper calls with generic type arguments, and query strings (bugs)

1. `MEMBER_CALL_RE`: allow an optional type argument list between the method name and `(`, as `callSites` already does: `\s*(?:<[^()]*?>)?\s*\(`.
2. `normaliseRoute`: drop everything from the first `?` or `#`, before the other rules. It applies to consumes and provides alike.
3. Wrapper detection takes the first `export const X = {` in the file. Accept any exported object literal in that file, so a call on `apiClient` is found even when another exported object comes first.
4. Test (`test/js-calls*.test.js`): the fixture in this plan's notes below.
   - `apiClient.get<T[]>(\`/v1/x/search?${q}\`, s)` gives a consume with key `/api/v1/x/search` and env `VITE_API_BASE_URL`.
   - With a provide of `/api/v1/x/search`, `link` gives a UI → API edge.

## E2: a binding on a call with a path is a gateway (APIM)

When `extract.bindings[ENV]` names an element and the consume carries both `env` and a key:
- edge UI → gateway (`Calls`, HTTPS), with the call site as evidence;
- the key is still matched to a provide as today, and the match becomes gateway → API (`Routes to`) instead of UI → API;
- no match gives one Unresolved line naming the gateway and the key.

The gateway element is created as the binding's name (as today for env-only consumes), so drift finds "API Management" when the design names it the same.

**Decision for Mike before E2:** reuse `extract.bindings`, or add `extract.gateways: { "API Management": { env: "VITE_API_BASE_URL" } }`.
- *Reuse* means no new setting, and it is what the colleague already wrote. It changes what an existing binding does for calls with a path, but no existing registry relies on that path today, because it was ignored.
- *A new key* is explicit, but it is one more setting to learn.

Recommendation: **reuse bindings**, and document it in README "Code map".

Test: the E1 fixture plus a binding gives UI → API Management → API, and no direct UI → API edge.

## E3: catch a `d.code` that repeats its repo

New finding on the existing DC000 path (error, with a hint): with `repos` declared, a `d.code` pattern whose first segment equals the effective `d.repo` key says
`"Ui/src/**" starts with its repo Ui; patterns are relative to the repo: write "src/**"`.
Mirror it in the Python package if DC000 is mirrored there (check `python/designc`). Add the case to `docs/path-patterns.json` only if it is a pattern-contract case. It is not, so it is a lint rule and its test goes next to DC010.

## E4: `extract.exclude`

`designc.json` gets `"extract": { "exclude": ["Ui/public/tinymce/**"] }`, in the path-pattern contract, matched against the prefixed paths the code map lists. Excluded files are neither scanned nor counted for code areas (an agent never writes vendored files). Document it in README "Code map". Test: an excluded `fetch` is not in Unresolved.

## E5: identify a module by its path, not its file name

`importsOf` keeps the relative specifier, not only the base name. `code.js` resolves it against the importing file's folder (the same extension and `index` rules as `resolveRelative` in `js-calls.js`) and links to the module type of that file. If it cannot be resolved, it falls back to today's name match. A module type's display name stays the file name; its key becomes the path.
- Test: two `layerTree.ts` files in different folders, each imported once, give two edges and no "declared 2 times" line.
- Then re-run the report: `Result` (C#, two real types) stays as it is. `StructuredDocumentNode`, `Entry` and `Options` either go away (if they are modules) or stay (if they are real duplicate types).
- The line anchor: reproduce it with the real import block first, and fix only if it is a real bug.

## E6: handlers that come from a factory call, and 501 stubs

A handler argument that is a call with no arguments, `Name()`, where `Name` is a field or method of the enclosing type, resolves to that member: the handler node points at its declaration. When that member's body returns `Results.StatusCode(StatusCodes.Status501NotImplemented)` (or `501`, or `Results.Problem(statusCode: 501…)`), the endpoint node is marked `not_implemented: true`, and the code map shows it as a stub instead of an Unresolved line.
- Test: the UnderwritingEndpoints shape (a `Func<Delegate>` field, `MapPost("/{id}/lock", NotImplemented())`) gives an endpoint with `not_implemented` and no Unresolved line.

## Parked (needs input)

- The `layerTree` line anchor: lines 85 to 95 of `Ui/src/pages/Workspace/tabs/LayerSetsTab.tsx`.
- DI registration chosen by configuration: a later design question (a `d.*` property or a binding naming the active implementation).

## Notes: E1 fixture

```ts
// src/services/apiClient.ts
let _apiBase = import.meta.env.VITE_API_BASE_URL || '/api';
export const setApiBase = (base: string): void => { _apiBase = base; };
async function get<T>(endpoint: string, signal?: AbortSignal): Promise<T> {
  const url = `${_apiBase}${endpoint}`;
  const response = await fetch(url, { signal });
  return response.json();
}
export const apiClient = { get };
// src/services/pricingApiService.ts
import { apiClient } from './apiClient';
export const a = (qs, signal) => apiClient.get<ProgrammeResponse[]>(`/v1/programmes/search?${qs.toString()}`, signal);
```

Today the scanner gives no consume for `a`. Without the generic it gives `/api/v1/programmes/search?{}`.
