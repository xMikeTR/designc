# Caching in Play

Play reads the cache the design draws on a relationship and shows what it does to the numbers. It runs no cache and calls no model.

## The properties (on the relationship)

| Property | Meaning |
|---|---|
| `d.cache` | `memory` (in each instance of the caller), `shared` (one store all instances use), `browser` (on the person's screen) |
| `d.cache.ttl` | seconds an answer is kept (memory, shared) |
| `d.cache.keep` | browser: seconds kept after the last screen using it closes |
| `d.cache.keys` | how many different answers the call can have |
| `d.cache.keys.each` | browser: how many keys one person works with |
| `d.cache.hit` | measured hit rate in percent; it wins over the estimate |
| `d.cache.in` | the element (name or id) that holds a shared cache; its latency is the lookup cost |
| `d.cache.clear` | `on-write` or `ttl-only`: what empties it when something is written |
| `d.cache.key` | what the answer is keyed by; for the coding agent, Play ignores it |
| `d.people` (on the person) | how many people use it at the same time; a browser cache needs it |

`d.cached` is still accepted and is marked legacy. Its meaning is not guessed: it changes nothing in Play.
All `d.cache*` properties are carried to the build in `relationships.json`.

## The hit rate

```
stated (d.cache.hit)            -> used as is
shared, memory                  -> rpk = traffic / keys        (memory: traffic / the caller's d.instances)
                                   hit = rpk*ttl / (1 + rpk*ttl)
browser                         -> visits = (traffic per person) / keys.each
                                   hit = 1 - e^(-visits * keep)
behind a browser cache          -> only the misses arrive; the keys are the keys the people really touch:
                                   total * (1 - e^(-people * keys.each / total))
anything missing                -> "?", and the arrow runs as if it had no cache
```

20 req/s over 200 keys with a 300 s ttl gives about 97% shared and 88% in memory on 4 instances.

## What you see

- The arrow label: `cache 97% (estimated) · up to 5 min old`. The number is `estimated`, `stated`, or `?`.
- The popover: the time cached and not cached, calls saved an hour, and the assumptions (for example the lookup is taken as 1 ms when `d.cache.in` is not drawn).
- Freshness is shown, never judged: "up to 5 min old", or "as old as the screen has been open" for a browser cache.
- A loading step shows `(cached 40 ms)` next to the full time.
- **First user of the morning** empties every cache; the hit rate then refills as the requests come.
- The explorer treats a cache as cold at the first use after a quiet gap longer than its ttl (or keep).
- A scenario is judged on the **not cached** time. "Passes only when warm" is reported as failing for the first user.

Design rule DC017 warns about a cache on an arrow that writes or is async, a cache with no ttl (no keep for a browser cache), and a browser cache in front of a shared one where a write reaches the same store and no `d.cache.clear` is set.

## What Play does not say

- What a warm cache does to a warehouse's auto-suspend. It is listed under "The model does not say".
- Whether an old answer is acceptable: no pass or fail on freshness.
