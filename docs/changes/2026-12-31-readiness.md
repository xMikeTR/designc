# Readiness v0: what this folder still needs, checked in the background

Date: 2026-12-31

## What changed
- New Readiness tab (`special:readiness`) and a status bar item: `Ready`, or `Setup: N missing` (opens the tab).
- `renderer/readiness.js` (pure, dual-loaded): `NEEDS` and `evaluate(facts)`. Each need has a feature group, a plain `why`, and a fix action id.
  Needs: designc.json, model file, folder settings approved, an agent, Langfuse keys (only if `langfuse` is set), screen specs read cleanly,
  Dispatch configured, the Factory program on PATH, the build repo, test dependencies, Playwright and Chromium, code scanners (only if `audit` is set).
- `renderer/readinessview.js`: `gatherReadiness()` runs the existing host probes in parallel (10 s each; a failed probe leaves its fact out), stores `A.ready`, and renders the tab.
  It runs after a folder opens, after designc.json changes, on window focus (at most once a minute) and on Check again. It never toasts.
- Set up shows "Still missing for full use: N" with a link to Readiness. `openSetupAt(section)` replaces three copies of open-and-scroll.

## Decisions
- A fact that is absent is `unknown`, never `missing`: the page does not claim a fault it could not look at.
- Kinds with no model (study, domain, ui packs) skip the model and Factory needs.
- claude-code provider: the sign-in cannot be checked, so the row is `unknown` with a terminal fix (`claude login`).

## Still needs a terminal (honest gaps)
- Setting an environment variable (model key, Langfuse keys).
- `claude login`.
- Downloading Chromium or installing Playwright for Parity.
- Installing the Factory program itself.
