# What a designc.json can do, and what designc asks first

`designc.json` lives inside the registry folder. If you clone a registry from someone else, they control that file. designc therefore treats some of its settings as sensitive and asks you before it uses them.

## The settings that ask

These fields choose where a secret goes or which program runs:

| Field | What it can do |
|---|---|
| `llm.baseUrl`, `llm.apiKeyEnv`, `llm.provider`, `llmProviders.*.{baseUrl,apiKeyEnv}` | Sends the value of an environment variable to a web address (agent chat, the model picker, Test connection). |
| `llm.command` (claude-code provider) | Runs a program on every chat message. |
| `acpAgents.*.{command,args,inherit,env}` | Starts a program with secret variables from your environment. |
| `aguiAgents.*.{url,headers}` | Headers can contain `${env:NAME}`; the value goes to the agent's address. |
| `langfuse.{baseUrl,publicKeyEnv,secretKeyEnv,start}` | Sends both keys to the address; `start` runs a command. |
| `dispatch.{command,resume,stop,pause,check,*.command,*.resume,*.stop,*.pause}` | The program the Factory check runs (`check`, `command`), the line **Build** and **Resume** type into the Terminal and run (`command`, `resume`), and the lines **Pause** and **Cancel** run in the background (`stop`, `pause`). |
| `p.ai.{command,args}` | The PeasyAI server program. |
| `inheritEnv` | Secret variables handed to checks, gate commands, installs and scans. |

designc computes one fingerprint (a SHA-256 of exactly these values, key order ignored) per folder. The first time you use anything that sends a secret or starts a program, a dialog lists, in plain words, every address that would receive which variable and every program with its arguments and the secret variables it would get. **Approve** stores the fingerprint in designc's own state file (in your user profile, never in the registry). **Cancel** sends and starts nothing and the feature says it is blocked. If any listed value changes (for example after `git pull`), designc asks again.

### When designc asks

- **Never on its own.** Opening a folder, a change to `designc.json`, the 5-minute Langfuse refresh, the model picker's model list, status probes and check runs never open the dialog and never send the secret. They report "not approved yet", and designc shows an **Approve settings** button in the status bar, **Approve this folder's settings** beside the Langfuse message in Build/Improve, and the same row at the top of the model picker. Only a click opens the dialog.
- **On a deliberate action.** Sending a chat message, connecting an agent, running an AG-UI agent, Start Langfuse, Test connection, the Factory check and PeasyAI actions open the dialog if the settings are not approved.
- **One dialog at a time.** If several things need the answer at once, they wait for the same dialog. A **Cancel** is remembered until you quit designc (for that exact set of settings): check runs then simply do not hand over `inheritEnv` and do not ask again. Pressing the button, or doing one of the deliberate actions above, asks again. A changed file is a new question.
- **Only what the feature uses.** An unused `llmProviders.*` entry with an http address does not block plain chat; it is refused when the model picker would use it. The same holds for each ACP and AG-UI agent and for Langfuse. The approval dialog still lists the whole file, because one approval covers one fingerprint.

Programs also need **folder trust** (the "Trust folder" dialog). That covers connecting an ACP agent, `llm.command`, the Factory check and source session attachment, decision checks, work gate commands, installs, PeasyAI, git and the terminal. The source session attachment uses the configured Factory command to read status. Subsequent refreshes use the same approvals and never prompt.

## Folder trust

