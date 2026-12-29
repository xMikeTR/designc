# Attach to a Factory source session

Start a session in the Factory terminal using a development command from the source
repository that binds to Factory's selected port. For example, on a platform and with a
Factory sandbox that supports your app:

```sh
factory-s2 dev-session --repo /path/to/app --command '<your development command>' --port 4173
```

In designc, open the design registry and go to **Build → Factory source session**.
Choose **Attach to session**, enter the `sessionId` printed by Factory and choose the
original source repository passed to `--repo`. The app uses the Factory executable from
the registry's **Set up → Dispatch** command or explicit Factory check command. Use a
Factory version that provides `dev-session-status`. The usual folder and settings
approval applies when you attach. If you use `FACTORY_STATE_DIR`, set it to the same
absolute path in the Factory terminal and the environment that launches designc.

The panel shows the session state, sandbox, starting commit and editable source
worktree once Factory reports them. Edit the reported worktree with your normal tools.
Runtime output stays in the Factory terminal. Status refreshes every five seconds
while Build is visible and the session is starting or ready. During a temporary
status failure, the panel marks its last reading and hides the browser action until
the next successful refresh. Use **Refresh status** to check immediately or when the
Factory command is configured as `dotnet run`.

A ready session in Factory's explicitly enabled local sandbox can expose an
**Open runtime in browser** button. It opens the local app in your browser.
Docker sessions can report readiness without a browser endpoint. Session readiness
records the Factory startup probe.

When an opted-in local session reports an experimental source check, the panel
displays its name, status, check revision, input and profile hashes, and elapsed
time and exit code when available. Hover over a shortened hash for the full value.
The profile hash identifies the exact profile file bytes.

A check profile can set `modelInput` to one of its declared input paths. The panel
then shows that worktree-relative path and the SHA-256 digest of the saved bytes
Factory sampled for the reported revision. The digest is unavailable before the
first sample or when Factory cannot sample the input. A passing revision includes
the digest. The panel also displays any message Factory reports for the result,
including a message mapped by the profile from the check's exit code.

Profiles that supply a pinned `modelRevision` display the operator's startup digest.
Choose one binding per profile.
The saved model on disk and the open editor buffer can change independently of the
last Factory status reading.

The check is advisory and covers only its declared inputs. A failed status read
or an ended session marks any retained result as historical. Factory can also
report a check as stale when its inputs change. With a `dotnet run` configuration,
results are shown as of the last manual refresh. The panel reads Factory status
through the existing attachment and does not change validation or release state.

**Detach** closes the status view. Factory keeps ownership of the runtime and
continues after designc closes. To reattach, use the same session ID and
original repository. To stop the session, interrupt the terminal that started it or run:

```sh
factory-s2 dev-session-stop --repo /path/to/app --session <session-id>
```

The status action runs `dev-session-status --repo <original-source-repo> --session
<id> --json` through the approved Factory program. It uses tokenized arguments and a
filtered environment. The browser action refreshes status and accepts a ready local
session's credential-free `http://127.0.0.1:<port>/` only. These actions read Factory
session feedback independently of mockups, handovers and release gates.
