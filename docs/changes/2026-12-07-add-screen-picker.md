# + Add screen is guided

Date: 2026-12-07

The Code map "+ Add screen" button used to open `designc.json` with a bare `Name` placeholder and a path glob to fill in by hand. It now asks, in plain words, and never leaves a person editing JSON.

- Click it: designc runs the same detection as Find screens and lists the detected screens that `ui.screens` does not name yet (name, folder glob, repo), as a checklist. Tick some and press Add selected.
- No unlisted screens found, or "Another screen…": a short form asks for the screen name ("what you call this screen"), the folder ("where its files live", pre-filled as `src/pages/<Name>/**` while you type the name, with the glob explained) and, when designc reads more than one repo, the repo (the one on screen is pre-selected). It refuses an empty name or folder and a name already in `ui.screens`, and says why.
- Either way the result is the Find screens proposal card: a diff of `designc.json` `ui`, and one Approve writes the file and re-extracts the code map. Nothing is written before Approve.
- Code: `findScreens(pickOne)` in `renderer/codemapview.js` is shared with Find screens; new `askScreens` and `askScreenForm` cards in `renderer/app.js`; pure `UiScreens.candidates` and `UiScreens.check` in `renderer/ui-screens.js`.

Decisions: there is no host API to pick a repo-relative folder, so Folder is a text field with a suggestion and an explanation. `AddSnippets.build('screen')` and its tests are left in place, no longer reached from a button. Tests: `test/ui-screens.test.js` (candidates, check) and two e2e journeys.
