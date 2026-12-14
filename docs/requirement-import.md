# Requirement import: what a page file looks like

designc imports a folder of exported pages as requirement stubs. It reads `.html` and `.md` files only and keeps
no page text: a requirement file gets `id`, `title`, `source`, `version` and an empty `elements` list.
Anything else (Word, PDF, Confluence pages or Jira issues over REST) is converted to one of these two shapes first.

## Converting Word and PDF

```
python3 scripts/convert-pages.py <folder-of-docx-and-pdf> <new-output-folder>
```

Standard library only. `.docx` is read directly (headings, lists, tables become markdown). `.pdf` needs `pdftotext`
(poppler) on PATH; without it each PDF is listed as skipped with that reason. Each output file gets front matter
`title` (document title, else first heading, else file name) and `source` (the file name). The report prints counts
and reasons only, never page text. Then import the output folder in designc.

## Fetching Confluence pages

```
CONFLUENCE_TOKEN=<personal access token> python3 scripts/fetch-confluence.py <base-url> <new-output-folder> <page-id>... [--descendants]
```

Standard library only, GET requests only. `<base-url>` is the REST root (Data Center `https://wiki.example.com`, Cloud
`https://example.atlassian.net/wiki`); https is required, http only for localhost. The token is read from
`CONFLUENCE_TOKEN` (Bearer); with `CONFLUENCE_USER` also set it is basic auth for a Cloud API token. `--token-env` and
`--user-env` name other variables. A page id is the number in the page URL. `--descendants` also saves every page below
the ones named. Each page is saved as `<id>.html` with `<title>`, the canonical link, `confluence-page-version` and
the storage-format body, which is the HTML shape below, so the importer needs nothing more. A key such as `DEMO-123` in
the title becomes the requirement id; otherwise the id is a slug and a re-import matches by the canonical link. The report
prints counts and HTTP status reasons only, never page text or the token.

## Fetching Jira issues

```
JIRA_TOKEN=<personal access token> python3 scripts/fetch-jira.py <base-url> <new-output-folder> [<issue-key>...] [--jql "<query>"] [--max N]
JIRA_TOKEN=<token> python3 scripts/fetch-jira.py <base-url> --discover [--jql "<query>"] [--max N]
```

Standard library only, GET requests only. `<base-url>` is the Jira Cloud site root (`https://example.atlassian.net`; the REST v3 API, so Data Center is not supported); https is required, http only for localhost. Auth is the same as for Confluence, from
`JIRA_TOKEN` and `JIRA_USER` (`--token-env`, `--user-env`). Name issues by key, or give a JQL query such as
`project = DEMO AND component = Bookings` (at most `--max`, default 500; the report says when it stopped there). Each issue
is saved as `<KEY>.md` in the markdown shape below: `id` is the key, `title` the summary, `source` the browse URL,
`version` the issue's `updated` time (so any edit to the issue reads as changed on re-import), then the description, converted from the v3 API's Atlassian Document Format to plain markdown-style text (headings, lists, code, links). The report prints counts and HTTP status reasons only, never issue text or the token.

Each file also carries `jira:` in the front matter, one line of JSON: `{"type":"Story","labels":[...],"components":[...],"priority":"High"}`
(the assignee is never written). On import the raw `jira:` block is kept on the requirement, and
`jira-mapping.yaml` (registry root) turns labels and components into the optional requirement fields `risk`, `data_class`
and `repo`:

```yaml
labels:     { my-label: { risk: high, data_class: personal } }
components: { my-component: { repo: my-repo } }
```

Nothing is built in: a missing or empty file maps nothing. Where several entries match, the highest `risk`
(low < medium < high < critical) wins and the first `data_class` and `repo` win. Labels and components with no entry are
not an error; the import review says how many there were ("N unmapped label or component names"). To write the mapping, run
`--discover`: it lists the labels, components and issue types in use among the issues the query finds (default: updated in
the last 30 days), with counts, and prints no page text. The handover carries a requirement's `risk` and `data_class`;
it writes them as `requirement_risk` / `requirement_data_class` in `handover.yaml` (see `pipeline-contract.md`), and S2's task spec prefers them over its own guess.

## The import folder is remembered