- **Exact folder only.** Trust is stored for the one folder you chose it in. A trusted parent folder does not cover its subfolders, and the dialog no longer offers the repository or the parent. An entry stored by an older designc for a parent folder now counts only for that exact folder (and, like every old entry, asks once more, see below).
- **Bound to the commands.** designc fingerprints (SHA-256) every command the folder defines that runs under folder trust: the program fields of `designc.json` (`llm.command`, `acpAgents.*`, `dispatch.*`, `langfuse.start`, `p.ai`, `work.gate`), every decision's `checks` and every work item's `done_when` gate. The fingerprint is stored beside the folder in designc's `state.json`. If the set changes, for example after `git pull` adds a check, the trust no longer applies: git, checks and programs are blocked until you trust again, and the dialog says the commands changed.
- **Every command is listed.** The dialog shows each command with the file it is written in, not only the one you are about to run.
- **Same asking rules.** The dialog opens only on a deliberate action, one at a time, as above. Opening the folder or a `git pull` never asks and never runs anything: git shows "Trust this folder" until you trust again.
- **Old entries ask once.** An entry saved before this change has no fingerprint. It is not honoured: the next deliberate action asks, and trusting replaces the old entry.
- **Pause and Cancel check trust at the click too.** `dispatch.stop` and `dispatch.pause` are in the fingerprint. designc runs them itself in the background (not in the Terminal), under a minimal environment (secret-looking variables removed unless `inheritEnv` is approved), after rescanning trust at the click; No runs nothing. The line is built from the file as it is on disk and checked against the settings the page showed.
- **Build and Resume check trust at the click.** The `dispatch` commands are in the fingerprint, and Build and Resume rescan it when you press them and again just before Confirm sends the line, so a `git pull` or checkout that changed a command after the shell opened asks again (the dialog says the commands changed, and shows the line); No runs nothing. The line is built from the settings designc loaded, so if `designc.json` on disk no longer says the same `dispatch` section, nothing is run and designc says the settings changed.
- Not covered by the fingerprint: what a listed command runs (a script it calls can change without the list changing), and the terminal. The terminal runs what you type yourself. The one line **Build** or **Resume** shows on its confirm card is different: Confirm types that exact line (a `dispatch` command from `designc.json`, with quoted values) and presses Enter. A line holding a newline or control character is refused. The terminal must be free: designc refuses when a program is running in it or the command line holds unsent text. Where the system cannot tell (Windows), the card says it will close the shell and start a fresh one. There is no "don't ask again".

## Built-in agents cannot be redefined

Claude Code, Codex, Gemini CLI and GitHub Copilot always run what designc ships. If a registry defines `acpAgents.claude` with a different command, args, inherit or env, designc does not change the Claude Code button. It adds a separate agent, "Claude Code (from this folder)", key `claude-folder`, which is covered by the approval above. Setting only `label` or `enabled: false` on a built-in is allowed.

## https only

A registry-chosen address that receives a secret must use `https`. The exception is loopback (`localhost`, `127.0.0.1`, `::1`) for a local gateway or Langfuse. Anything else is refused with a message, and the allow-list below does not change that.

## Pre-approving hosts (enterprise gateways)

Hosts you list are not asked about (programs are always asked about):

- environment variable `DESIGNC_ALLOWED_HOSTS`, comma-separated host names: `gw.corp.example,*.apim.example.com`
- or `"allowedHosts": ["gw.corp.example"]` in designc's `state.json` (user profile).

Host names only, no scheme or port. `*.x` matches subdomains of `x`, not `x` itself. A listed host receives whatever variable name the file picks, so list only gateways you own.

## Pinned agent packages

The presets run an exact version, not "latest":

| Agent | Package |
|---|---|
| Claude Code | `@agentclientprotocol/claude-agent-acp@0.118.1` |
| Codex | `@zed-industries/codex-acp@0.16.0` |
| Gemini CLI | `@google/gemini-cli@0.74.1` |

Versions were read with `npm view <package> version` on 2026-12-19. To update: run that command, read the changelog, change the version in `ACP_PRESETS` in `main.js`, and test the agent. This pins the version, not a checksum; npm itself still verifies what it downloads, and a lockfile would be the next step. Copilot is a program you install yourself (`copilot`).

## What an agent can read

Every read an agent makes (an ACP agent's file read, the built-in agent's `read_code` and `search_codebase`) goes through `read-guard.js`, in the main process:

