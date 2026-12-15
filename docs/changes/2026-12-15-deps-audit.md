# Dependency security update

Date: 2026-12-15

- electron bumped to 44.12.2 (was ^44.5.1). Fixes a high advisory: compromised eMudhra intermediate certificates mitigation. Same major, no code change.
- `npm audit fix` (no --force) updated cross-spawn (critical, Windows command injection, via electron-builder), tar, undici, fast-uri and the rest of the build-tool chain. Only package-lock.json changed besides the electron range.
- Before: 16 (12 moderate, 3 high, 1 critical). After: 12 (11 moderate, 1 high, 0 critical). `npm audit --omit=dev` is 0.
- What remains: glob, minimatch, rimraf, temp, tar 7.x and the electron-builder packages that depend on them (@electron/asar, @electron/universal, app-builder-lib, dmg-builder, electron-winstaller, electron-builder-squirrel-windows). All build and packaging tooling; none ship in or run inside the app.
- Why accepted: npm's only fix is `--force`, which downgrades electron-builder to 24.x. The remaining tar is pinned to ^7 by app-builder-lib and node-gyp. Revisit when electron-builder updates glob/minimatch/tar.

## Follow-up: node-gyp 13 and tar 8 overrides

- package.json `overrides`: `node-gyp ^13.2.0`, `tar ^8.1.8`. electron-builder 26.x (app-builder-lib 26.18.x) still depends on `tar ^7.5.7` and @electron/rebuild on node-gyp 12. tar 7.5.24 carries the last high advisory (<=8.0.1). A tar-only override breaks postinstall, because node-gyp 12 calls `tar.extract()` without `file` and pipes a stream into it, which tar 8 forbids. node-gyp 13 depends on tar ^8.0.2, so the pair is consistent.
- Checked: `npm install` runs postinstall (`electron-builder install-app-deps`, node-pty) cleanly; `npm ls tar node-gyp` shows only tar 8.1.8 and node-gyp 13.2.0. app-builder-lib calls tar in two places, both with `file`: `create({file, portable, cwd, prefix})` in targets/archive.js and `extract({file, cwd, strip})` in util/electronGet.js. Both options sets are valid in tar 8. No other `require("tar")` in app-builder-lib, @electron/*, electron-builder or builder-util. `electron-builder --linux dir` completes (it extracts the electron .zip, so the tar extract path is not exercised by it). npm test: 3130 pass, 0 fail, 1 skipped.
- Caveat: node-gyp 13 requires Node ^22.22.2 || ^24.15.0 || >=26. Older Node only gets EBADENGINE warnings (installs here on 22.17.0 still worked), but use a current Node for installs.
- Remove the overrides once app-builder-lib depends on tar 8 and @electron/rebuild on node-gyp 13.
- After: 11 moderate, 0 high, 0 critical. Remaining moderates (glob, minimatch, rimraf, temp and the electron-builder packages above them) are accepted: build tooling only, and the only npm fix is `--force`, which downgrades electron-builder to 24.x.
