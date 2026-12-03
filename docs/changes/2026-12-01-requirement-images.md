# Requirement images

Date: 2026-12-01

Requirement images: `paths.js` `readPages` lists each page's `<stem>.assets/` images (`assets`: name, sha256, bytes) and `importAsset` reads one (IPC `import:asset`); `RequirementImport.read` folds their hashes into `version` (`+img-<8 hex>`) and writes `images:`; `read_import_page` returns `{text, images}` and `runTool` passes `images` on (built-in loop: one user message of image parts after the tool results, `toolImages`; `Llm.toAnthropic` maps them to image blocks; MCP: image content in `designc-mcp.js`; AG-UI: named, not sent). Test scenarios take `source_image` (`Records`, `TestScenarios.mintProblems` `image_not_in_page`); `mint_acceptance` takes `locators`, case `uses` and `image`, checked by the new pure `renderer/acceptance-draft.js`. The fetch scripts save page images (same host only, 20 a page, 5 MB). Journey: Grill-me drafts an acceptance criterion from a mock-up.
