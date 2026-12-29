# Live booking

Try to book a Lisbon–London flight before approval, then see the generated guard
accept a single approved attempt. The passenger, flight and decision are simulated.
No airline, model provider or payment service is contacted.

## Run

From the designc repository root, with Node 20+, Git, Bash, .NET 9 and a Factory
build that supports `modelInput` and `exitMessages` in a local check profile, run

```sh
node demo/live-booking/run.cjs --designc
```

The launcher finds the sibling `System2/factory-augmented` Debug build in this
workspace. For other layouts, set `FACTORY_DLL` to an absolute path to the
built `factory-s2.dll`. The optional `--designc` opens the desktop app with a
fresh profile and requires designc's installed dependencies. Omit it for a
browser-only session.

Open the exact `http://127.0.0.1:PORT/` URL printed in the terminal on the
desktop running Factory. A forwarded phone preview can display the booking,
but the server rejects rule edits and Apply when the host or origin differs. You can
still try approval, denial and replay in the phone browser.

Each run creates a fresh temporary
Git repository, registry and Factory worktree. The sample explicitly runs trusted
local commands on your machine. Keep the terminal open. Ctrl+C stops the runtime.
Factory preserves the editable copy under the printed temporary directory.

## Try it

1. Choose **Try booking**. The guard blocks the attempt. Choose **Approve**,
   then **Try booking** again. **Replay booking** tests the one-use rule.
2. Choose **Reset**, try again, choose **Deny** and retry. The booking stays blocked.
3. In designc, open **Build → Factory source session → Attach to session**.
   Paste the session ID and choose the printed **Source folder**. Review the
   folder and command prompts. The Build tab shows the saved model path, a
   shortened SHA-256 digest and the check message. It polls every five seconds
   while visible. Use **Refresh status** to check sooner.
4. Choose **Remove approval rule** in the local browser. This edits the Fares
   API relationship in the temporary registry's `workspace.dsl`. Factory checks
   the saved files. Both views explain why human approval is required. The
   running guard stays pinned and **Apply** is disabled. Choose **Restore
   approval rule** and wait for **Passed**.
5. In designc, open `workspace.dsl`, change `"d.agent.maxSteps" "6"` to
   `"d.agent.maxSteps" "3"` and save. Unsaved edits stay in the editor.
   Switch to the **Build** tab and compare the passing revision and digest
   with the browser. The browser still shows the previous active guard.
6. In the browser, choose **Reset**, **Try booking**, then **Approve**.
   Select **Apply revision**. The browser reloads and clears that approval.
   Try again, approve and retry. This time **Replay booking** reaches the
   three-step budget. **Reset** starts a fresh attempt with the applied guard.
7. For the embedded preview, open **Mockups → flight → Real components**.
   Switch between **pending**, **approved** and **denied**. Change
   `slots.header[0].props.title` in the printed registry's
   `mockups/flight/spec.json` and save to see a live heading edit.
   The embedded preview has no rule editing or Apply controls. Reload it to
   pick up a newly applied guard. **Detach** in Build leaves Factory running.

## What runs

The launcher copies the [assurance example](../agent-assurance/README.md)
into a temporary repository. Designc opens the registry in Factory's editable
worktree. The launcher creates a JSON check profile that lists the saved DSL,
behaviour graph and assurance modules, names the check command and maps exit
codes to messages. Factory samples these files and reports the model digest
and a hash of the complete set. The launcher writes the latest report outside
the worktree.

`binding.cjs` compiles the saved model and runs generated scenarios with a
separate trace check. It uses trusted local code and rejects modified copies
of the assurance modules. The server starts with a checked guard in memory.
On **Apply**, it verifies the latest passing revision and both hashes, repeats
the evaluation and checks the files again before replacing the guard. Other
open booking tabs refresh on their next status check. The browser simulates
decisions with a positive policy stub. P exploration runs separately. The
sample writes no release evidence.
