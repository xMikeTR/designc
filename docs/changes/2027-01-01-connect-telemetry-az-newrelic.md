# Connect telemetry: App Insights and New Relic

Date: 2027-01-01

## What changed
- The Connect telemetry card (Play's calibration bar) now sets up all three systems the same way: probe, find, pick, Test (where the system has a status step), use. The "set up by hand for now" line stays only for a system without `setup`.
- The setup contract is general: `discover` items are `{id, name, isDefault?, detail?}`, each system brings its card texts (`setup.words`) and the live key the card shows as connected (`setup.shows`), `status` is optional, `setup.hint(stderr)` turns a known stderr into a plain sentence. Snowflake behaves as before.

## Commands run (fixed argv, read-only, no trust dialog)
| System | probe | discover | status |
| --- | --- | --- | --- |
| App Insights | `az version -o json` | `az monitor app-insights component show -o json` | `az account show -o json` |
| New Relic | `newrelic version` | `newrelic nerdgraph query '{ actor { accounts { id name } } }'` | none: a successful discover proves the sign-in |

## What is written
The person's click on "Use this app" / "Use this account" merges into designc.json `calibration.<id>.live` (other keys, including a hand-set `profile`, stay):
- App Insights: `{ app, resourceGroup }`, or `{ app: <GUID> }` when only the app id is known.
- New Relic: `{ account }`.
Nothing else is written; the pull stays behind the `calibrationLive` gate.

## What never leaves
- `component show` prints `instrumentationKey` and `connectionString`. Only name, resource group and app id are taken from it. `account show` returns the subscription name and user name, never the subscription or tenant id.
- `newrelic profile list` is never run: its docs say it prints the profiles' credentials. The accounts come from one NerdGraph query with the CLI's default profile; no `--profile` is added.

## Decisions
- App Insights missing extension: `setup.hint` maps stderr that mentions an extension (missing, or the install prompt that cannot show without a terminal) to "the App Insights extension is missing: run az extension add --name application-insights in a terminal". Stderr with `az login` maps to "not signed in: run az login in a terminal". New Relic stderr about an API key maps to "not signed in: run newrelic profile add in a terminal".
- `discover` is capped at 500 items; an item that fits no id form is dropped.

## Output shapes that are not documented (eyeball on first real use)
- `az version -o json` (the `azure-cli` key; a text fallback exists).
- `az monitor app-insights component show` (array or one object, key case, whether `resourceGroup` or only `id` is present, `appId`).
- `newrelic version` output.
- `newrelic nerdgraph query` (whether `actor.accounts` is at the top or under `data`, and whether ids are numbers or strings).
- The stderr wording the two hints match (`extension`, `az login`, `API key`).
