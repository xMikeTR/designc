# Snowflake live pull: INFORMATION_SCHEMA as an explicit second source

Date: 2027-01-02

Some people cannot read `SNOWFLAKE.ACCOUNT_USAGE` (it needs IMPORTED PRIVILEGES or a SNOWFLAKE database role). The live pull can now read `INFORMATION_SCHEMA.QUERY_HISTORY` instead. Source: https://docs.snowflake.com/en/sql-reference/functions/query_history

## What changed
- New optional key `calibration.snowflake.live.history`: `account_usage` (default, the query is byte-identical to before) or `information_schema`. Anything else is rejected with a message naming the key.
- With `information_schema`, `days` must be 7 or less (Snowflake keeps 7 days there): `calibration.snowflake.live.days must be 7 or less with history information_schema (Snowflake keeps 7 days there)`. With no `days` set it defaults to 7 there (not 28).
- The command is `TABLE(INFORMATION_SCHEMA.QUERY_HISTORY(END_TIME_RANGE_START => DATEADD(day, -<days>, CURRENT_TIMESTAMP()), END_TIME_RANGE_END => CURRENT_TIMESTAMP(), RESULT_LIMIT => 10000))`, with the same warehouse filter as before in a WHERE clause. RESULT_LIMIT (1 to 10000) and the time range apply before the WHERE, so a busy account can be cut at 10,000 rows before the filter; the truncation note says so at exactly 10,000 rows.
- `EXECUTION_STATUS` is upper-cased on read: the table function documents lower case (`success`), the calibrator counts `SUCCESS`.
- Notes: information_schema adds "the last 7 days of your own queries, plus warehouses your role can MONITOR"; the truncation note uses the limit of the chosen source.
- `setup.hint` for Snowflake: stderr naming ACCOUNT_USAGE with "not authorized" or "does not exist" gives a sentence pointing at this key. The live pull shows it too: `calibration-io.js` asks `Live.hint(source, stderr)` (any system's `setup.hint`, so App Insights and New Relic hints now reach the pull as well) before falling back to the first stderr line.

## Decisions
- Explicit key, no automatic retry: the approval dialog shows the exact command, so a different command is never run after a failure.
- Completed queries only (END_TIME_RANGE_END is CURRENT_TIMESTAMP()).

## Not done
- A Connect card choice for `history` (no UI picker; edit designc.json).
- Not verified against a real account (synthetic tests only): the error text when ACCOUNT_USAGE is not accessible (undocumented, so the hint pattern is a guess), and whether the connection needs a current database for the unqualified INFORMATION_SCHEMA.
