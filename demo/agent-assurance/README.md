# Agent assurance — offline Fares Platform experiment

This standalone prototype deliberately leaves the existing `demo/showcase` registry, its ledger, Factory and release gates unchanged. It borrows the Fares Platform, Surcharge Engine and Fares API names from the showcase and adds a fictional Booking Assistant with fake read/commit tools. Nothing here contacts an actual tool or LLM.

## Run from the designc repository root

```sh
node agent-assurance/run.cjs --model demo/agent-assurance/workspace.dsl --behaviour demo/agent-assurance/behaviour.json
node agent-assurance/compile.cjs --model demo/agent-assurance/workspace.dsl --behaviour demo/agent-assurance/behaviour.json --out /tmp/agent-assurance-generated
node --test test/agent-assurance-*.test.js
```

Use a new output directory each time. The compiler refuses to overwrite an existing folder. Node 20+; no npm install, paid model, credentials or application is needed for the JavaScript prototype. Alternatively use `--agents /path/to/agents.json` instead of `--model ...`: the neutral file must be the existing `designc.handover.agents/1` schema. The CLI calls the actual `Core.handoverAgents` exporter for DSL input, so it does not invent a second source of tool effects, approval or autonomy.

The companion `behaviour.json` is a proposed IR input (`designc.agent.behaviour/1`): states, edges, alias-to-outbound-element bindings, and explicit safety-property IDs. The compiler validates graph structure and derives the tool effect, approval and step budget from the existing design. Ambiguous relations and unknown effects/approvals are refused; this experimental subset explicitly requires declarations, with at most 12 states, 8 tools, 32 transitions and 16 steps. For this subset, suggest agents may read only, approve-writes agents need human approval for writes, and autonomous writes require declared policy or human approval (stricter than designc's warning). No implied grant exists.

## What the same model produces

- `ir.json`: canonical normalized behavioural meaning and SHA-256 design digest; that digest does not cover the whole registry or deployed build.
- `guard.cjs`: deterministic generated authorization simulator. Each model proposal is a transition or tool invocation. Grant/deny is a distinct trusted-environment API. Operation IDs, tools and argument digests bind approvals; authorization consumes the operation. External policy must separately return exactly `true`; missing or failing policy denies. There is no tool execution, identity verification, integration with mlang/ACS, or authenticated approval channel in this prototype.
- `scenarios.json`: generated deterministic positive paths, targeted negative cases and expected authorization decisions. Includes every reachable graph transition and allowed state/tool pair in the worked example; no claim of exhaustive traces.
- `p/`: P project with finite adversarial proposal, authority and guard models and an independent safety observer. It abstracts the protocol and environment, not the concrete JavaScript implementation. See generated comments for the numeric ID mapping and limits. It does not yet convert JavaScript events into PObserve events.
- `manifest.json`: exact artifact SHA-256 hashes for reproducible outputs, explicitly advisory. This is not a signature, trusted attestation or release evidence.

The run command feeds generated scenarios to the trusted local simulator and independently replays the concrete trace through `monitor.cjs`. Scenario expectations cover acceptance/rejection; the checker independently interprets the event sequence. The demo removes a human approval observation from a successful simulated authorization trace to demonstrate a synthetic counterexample. It does not actually perform a side effect or mutate the guard. Lack of a violation in a partial trace is not proof of completion; coverage and terminal status remain distinct. The independent JS checker cannot establish that the policy callback really ran or that a real tool action was executed; its input is simply an observed trace.

## P validation (next, on a machine with P installed)

```sh
cd /tmp/agent-assurance-generated/p
p compile
p check -tc tcBoundedAgentSafety
```

Select a suitable schedule/iteration budget or supported exhaustive mode for the installed P version; a default or sampled run is not an exhaustive proof. The P code-generation tests inspect generated text and ensure deterministic files; the actual P compiler/checker is unavailable in the development environment, so P syntax/semantics have **not** been runtime-verified. P state space is bounded by the generated model; it does not verify the real LLM, concrete JS guard or production service.

## Next after this prototype

1. Compile and check the generated P project, replay a deliberately broken model and validate true counterexample output. Align the abstract events and actual trusted telemetry with explicit coverage/non-vacuity rules.
2. Add a typed real harness adapter (e.g. C# or Python), ensure actual policy and proposal checks precede side effects, and independently observe executed/committed outcomes. Bind approval to authenticated principal, operation, exact normalized args, context/expiry, single-use and idempotency as appropriate. Do not equate simulation authorization with effect execution.
3. Keep the existing designc `contracts/agents.json` + mlang compilation for authority. Use the behaviour companion only for protocol and property specification. Integrate with the existing neutral contract/freeze/runner only after verifying the compiler, monitor, and separate trusted evidence channel; no competing governance mechanism.
4. Extend PObserve to ingest rich trusted per-run traces and report property coverage/errors, then use generated evals with fake models and real sampled models. Keep statistical task-quality assessments distinct from model exploration and enforceable constraints.
5. Connect advisory experimental results to the Engineering Sim only after its runtime has been verified. Re-run a trusted release assessment on frozen inputs rather than promoting live results.
