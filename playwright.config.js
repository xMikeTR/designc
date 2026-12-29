// End-to-end tests for the designc app itself (Electron through Playwright's _electron).
// Run with `npm run e2e`. The app runs hidden on every OS (DESIGNC_E2E=1), so no window appears;
// xvfb-run -a is optional on Linux.
// Workers: `--workers N` or DESIGNC_E2E_WORKERS=N overrides the default, which is one worker per 4 cores (1 to 4).
const os = require('os');
const { defineConfig } = require('@playwright/test');

const cores = typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length;
const workers = Number(process.env.DESIGNC_E2E_WORKERS) || Math.max(1, Math.min(4, Math.floor(cores / 4)));

module.exports = defineConfig({
  testDir: 'e2e',
  testMatch: '*.spec.js',
  globalSetup: require.resolve('./e2e/global-setup.js'),
  timeout: 60000,
  expect: { timeout: 15000 },
  fullyParallel: true,
  workers,
  retries: 0,
  updateSnapshots: 'none', // a missing baseline fails and writes nothing; only `--update-snapshots` writes one
  reporter: [['list']],
});
