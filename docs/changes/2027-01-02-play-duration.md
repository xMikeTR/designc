# Play: slow calculations (d.duration, several runs, four-way comparison)

What changed
- New `d.duration "20..90"` (seconds, shortest..longest) on a relationship and on an element. On an arrow it replaces the callee's own time for that arrow only; the shortest and longest are kept and the call is no longer cut at the 5 s engine ceiling. Where the ceiling is still the answer, Play says "over 5 s", never "5,000 ms".
- An arrow with `d.duration` says so on the canvas: its label reads "takes 20 to 90 s". The advisory shows on the waiting person's marker (hover) and in the runtime findings.
- `d.timeout` is checked against the longest duration: a sync call that can run longer than its timeout fails.
- New advisory finding: a person waits on a sync call that can take over 10 s; it suggests a job that tells them with `d.notify push`.
- A job takes its run length from `d.duration` (a job run can now be as short as 1 s). Measured (calibrated) times win over `d.duration`.
- `d.slots` on a job (default 8, shown as an assumption): the slots each run holds on what it calls.
- Several runs of one job at once, each holding its own slots; one that finds none free waits. The job line shows "3 running, 2 waiting".
- The job popover and the notify relationship popover show a four-column comparison (wait on the call, job + poll + stay, job + poll + can leave, job + push): blocked for, told after it ends, extra calls, must keep the window open, other users' reads meanwhile. It says the calculation takes equally long in all four and suggests no winner.
- `d.duration` carries the `handover: true` flag.

Unchanged: a design without `d.duration` and `d.slots` gives the same numbers as before.

Not in this change: leaving the screen (`d.run.by`, `d.notify.scope`, Leave / Come back), the "can leave" column is stated, not modelled; the scanner `extract/js-polling.js`; the reuse-a-result warning (needs `d.cache`).
