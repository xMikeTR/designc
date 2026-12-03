# One tokenizer

Date: 2026-12-03

One tokenizer: `Core.tokenize` is exported and its tokens carry absolute offsets `s`, `e` (additive); `renderer/canvas/dsl-edit.js` dropped its own tokenizer and uses Core's (`DesigncCanvas.dsl.tokenize` stays as an alias). `test/grammar-conformance.test.js` is a differential test of `locate()` against `Core.parse` over every repo `.dsl` fixture and edge cases. Behaviour change in `locate` only where the old lexer was wrong: `!include <path>` is one skipped token and bare numbers are ids.
