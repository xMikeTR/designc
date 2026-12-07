# Go-to-view no longer closes the sidebar

Date: 2026-12-07

`setActivity` toggles like the VS Code activity bar: a second call for the open view closes the sidebar. That is right for a click on an activity icon, but about 15 callers used it to mean "go to this view". Clicking "Start grill-me" while on Design closed the sidebar, and the questions rendered into the hidden panel.

- New `showActivity(a)` always opens the view and its sidebar. `setActivity(a)` (toggle) closes when the view is already open and otherwise calls `showActivity`; both share `applyActivity`.
- Only the activity-bar icon click (`data-act`) keeps `setActivity`. Every programmatic caller in `app.js`, `gitview.js`, `workview.js`, `wizardview.js`, `setupview.js`, `designreviewview.js` and `parityview.js` uses `showActivity`; the `view:` command and the parity guard lose their manual checks.
- Journey: `user keeps the sidebar open when starting grill-me from Design`.
