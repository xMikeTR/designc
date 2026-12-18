# Live demo: requirement to preview screen (mockups)

About 10 minutes. No model, key, dev server or npm: the page is drawn by designc itself (plain `mockup://` mode).
The point to land: **intent becomes a model element, a live preview a person agrees, and a spec the build can start from. Models propose; people decide.**

## Before you start
- Pull, `npm start`, then **File > Open Mockups Sample**. It copies `sample-mockups/` to `Documents/designc-mockups-sample` once and makes it a git repo with one commit (Start change is a git branch). Trust the folder when asked.
- To run it again from the top, close designc and delete that Documents folder.
- Without git installed the folder still opens; Start change then says why.
- The folder's own `README.md` has the same five steps as a table of files.

## Run of show

| Min | Where | Do | Say |
| --- | --- | --- | --- |
| 0 | designc | File > Open Mockups Sample. Point at the status bar gate: not ready, no errors. | One screen, already taken from requirement to spec. Everything you will see is a plain file in git. |
| 1 | Design | Open `requirements/RE-2001.yaml`: the intent and `elements: [BordereauxPortal]`. | Step 1, intent. The requirement says which part of the model it changes. |
| 2 | Design | Open `model/workspace.dsl` (or the C4 sheet): Underwriter, Bordereaux app, Portal (React), API. | Step 2, model. The element the requirement maps to is a real container. |
| 3 | Mockups | Open Mockups, pick `bordereaux`. Switch State: loading, ready, empty, error, forbidden. | Step 3, the preview. Same spec the build will use, drawn live, every state, with sample data. |
| 4 | Mockups | Point at the tag "in change: bordereaux", the disabled Undo and Redo, and the tag "no new components". | A person agreed it, so it is read-only, and the tag names the change it started. The one component the pack lacked, ExportMenu, is in the pack now as a planned entry. |
| 5 | Mockups | In the side panel open the acceptance and scenario drafts. | Acceptance and test scenarios were drafted next to the screen, not in the registry yet. |
| 6 | Explorer | Open `ui/specs/bordereaux.json`, `ui/pack/components/ExportMenu.json`, `acceptance/AC-RE2001-1.yaml`. | Step 4, spec. Start change wrote these from the mockup: the minted spec naming RE-2001, the missing component as a planned pack entry, the acceptance moved to its real place. |
| 7 | Mockups | Pick `bordereaux-v2`. Point at the tag "1 new component" (SavedViewsMenu). Press **Select**, click a control, then **Clear**. | Step 5, live. A draft is open for change: switch states, click to select, undo, redo. |
| 8 | Mockups | Press **Agreed**. Read the card (it names the new components). Agree. Then **Start change**, pick RE-2001, Review. Stop at the review card or finish it. | Agreement is a person's mark. Start change shows the diff and the planned component before it writes anything. |
| 9 | Mockups | Optional, needs a configured model: with a control selected press **Ask the agent** and send the line. | The agent can rearrange the draft, but it cannot agree it or start a change. Skip this without a model. |
| 10 | any | Questions. | |

## If something goes wrong
- Start change says to commit first: Source control, commit the files it lists (the ledger alone never blocks it).
- Reset: delete `Documents/designc-mockups-sample` and open the sample again.
