# DC015 Double start: two people can start the same job

Date: 2027-01-01

## What changed
- New design rule DC015 (warning): a relationship into a long job starts it. When more than one person can reach that start (a Structurizr person is a role such as Clerk, so it stands for many people), two of them can start the same job for the same item. Message: `two Clerks can start "Import job" for the same item`; with several persons it names the first and counts the rest (`two Clerks and 2 more can ...`).
- Why: pushing frees the clerk, so a clerk is no longer held at the screen while the job runs. Nothing stops a second clerk starting the same job.
- Silent when the job or the starting relationship declares `d.idempotent: yes` or the new `d.guard: single-run`, when no person reaches the start (a scheduler starts it), and for async calls (a feed, not a start).
- New property `d.guard` (`single-run`) on elements and relationships, in `metamodel/designc.yaml` and the regenerated `renderer/metamodel-data.js`.

## How a job start is recognised
- The callee is a job when the runtime's own kind inference says so: explicit `d.kind: job`, or the metamodel's job pattern on its technology, tags or name, and not fed by an async call. `renderer/core-double-start.js` (registered through `Core.registerRules`, so `core.js` does not grow) reuses `renderer/runtime/kinds.js` `infer` with the metamodel's `kinds:` table; it does not run the engine.
- A person reaches the start when it is the relationship's source or has a path of non-structural relationships to that source.

## Decisions
- The rule does not choose the behaviour (reject, attach to the running job, queue). That is a design decision for the team. Proof of the chosen behaviour belongs in the P model (`d.idempotent.p`).
- The code is DC015 because DC003 is taken. The gate clause for unresolved references is also named DC015 (`renderer/core-refs.js`); it is a gate clause, not a rule in `RULES`, so the two do not collide in code, but the name is shared.

## Not done
- A job that has its own schedule (not on demand) is still judged the same way.