The folder you import from is remembered for that registry on this machine (in designc's own state.json, never in the registry),
so Suggest with the agent, Draft with the agent, landing proposals and `read_import_page` work in the next session without choosing it
again. Only the folder dialog sets it; a remembered folder that no longer exists is dropped and the next action asks for it.

## Images (mock-ups, screenshots, diagrams)

A page's images live beside it in `<stem>.assets/` (`DEMO-123.md` → `DEMO-123.assets/`; `12345.html` → `12345.assets/`): png,
jpeg, gif or webp files directly in that folder, at most 20 a page and 5 MB each; anything else there is ignored. Put your own
mock-ups there by hand, or let the fetch scripts do it:

- `fetch-confluence.py` saves the attachments the page body shows as images (`<ac:image>` of an attachment), not every attachment.
- `fetch-jira.py` saves the issue's image attachments and lists them under `## Images` at the end of the issue file.
- Both download only from the base url's host (the token is never sent anywhere else), skip a file over 5 MB, and print
  `images saved N, skipped M` with a reason per skipped image, never its content. `--no-images` turns it off. A skipped image
  does not change the exit code.

On import, the images' hashes join the page's version (`3` becomes `3+img-1a2b3c4d`), so a changed or added mock-up makes the
requirement *changed* even when the page text did not move, and the requirement file lists them as `images:`. The images are
not copied into the registry: like the page text, they stay in the folder you import from.

Agents read them with `read_import_page`: the page text, then up to six images as pictures (`image` names one to read alone).
Over ACP they arrive as MCP image content; the built-in agent sends them to the model as image parts (an Anthropic, Vertex or
OpenAI-compatible model that takes images; the `claude-code` provider is text only and says so). AG-UI tool results are text,
so there the images are named, not sent.

What an image may become, always as a card a person approves:

- a **test scenario** whose `source_image: {file, region}` names the image and the part of it the case comes from, instead of
  or beside a quoted `source` sentence. The image must be one of the page's; the mint is refused otherwise. A case with only an
  image must be structured (screen and steps from its ui spec): the second extraction (run b) matches it by image, screen and
  the set of controls its steps touch, since the region is free text. Controls only one run read off the image become a
  blocking question on that run's case, as a disagreement on a sentence does. With no spec for the screen, quote the sentence.
- an **acceptance criterion** with drafted `locators` (`name: {role, name}`, roles from the gate's closed list) for the controls the
  image shows, each case's `uses`, and `source_image` on a case taken from the image. Each used locator becomes an
  `expect(...).toBeVisible()` in the generated Playwright spec, so a criterion drafted from a mock-up is checked, not just commented.

The mock-up never becomes the build's baseline: the handover carries the scenarios, criteria and approved previews derived
from it, never the image.

## Sweeping new issues into the Work inbox

```
JIRA_TOKEN=<token> python3 scripts/sweep-jira.py <base-url> <registry-folder> [--jql "<query>"] [--max N]
```

GET only, same auth and https rule as `fetch-jira.py`. The default query is
`assignee = currentUser() AND (created >= -1d OR updated >= -1d) AND statusCategory != Done`; `--jql` replaces it. Each
issue becomes `inbox/<KEY>.yaml` (`id`, `title`, `jira:` type/labels/components/priority, `link:` (`<base>/browse/KEY`), `target: { jira: KEY }`, `swept`);
the description is never copied. An issue is skipped when a `work/` item already targets it, or `inbox/` or
`inbox/dismissed/` has its entry. The report is counts only. In the Work view, **Accept** opens New item with the Jira
target filled in (the work item is written by that human action, not by the sweep) and **Dismiss** moves the entry to
`inbox/dismissed/`, so a later sweep does not offer the issue again.

## Markdown (the converter contract)

```markdown
---
id: DEMO-1234            # optional; else a key like ABC-123 in the title or file name; else a slug of the title
title: Escalation status updates keep traveller edits
source: https://wiki.example/pages/12345    # the page URL
version: 7              # the page version; else a hash of the text, so any edit reads as a new version
---
# Escalation status updates keep traveller edits

Body text. Never copied into the registry.
```

## HTML (Confluence export)

`<title>` or the first `<h1>` is the title. `<link rel="canonical" href>` or `<meta name="source">` is the source.
`<meta name="confluence-page-version" content>` or `<meta name="version">` is the version.

## Rules

- A page with no title is listed as invalid with the reason; nothing is guessed.
- Two pages in one import with the same id: the first is imported, the other is listed as invalid.
- Re-import: same id and version is unchanged; a different version is changed and updated only when a person approves.
  A changed version blocks any bound business decision on that requirement until it is re-bound.

## Mapping to elements (agent)

An imported requirement is untraced until it lists elements. "Map to elements" (Requirements list, the flow line or the gate clause) opens a tick list of the model's elements, likely matches first (`renderer/map-suggest.js`: names from the requirement's title and, when the import folder is known, its page; no model call; nothing ticked in advance except what is mapped), and saves only the `elements` line of the requirement file when you press Apply. It needs neither an agent nor the import folder. "Suggest with the agent", the second button, asks Grill-me to read that one page (`read_import_page`, only from the import folder, which designc remembers per registry) and propose element names with `map_requirement`. Nothing changes without approving the card, and only the `elements` line of the requirement file is rewritten. The page text goes to the model the panel uses.
