# Sentence coverage: what each sentence of a requirement became

Date: 2026-12-25

## What changed

- New card, opened from the coverage line on a requirement (now "Sentence coverage: 6 of 8 sentences covered") and from a row in Send off: one row per sentence of the requirement page, with what quotes it (Criterion, P test, Scenario, Quality scenario), each id opening that item, and each sentence jumping to its place in the requirement text on the card. Footer: "! 1 sentence went nowhere, 1 has no check (warning only)".
- A sentence is covered only when an item quotes it. Rule (`SentenceCoverage.covers`): whitespace squashed, closing `. ! ?` ignored, case kept. A quote covers a sentence when it holds the whole sentence (one quote may span several sentences; "The total" inside "The total never goes below zero" does not count), or is a fragment of at least 3 words and half of the sentence's characters, at word edges. Nothing is guessed from similar wording.
- A sentence with only a criterion shows "! no scenario or P test". A minted (unbound) scenario shows "not bound yet" and does not clear it.
- **Add criterion** opens the existing add form with `source` filled; no agent starts. **Not needed...** asks for a reason and appends a `sentence_not_needed` ledger event (requirement, exact sentence, reason, who), matched on the squashed sentence, with Undo. A changed sentence is a different sentence, so the warning returns.
- Criteria take an optional `source` (a verbatim sentence or a list). `mint_acceptance` (and so the requirement draft) fills it and refuses a quote that is not on the page; a missing quote is accepted. The add snippet fills it when given a quote.
- Old criteria without `source` are listed under "Not linked to a sentence" with **Link to a sentence**, which writes `source` through the normal file write (comments and other keys kept). They cover nothing until linked.
- When the page cannot be read (no import folder, no matching page) the card says so and offers Choose the import folder. It never shows 0 of N. Requirements with no scenarios now show coverage too, and the import folder is read once per refresh.
- Send off shows a "Sentences with no check" advice row with a button per requirement. It is never a blocker or a gate clause.

## Review round: realistic page markup

One normal form, `SentenceCoverage.normalize`, is used for the page and for every quote, in `sentences`, `covers`, `verifySource` and `build`:

- Inline tags (b, strong, em, i, u, span, a, code, sub, sup, font, small, mark and the ac:/ri: inline ones) vanish with no space ("The <b>total</b>, once" is "The total, once"; "<strong>T</strong>ag" is "Tag"). Block tags, table cells and br still separate. A "<" that is not a tag ("a < b") is text.
- The common named entities are decoded (rsquo, lsquo, rdquo, ldquo, ndash, mdash, hellip, laquo, raquo, copy, reg, trade, bull, middot, times, euro, pound, arrows and more). An unknown one stays as written.
- A quote saved in raw form ("Fields &amp; labels", "The <b>total</b> never drops.") is normalised before it is compared, so it covers. `verifySource` returns and writes the normal form.
- A quote taken from the first version's text (tags turned into spaces, "The total , once set") still covers: it matches a sentence when equal to it with spaces ignored, so it does not turn into a false NOTHING.
- A soft line wrap is not a sentence end. HTML newlines are whitespace. In markdown, plain lines run together until a blank line, heading, rule, list item or table row; an indented line continues the list item above it. A plain unindented line after a list item starts a new paragraph.
- A page with no sentences (empty, or only headings) says "No sentences found in the requirement text" on the line and on the card, not "0 of 0" and not "Every sentence is covered".
- A quote that is on the page but too short to cover has its own reason in "Not linked to a sentence": "its quote is too short to cover a sentence".
- The old `TestScenarios` functions and their own source check are unchanged, so a raw-form quote can still pass that check; it now covers anyway.
- Tests: unit tests for each of these, the real `mint_acceptance` run with a readable page (good quote written, wrong quote refused, no model), and an e2e for Add criterion (a sentence with `$` and quote marks reaches the source line, saves, and the row shows the criterion).

## Files

New: `renderer/sentence-coverage.js` (pure), `renderer/sentence-coverage-view.js`, `test/sentence-coverage.test.js`, `e2e/sentence-coverage.spec.js`. Changed: `renderer/parityview.js` (the old line moved out), `renderer/changeview.js`, `renderer/add-snippets.js`, `renderer/agent.js` (`importPage` takes a folder already read; `mint_acceptance` takes `source`), `renderer/ledger.js`, `renderer/index.html`, `renderer/styles.css`, `python/designc/ledger_schema.json`, `e2e/study-scenarios.spec.js` (the line's new wording), `AGENTS.md`, `docs/pipeline-contract.md`, `README.md`, `UBIQUITOUS_LANGUAGE.md`. No file over 1000 lines grew (`ledger.js` 1727, `agent.js` 2079, `app.js` 3954 unchanged).

## Contract and trust

- New ledger kind `sentence_not_needed` (stream `designc.jsonl`, human only: no agent tool writes it). It changes the generated `python/designc/ledger_schema.json`, which the Factory pins, so its fixture and `contracts.lock.json` need a resync.
- Acceptance files: the extra `source` key changes nothing by itself. The Factory's handover reader reads only `element` and keeps the raw text; the acceptance hashes cover generated specs, whose header hashes the file only when that file is edited (linking a quote is such an edit, like any criterion edit). The gate reads known fields only, so `source` adds no finding. Existing handovers and approvals do not go stale from upgrading.

## Decisions

- The old `TestScenarios.sentences/covers/coverage` stay as they are (still used by the variance diff). Known mis-splits there, not fixed because other users depend on them: headings and bullets merge into the next sentence, "1.5" and "e.g." split, and tags become spaces. The new `sentences` handles all of these.
- A quote given to `mint_acceptance` with no readable page is refused with a message that says to choose the import folder or leave `source` out.
- Headings are not sentences; a table row is one unit.
