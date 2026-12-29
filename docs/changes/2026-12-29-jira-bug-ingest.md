# Import bugs from a Jira ticket (J1, J2, J3)

## What changed
- `renderer/bug-ingest.js` (new, pure, dual-loaded): `BugIngest.parse(markdown, {key, summary})` turns a ticket description into the fields of one bug line (summary, key, steps, expected, actual, given) by its headings. It accepts `#`..`###`, Jira `h1.`..`h3.`, bold-only lines (`*Steps*`, `**Steps:**`) and a trailing colon, case-insensitively, with the synonyms in the plan. Text under a heading it does not know, and text before the first heading, is returned in `unmapped`; nothing is dropped silently. A heading inside a code fence is text. Values are cleaned and capped like CSV import.
- Import from Jira (`renderer/bugingestview.js`, button beside Import bugs, on the Work header and on each bug item): paste the ticket text, or fetch by key. Each ticket gets a preview form with every field editable and each unmapped section assignable to a field (or left out); confirming all tickets opens one diff card that writes through `Work.addLines` (or a new bug item). No agent call.
- Fetch by key: main.js `bugs:jira` runs `scripts/fetch-jira.py` (GET only) into a temp folder with `--no-images`, reads `<KEY>.md`, removes the folder and returns the text. The token is the one already in `JIRA_TOKEN` (and `JIRA_USER`) in designc's environment, passed only as environment to the script. No credential is stored. Only the Jira site address is saved, in designc.json `bugImport.jiraBase`, on the same card. The report shown is the script's counts and reasons; ticket text is never logged. `scripts/fetch-jira.py` is now in the packaged app (`files`, `asarUnpack`).
- `given` on a bug line: `Work.BUG_KEYS`, `bugLines` and `lineEntry` carry it. (Same edits as the repro prefill in PR #199, so they merge as one.)
- J3: a line with no `given` of its own is marked "(starting state guessed)" on the Work card (`Work.givenGuessed`); in the preview the field is labelled "(guessed)" while the ticket has no preconditions heading. Writing a given removes the mark.

## Decisions where the brief was silent
- There is no token or site-address screen in designc today; the token comes from the environment as the fetch scripts already do. When it is not set, Fetch says so and nothing runs.
- Re-importing a key that is already a line is refused with a message; updating an existing line is not built (edit it by hand).
- Max 20 keys per fetch.

## Limits
- Needs `python3` (`python` on Windows) on PATH for Fetch; paste needs nothing.
- The repro card's "(guessed)" mark and the guessed text itself arrive with #199 (`Work.startOf`); until it merges, a line without a given still gets the TODO stub, and only the line and the preview are marked.
- JQL bulk import, writing back to Jira and Azure DevOps are out of scope.
