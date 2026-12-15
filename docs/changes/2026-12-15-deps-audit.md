# Dependency security update

Date: 2026-12-15

- electron bumped to 44.12.2 (was ^44.5.1). Fixes a high advisory: compromised eMudhra intermediate certificates mitigation. Same major, no code change.
- `npm audit fix` (no --force) updated cross-spawn (critical, Windows command injection, via electron-builder), tar, undici, fast-uri and the rest of the build-tool chain. Only package-lock.json changed besides the electron range.
- Before: 16 (12 moderate, 3 high, 1 critical). After: 12 (11 moderate, 1 high, 0 critical). `npm audit --omit=dev` is 0.
- What remains: glob, minimatch, rimraf, temp, tar 7.x and the electron-builder packages that depend on them (@electron/asar, @electron/universal, app-builder-lib, dmg-builder, electron-winstaller, electron-builder-squirrel-windows). All build and packaging tooling; none ship in or run inside the app.
- Why accepted: npm's only fix is `--force`, which downgrades electron-builder to 24.x. The remaining tar is pinned to ^7 by app-builder-lib and node-gyp. Revisit when electron-builder updates glob/minimatch/tar.
