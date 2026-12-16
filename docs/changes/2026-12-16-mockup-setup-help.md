# Set up real components (M2)

Date: 2026-12-16

- Mockups view: a setup checklist when there are no mockups (UI pack, code map, real components, start), each undone step with the one existing button; a "Setup checklist" link stays in the sidebar.
- "Set up real components" wizard: detects the app in the codebase, adds the kit's preview page (card), saves `ui.preview.url`, adds the Vite `server.cors` line (card), asks the agent for the registry and tokens on request, and checks the page (green or red with the reason). The toolbar shows it instead of the Real components checkbox when no address is set, and "Check setup" beside the checkbox when one is.
- New agent tool `propose_preview_file` (compose, ask, in `Policy.WRITE_TOOLS`): a card for `<app>/ui-contract/registry.ts` or `<app>/design-tokens/tokens.json` only.
- New main modules: `mockup-setup-io.js` (added to build.files); `renderer/mockup-setup.js`, `renderer/mockupsetupview.js`.
- Limits: the check is HTTP-level (the page answers, its script loads with `Origin: null`); the kit page sends no ready handshake. Single codebase only (not split `repos`). Never run on Windows here; paths use `path.join` and forward-slash relative names.

## Review fixes

- Check it skips Vite's injected `/@vite/` scripts and tests `mockup-page.tsx` (same origin as the page).
- The vite edit, the "already allows it" test and the port read only the top-level `server:` block; comments, strings and `test: { server }` are ignored; an ambiguous config is refused with the hand-edit message.
- Split repos: detection runs over every `repos` entry, the App / repo dropdown is labelled by alias and remembered per registry, and reads and writes go through main's `codeTarget`.
- The kit is read again each time the wizard opens; an unreadable kit file is an error; main refuses a write whose text is not a string.
- Step 1 notes that Factory hash-checks `ui-contract/preview/**` (a frozen, unbuilt handover may trip `ui_baselines_modified`).
