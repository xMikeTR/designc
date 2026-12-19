# Drafting P from the model

`renderer/pgen.js` turns the part of the C4 model you pick into a P project that explores the failures the design says it handles. It writes text only; designc does not run P. Compile and check it with the P tools (`p compile`, `p check`).

## Run it

    designc-core p-draft <registry> [--elements "Fares API,Escalation Worker"] [--out <dir>] [--doc] [--json]

- Without `--elements` it takes every element on a relationship that is `d.interaction async` or names a `d.delivery`.
- Files go under `<registry>/behaviour/generated/<slug>/` (or under `--out`). A file that already exists is kept, never overwritten, so you can edit a draft and run it again. The app, the gate and the handover read `behaviour/` recursively, so these files are seen as soon as they are written.
- The generated `.pproj` lists folders (`<PFile>./PSrc/</PFile>`), as every tutorial in the P repository does (`Tutorial/*/*.pproj`) and as the P docs describe: the compiler includes every `.p` under the folder, subfolders too. designc resolves those entries against the `.pproj`'s own folder, so each `.pproj` is its own project: a criterion's test case is run with `p compile` and `p check` in the folder of the project that lists the file declaring it, and the proof's hash covers that project's files only.
- Names: a letter with an accent loses it (`Café` is `Cafe`), `ß` is `ss`, any other non-ASCII character becomes `x<hex>` (`日` is `x65e5`). Two names that end up equal get a number (`Cafe2`) and a note.
- The mapping (and the lines `p-draft` prints) is keyed by the element's full label, `System/Container`, so two elements with one name in different systems each get their own line. When nothing is drafted, `notes` says why.
- `--doc` prints the design document (markdown, the shape PeasyAI's `system_design_docs` use) and writes nothing.
- It prints the `d.p.machine` line for each element. Add them to the model yourself; the draft does not edit it.

## What you get

| File | Holds |
|---|---|
| `PSrc/Events.p` | one payload type, event and `Mk<Event>` function per relationship |
| `PSrc/<Machine>.p` | one machine per element, with `// TODO` where business logic goes |
| `PSrc/Links.p` | one Link machine per relationship that declares delivery or retry |
| `PSpec/Safety.p`, `PSpec/Liveness.p` | the specs below |
| `PTst/TestDriver.p`, `PTst/Tests.p` | the scenario, and `tcDeclaredFaults` and `tcNoFaults` |
| `<Slug>.pproj` | compiles the three folders |

Machines are PascalCase from the element name, events are `e<Message>`. The message is `d.message` when set, else the relationship description.

## What each property becomes

| Relationship declares | The draft |
|---|---|
| `d.delivery at-least-once` | the Link may send a message up to two more times (`$`) |
| `d.delivery at-most-once` | the Link may drop a message; no liveness spec (it may be lost) |
| `d.retry` and `d.retry.max N` | the sender retries up to N times after the first send, then announces `...GaveUp`; the Link may lose the request or its answer, so the target can see a request twice |
| `d.idempotent yes` (with at-least-once or retry) | the consumer remembers ids; the safety spec checks each id has its effect at most once |
| not idempotent, with at-least-once or retry | a note; no at-most-once spec is drafted |
| `d.interaction async`, `d.retry`, at-least-once | a liveness spec with a `hot` state: every request is eventually applied (or the sender gave up) |
| exactly-once, or nothing declared | a plain send, no failure environment |

Reordering needs no code: sends from different machines interleave in every order P can reach. Time is not modelled, so `backoff` has no delay. Crash and restart are not drafted; the notes say how to add `Tutorial/Common/FailureInjector`.

`tcNoFaults` runs the same system over reliable links. If it fails, the machines are wrong before any failure is added.

## Payloads and domain packs

When `d.message` names an event of a pinned domain pack, the payload has exactly that event's fields (the gate checks P payloads against the pack): a `ref` is an `int`, a value object is its own `t<Name>` type, `decimal` and `money` are `float`. Otherwise the payload is a placeholder `(id: int, detail: string)` and a note says so.

## What to do next

Fill the TODOs, set `d.message` so payloads are typed, add the `d.p.machine` lines, then compile and run both tests. A failing `tcDeclaredFaults` with a passing `tcNoFaults` is the point: the design does not survive a failure it claims to handle.

## From code

    PGen.draft(model, {elements, domain})   -> {files: [{path, text}], mapping, notes}
    PGen.designDoc(model, {elements, domain}) -> markdown
    PGen.mappingLines(mapping)               -> ['Fares Platform/Fares API: d.p.machine "FaresAPI"', ...]
