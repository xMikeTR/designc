# Link requirement images on import, and Add images

Date: 2026-12-07

Images were found only in `<import folder>/<page stem>.assets/`. People keep mock-ups as `requirements/<Module>/*.png`, so Grill-me never saw them and import said nothing.

- Import now offers candidate images for every page about to be written that has none: image files (png, jpg, jpeg, gif, webp; no symlinks, at most 5 MB, plain names) anywhere under the registry's `requirements/`, and loose in the import folder (`*.assets/` skipped). One checklist per page (`askChecklist`), relative paths shown. Pre-ticked when a folder is the page's file stem or starts it as a whole word (`Billing` for `Billing-Invoices.html`), or the requirement id is a whole word in the file name; matching is case-insensitive (`RequirementImport.imageMatches`). The ticked list is the approval.
- Main-process handlers, all under the `import:read` folder rule (importDir must match): `import:candidates` (read-only scan, capped at 200 files, depth 6), `import:linkimages` (COPY into `<stem>.assets/`, never move, delete or overwrite) and `import:addimages` (native multi-select dialog, then the same copy). `linkImages` in `paths.js` validates every source and target: no `..`, absolute or backslash paths, no symlink anywhere on the path, the page must be a real file in the import folder, a name clash is skipped and reported, at most 20 images per page in all.
- After the copy the pages are read again, so the requirement records `images` (and the version that folds them in). The toast says which images went where, that the originals were left in place, and, for originals under `requirements/`, that they will be committed to git.
- **Add images** on each requirement in the Design list: pick files, copy them beside the requirement's page (found as `read_import_page` finds it), then `RequirementImport.setImages` rewrites only the `version` and `images` lines. With no matching page: "No imported page for X; import it first."
- `read_import_page` on a page with no images appends one line naming the unlinked candidates that look like the page's (or how many other images exist) and pointing at Add images. It never attaches them.
- The `pages/README.txt` that Set up writes mentions that images in `requirements/<Module>/` are offered on import.
- Tests: `test/requirement-image-link.test.js` (scan, matching, copy validation, `setImages`), journey `import offers the images kept in requirements/<Module>/ ...`.
