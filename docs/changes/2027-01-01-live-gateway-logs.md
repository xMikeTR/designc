# Live pull of APIM gateway logs

## What

The App Insights live config gains an optional `workspace` (the Log Analytics workspace ID, a GUID):

```json
"calibration": { "appinsights": { "live": { "app": "...", "resourceGroup": "...", "workspace": "<guid>" } } }
```

With it set, the pull runs a third command and writes `gatewayLogs` into `telemetry/appinsights-live.json`:

```
az monitor log-analytics query -w <workspace> --timespan P<days>D --analytics-query "ApiManagementGatewayLogs | project TimeGenerated, ApiId, OperationId, CorrelationId, ResponseCode, BackendResponseCode, TotalTime, BackendTime, IsRequestSuccess | take 500000" -o json
```

Without `workspace`, behaviour is unchanged. Changing the live block changes the settings hash, so the first pull asks again; the approval text lists the gateway command (the summary shows each command of a different kind in full, and folds repeats of the same kind).

## Setup (contract extension)

An optional second picker in the Connect card, "Gateway logs (APIM)": "Find workspaces" runs `az monitor log-analytics workspace list -o json` (name, resourceGroup, customerId only; capped at 500; shared keys are never read and `get-shared-keys` is never run), "Use this workspace" merges `workspace = <customerId>` into the live block.

Generic contract: a system may declare `setup.extra = [{key, shows, timeout, words, discover, configure}]`. Steps are `discover:<key>` and `configure:<key>`; only `{key, shows, words}` cross IPC. Documented in the `renderer/integrations/index.js` comment. `connectview.js` stays generic.

## Documentation

- https://learn.microsoft.com/en-us/cli/azure/monitor/log-analytics?view=azure-cli-latest : `query` is an extension command; `--workspace/-w` (GUID), `--analytics-query`, `--timespan/-t` (ISO 8601).
- https://learn.microsoft.com/en-us/cli/azure/monitor/log-analytics/workspace?view=azure-cli-latest : `workspace list`.
- https://learn.microsoft.com/en-us/azure/azure-monitor/reference/tables/apimanagementgatewaylogs : all nine columns exist with these names; no KQL rename needed.

## Not documented (readers are tolerant)

- The output shape of `log-analytics query`. The reader accepts an array of row objects (coerced by column type) or `{tables}`.
- The field names of a `workspace list` item. The reader takes name, resourceGroup (or the group parsed from `id`) and customerId, any key case.
- The error text when the extension is missing.

## Verify on first run

1. `az extension add --name log-analytics` if the query says the command is not found.
2. Run the query by hand and confirm the output shape (array vs `{tables}`) and that rows carry the nine columns.
3. Confirm `workspace list` items carry `customerId` (the GUID), not only the ARM id.
4. Confirm the APIM diagnostic setting sends to resource-specific `ApiManagementGatewayLogs` (not the legacy `AzureDiagnostics`).
5. After the pull, check the apim element's popover says "measured from appinsights".
