# Change notes

One note per change, so concurrent branches never conflict on a shared changelog.

- Add one new file per change: `YYYY-MM-DD-short-slug.md` (add `-2` if the name is taken). Never edit another change's note.
- Start with a `# title` heading and a `Date: YYYY-MM-DD` line, then say what changed, the files/modules touched, any schema or contract changes, and the decisions made.
- Newest first by filename date. `ARCHITECTURE.md` carries no dated entries.
- When the architecture itself changes (module boundaries, interfaces), still update the relevant `ARCHITECTURE.md` body section; the note records the change, the section describes the result.