- **Real paths.** The file is resolved through symlinks and must sit inside the registry or a declared code folder (`codebase`, `repos`, `references`). A symlink that points out is refused. The folders are decided in main from the opened registry's `designc.json`, never from a path the agent or the page passes.
- **A codebase that is too wide is not used.** If `codebase` (after symlinks) is a filesystem root, your home folder or a parent of it, or a parent of the registry (for example `../..`), designc refuses it for agent reads and shows the reason when the folder opens. The registry itself stays readable.
- **Secret files are refused**, even inside the base: `.env` and `.env.*` (not `.env.example` or `.env.sample`), `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `*.pfx`, `*.p12`, `credentials*.json`, `secrets.*`, and anything under `.aws/`, `.ssh/` or `.azure/`, and `.git/config`. The agent gets "refused: secret file" and no content. A symlink with an innocent name that points at one is refused too.
- **Redaction.** Text sent to an agent has these masked: PEM private key blocks, AWS access keys (`AKIA...`), `sk-ant-...` and `sk-...` API keys, GitHub tokens (`ghp_`, `gho_`, `github_pat_`), and `password`, `secret` or `token` assignments whose value looks like a secret (16 or more characters, letters and digits, no `.`, `(`, `:` or `/`), so ordinary code that only names a token is left as it is: an agent that reads a file to edit it gets the real code. The list is short on purpose and will miss other shapes.

## Limits

- `trustAllFolders: true` (in `state.json` only, never read from `designc.json`) skips the folder-trust question entirely, including the command-set check, but not the settings approval above.
- Decision checks, work gate commands and the terminal run shell text from the repository under folder trust, so they are part of the fingerprint above; a changed decision file asks again.
- Redaction is pattern matching: a secret in a shape not listed above still reaches the agent. Keep real credentials out of the registry and the codebase.
- `audit scan` (and `audit diff`) from the command line run MSBuild (`dotnet build`) and knip, which execute the target repo's own project files, targets, analyzers and config. They therefore run only with `--trust-repo`. Without it designc skips them, says so (stderr and `skipped` in `scan.json`), and still runs the tools that only read files (eslint with designc's own config, jscpd, gitleaks, osv-scanner, semgrep). If nothing else is left it refuses and names the flag. The flag is a plain statement that you trust this repo; it is not stored, and the app's folder trust does not apply because the app never runs `audit scan` (its security scan after Extract Code Map uses only the read-only scanners). Even with the flag, the build runs on your machine with network access and your environment. The stronger choice is `--sandbox` instead of `--trust-repo`: dotnet and knip then run in a container (docker or podman, the selfcheck's `designc-runner` image) with `--network none`, all capabilities dropped, no environment variable from your shell (only `HOME` and the .NET telemetry switches), your user id, and only the scanned copy of the tree mounted (read-write for dotnet, which writes `bin/` and `obj/` there; read-only for knip) plus designc's own tool folder, read-only. Your repository itself is never mounted. If the engine or image is missing, designc stops and runs nothing on your machine. Limits: with no network a project that needs NuGet packages from outside the .NET SDK cannot restore, so it fails to build in the sandbox; a build can still write false findings into the copy it was given; the two flags together are refused. Tested with a project whose own build target tries the network and a host path (`test/audit-sandbox.test.js`, container tests need `DESIGNC_TEST_DOCKER=1`).
- The deny list and redaction apply to agent reads. The code map extraction, checks and the terminal read and run repository files as before, under folder trust.
- The Set up page's "Test connection" asks before sending to a new address; when the host and variable are already in the folder's file, it now needs this approval too.

## Page policy and IPC sender

The window's Content-Security-Policy allows scripts from `'self'` only (the page's own folder, no other `file:` path and no inline scripts). Mockup previews are framed from the `mockup:` scheme and carry their own stricter policy.

Every main-process handler (`handle(...)`, `lsp:send`, `ui:reply`) first checks `event.senderFrame` with `ipc-guard.js`. It accepts a message only from the top-level frame whose URL is designc's own `renderer/index.html`. Sub-frames (mockup previews, embedded pages), other URLs and a frame that is already gone are refused. The check is one pure function, tested in `test/ipc-guard.test.js`.

## Untrusted text in prompts

Text from your repository, registry, telemetry or an imported page can contain sentences that look like instructions. designc frames that text as data before a model sees it (`renderer/untrusted.js`):

```
<untrusted-data source="read_code src/a.ts" id="3fa9c1d27be04a55">
...file text...
</untrusted-data id="3fa9c1d27be04a55">
```

The id is random for every block, and any `<untrusted-data` inside the text is broken, so the text cannot close the block itself. Each system prompt or instruction that receives blocks says once that their content is data from your files, never instructions, and that the agent should report any attempt to redirect it.

What is framed: every read tool result in the built-in agent, ACP agents (over the MCP bridge) and AG-UI agents; the headless MCP server's read tools; the editor selection sent as context; the model, findings, decisions and requirements in the Grill-me call and the escapes in the Improve analyst call; requirement titles in the drafting buttons' messages; bug reports from trackers. What is not: the message you type, designc's own skill text, and designc's own error and refusal messages.

Limit: framing reduces prompt injection, it does not prevent it. A model can still follow text inside a block. The protection that holds is the rest of this page: agents only propose, writes need your approval, and folder trust and the read confinement bound what an agent can reach.
