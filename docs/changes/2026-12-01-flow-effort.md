# Flow effort

Date: 2026-12-01

Flow effort: the import folder is remembered per registry in state.json (`importDirs`, restored in `setRoot`, dropped when gone, IPC `import:remembered`, set only by `import:choose`); the agent picker is remembered per registry in localStorage (`rememberAgent`), and one-click Grill-me actions fall back to `webAgent()` (the first agent designc.json names) instead of the first preset. e2e `launch` takes `userData` to restart on the same profile.
