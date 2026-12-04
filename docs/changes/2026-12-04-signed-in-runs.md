# Signed-in feature runs (Entra ID + MSAL)

Date: 2026-12-04

The web adapter can reuse a sign-in a person saved once, so feature and parity runs reach the app behind Entra ID instead of ending `could_not_run` at the login wall.

Touched:
- `recorder/auth.js` (new, pure): auth file `designc.auth/1` (`origin`, `storageState`, `sessionStorage`); `parse`/`load` (named error on a wrong origin, port included), `restoreScript` (sets a key only if null), `msalAccessToken` (whole-word scope, margin, latest expiry, PoP type excluded; reasons never hold a token).
- `recorder/adapters/web.js`: params `auth` and `apiScope`. `open()` loads the file before launching the browser; the context gets the `storageState` and an init script restoring sessionStorage (MSAL's store, which storageState cannot carry). `request()` reads the page's live storage and sends `Authorization: Bearer` to the auth origin only; a missing or expired token throws its reason (the ready probe turns that into `could_not_run`). `loginWall()` is unchanged.
- `apiBaseUrl` param (web adapter) for an API on another origin than the UI: `request()` resolves its path against it, and the bearer may go to `auth.origin` or the apiBaseUrl origin only (`Auth.bearerAllowed`, pure). `Auth.apiOrigin` validates it in `open()` before the browser starts; a non-URL is a named error.
- `scripts/auth-save.js` (new, a person runs it): `save` (headed, refuses off-origin or a remaining login wall), `check`, `token` (prints only the bearer). File mode 0600; a path inside a git work tree is refused unless `git check-ignore` passes. `.auth/` added to `.gitignore`.
- Tests: `test/auth.test.js`, and two real-Chromium tests in `test/parity-web-adapter.test.js`.
- Docs: README Login, `docs/feature-map-contract.md`, `docs/parity-contract.md`, `docs/test-drive.md`, AGENTS.md file map, ARCHITECTURE.md module row.

Decisions:
- `--param` needed no plumbing: it already reaches the adapter's `params`.
- `request()` merges sessionStorage and localStorage when looking for the token (MSAL's cache location is configurable).
- `check` without `--api-scope` only validates the file; with it, exits 1 when no usable token.
