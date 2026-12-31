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
- claude-code provider: the sign-in cannot be checked, so the row is `unknown` with a Sign in button (`claude login` in the Terminal).

## Still needs a terminal (honest gaps)
- Setting an environment variable (model key, Langfuse keys).
- Installing Playwright itself for Parity (the browser download is a button), and installing the Factory program (the button only points designc at it).
- Installing a scanner when no package manager is on PATH.

## Fixes without a terminal

- Screens row: "Every screen the design names has a spec", from the gate's DC015 clauses and the feature reader's problems (no second resolver). Fix: Mockups New screen with that name, else open the file that names it.
- Install the browser (Parity), Install a scanner, Sign in to Claude, Choose the program: each runs from a click; the first two ask first with the exact command. Secret keys are unchanged: the row names the variables to set.
