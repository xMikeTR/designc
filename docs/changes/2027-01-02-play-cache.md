# Caching in Play

Date: 2027-01-02

## What changed
- New `d.cache*` relationship properties and `d.people` (on the person), in `metamodel/designc.yaml`. The `d.cache*` ones are flagged `handover: true`, so `relationships.json` carries them. `d.cached` stays accepted and is marked legacy.
- New pure module `renderer/runtime/cache.js` (dual-loaded): reads the properties, the hit-rate formulas (memory, shared, browser, two layers), the refill after "First user of the morning", the labels and popover text. `engine.js`, `actions.js`, `overlay.js`, `screens.js` and `explore.js` each gained a few lines that call it.
- Only misses reach the callee. A hit costs the lookup, a miss the lookup and the call. A hit succeeds when the callee is down.
- An action has two figures, cached and not cached; scenarios are judged on not cached. The explorer finds a cold cache at the first use after a quiet gap longer than the ttl.
- `d.cache.in`: the lookup costs what that element costs. A drawn arrow to it is not counted again; without one a lookup arrow is added for the model.
- New rule DC017 Cache (`renderer/core-cache.js`).
- Variants help text and `docs/play-variants.md` no longer say caching has no effect. New `docs/play-cache.md`.

## Decisions
- `d.cache.hit` is an `int` (percent 0 to 100); the metamodel `float` kind is a fraction.
- An unknown hit rate is shown as `?` and the arrow runs as uncached, so numbers equal the uncached design.
- A cache on an arrow that writes or is async is ignored by Play (DC017 warns).
- The default lookup time is 1 ms, marked as an assumption in the popover.
- Browser cache: the hit rate is from one person's visits; the shared cache behind it sees only the misses and the keys 40 people really touch.

## Not done
- Scanners (RTK Query, Redis, IMemoryCache and the like) and the `caches` list in `facts.json` (the brief's third PR).
- Suggestions from the approval cards.
- Warehouse auto-suspend effects of caching: listed under "The model does not say".
