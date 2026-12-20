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
| `dispatch.{command,check,*.command}` | The program the Factory check runs. |
| `p.ai.{command,args}` | The PeasyAI server program. |
| `inheritEnv` | Secret variables handed to checks, gate commands, installs and scans. |

designc computes one fingerprint (a SHA-256 of exactly these values, key order ignored) per folder. The first time you use anything that sends a secret or starts a program, a dialog lists, in plain words, every address that would receive which variable and every program with its arguments and the secret variables it would get. **Approve** stores the fingerprint in designc's own state file (in your user profile, never in the registry). **Cancel** sends and starts nothing and the feature says it is blocked. If any listed value changes (for example after `git pull`), designc asks again.

### When designc asks

- **Never on its own.** Opening a folder, a change to `designc.json`, the 5-minute Langfuse refresh, the model picker's model list, status probes and check runs never open the dialog and never send the secret. They report "not approved yet", and designc shows an **Approve settings** button in the status bar, **Approve this folder's settings** beside the Langfuse message in Build/Improve, and the same row at the top of the model picker. Only a click opens the dialog.
- **On a deliberate action.** Sending a chat message, connecting an agent, running an AG-UI agent, Start Langfuse, Test connection, the Factory check and PeasyAI actions open the dialog if the settings are not approved.
- **One dialog at a time.** If several things need the answer at once, they wait for the same dialog. A **Cancel** is remembered until you quit designc (for that exact set of settings): check runs then simply do not hand over `inheritEnv` and do not ask again. Pressing the button, or doing one of the deliberate actions above, asks again. A changed file is a new question.
- **Only what the feature uses.** An unused `llmProviders.*` entry with an http address does not block plain chat; it is refused when the model picker would use it. The same holds for each ACP and AG-UI agent and for Langfuse. The approval dialog still lists the whole file, because one approval covers one fingerprint.

Programs also need **folder trust** (the existing "Trust folder" dialog, with the exact command line). That covers connecting an ACP agent, `llm.command`, and the Factory check.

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

## Limits

- `trustAllFolders: true` skips the folder-trust question but not this approval.
- Decision checks, work gate commands and the terminal run shell text from the repository under the existing folder trust; this document does not change that.
- The Set up page's "Test connection" asks before sending to a new address; when the host and variable are already in the folder's file, it now needs this approval too.

## Page policy and IPC sender

The window's Content-Security-Policy allows scripts from `'self'` only (the page's own folder, no other `file:` path and no inline scripts). Mockup previews are framed from the `mockup:` scheme and carry their own stricter policy.

Every main-process handler (`handle(...)`, `lsp:send`, `ui:reply`) first checks `event.senderFrame` with `ipc-guard.js`. It accepts a message only from the top-level frame whose URL is designc's own `renderer/index.html`. Sub-frames (mockup previews, embedded pages), other URLs and a frame that is already gone are refused. The check is one pure function, tested in `test/ipc-guard.test.js`.
