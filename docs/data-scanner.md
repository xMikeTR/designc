# Data scanner: using it at work

The data scanner reads the data model in your codebase (dbt models, sources, seeds, snapshots, Snowflake procedures) into the Code map. It never runs dbt and never connects to a warehouse. This guide is for a Windows machine with a monorepo that holds a dbt project for Snowflake and a C# API that calls Snowflake procedures.

## Quick start (monorepo, Windows)

1. Open the design folder in designc and set the codebase to the **monorepo root** (the folder that holds both the API and the dbt project). Paths on Windows (`C:\work\repo`, backslashes) are fine; designc writes forward slashes into `designc.json`.
2. Press **Extract the as-built map**. With **Automatic** (the default) designc finds every `dbt_project.yml` anywhere under the root, so dbt in a subfolder needs nothing more.
3. Open the **Data** level on the Code map. Nodes are grouped by schema (and by dbt project when there are several).
4. The C# API shows up as linked to a procedure when a string passes its name (`"CALL ops.refresh_order_totals(?)"`, or `"ops.refresh_order_totals"`). Select the procedure: **Called from code** lists the caller.

If the monorepo has several unrelated folders, limit the search: **Help, Open settings, Data scanner, Folders** (one per line, for example `analytics/dbt`).

## Choosing a reader

All choices are in **Settings, Data scanner**. Nothing needs a hand-edited file.

| Reader | Use it when | What it reads |
|---|---|---|
| Automatic | Almost always | `dbt-files` if a `dbt_project.yml` exists; else `sql-ddl` if `.sql` files with `CREATE TABLE/VIEW/PROCEDURE` exist; else nothing. It never picks the manifest. |
| dbt project files (`dbt-files`) | A dbt project is in the repo | The project's own files, no dbt install needed. |
| dbt manifest (`dbt-manifest`) | You want dbt's own resolved view (macros, dynamic refs, default schemas) | Only the `manifest.json` you pick with **Choose manifest**. Never `target/manifest.json` by itself. |
| SQL files (`sql-ddl`) | No dbt, just folders of `.sql` | `CREATE [OR REPLACE] [TRANSIENT/TEMPORARY] TABLE`, `VIEW`, `[SECURE] PROCEDURE` in Snowflake syntax, `$$` bodies included. |
| Off | You do not want a data model | Nothing. |

### What each reads

- **dbt-files:** `ref()` and `source()` lineage in SQL and Python models, property files (columns, types, descriptions, tests as constraints, contracts, versions), `materialized` and `schema` from `config()`, then the property file, then `dbt_project.yml`. Procedures from `CREATE PROCEDURE` in `.sql` and macro files. `dbt_packages/`, `target/` and `logs/` are skipped.
- **dbt-manifest:** nodes, sources, columns, constraints, tests and `depends_on` from the manifest, schema versions v10 to v12 (an unknown version is still tried and noted). Nodes of other packages and disabled nodes are skipped. A manifest has no procedures, so there are none from it; use `dbt-files` when procedures matter.
- **sql-ddl:** tables with columns and `NOT NULL`, `UNIQUE`, `PRIMARY KEY`, `REFERENCES`; views and procedures with edges to the tables they name after `FROM`, `JOIN`, `INSERT`, `UPDATE`, `MERGE`, `CALL`. A name that fits exactly one object makes an edge.

### When dbt-files and dbt-manifest disagree

For the same project they give the same nodes, kinds and edges, with these allowed differences: procedures exist only from files; the manifest also resolves dynamic refs that files cannot (files list them as unresolved); a schema that only dbt can compute appears only in the manifest.

## Getting a manifest (no warehouse needed)

In the dbt project folder run:

```
dbt parse
```

It writes `target/manifest.json` without connecting to Snowflake. (It does need dbt installed and the profile file present; a dummy profile is enough.) Then in settings choose **dbt manifest** and press **Choose manifest** to pick the file. Inside the codebase the path is saved relative to it. Re-run `dbt parse` and Extract after the models change: designc never regenerates it.

## The Unresolved list

Anything the scanner could not read is listed under `data.unresolved` with the file, line and why; the Data level side panel shows the count. Nothing is guessed. Typical reasons:

| Message contains | Meaning | What to do |
|---|---|---|
| `the target is not a ref() or source() call` | `ref(var)` cannot be known without running dbt | Use the manifest reader, or ignore |
| `matches 2 objects ... no edge` | A bare table name fits more than one schema | Qualify the name in the SQL (`core.orders`) |
| `built with a template` | `{{ }}` in an object name in plain SQL | Use dbt, or accept the gap |
| `could not be read` / `not valid JSON` | Wrong manifest path or a damaged file | Pick the file again |
| `may be incomplete` | A manifest version outside v10 to v12 | Read as v12; check the result |
| bad YAML or SQL | One file failed | The rest of the scan is unaffected |

## What a change shows

With a change open, **Touches** on a data node writes it into the unit's landing. Everything downstream in the data model becomes affected (faint dotted outline). A touched or affected procedure also marks the code that calls it as affected on the Containers and Components levels.

## Troubleshooting

- **No Data button:** the scanner found nothing. Check that `dbt_project.yml` is under the codebase root (or `.sql` files with `CREATE`), and that **Folders** is not too narrow. Reader **Off** hides it.
- **Manifest chosen but empty map:** open the Unresolved list; the first row names the problem (path, JSON, version). The manifest is read only when it is chosen; `target/manifest.json` is never picked for you.
- **A model is missing:** it may belong to another package (skipped in the manifest reader) or be disabled in the manifest.
- **The API does not link to a procedure:** the string must contain `CALL ops.proc` or a schema-qualified name; a bare word never links. Test files are skipped.
- **Large warehouse:** past 150 nodes the biggest groups collapse into one box with a count; click a group to open it.
- **Windows paths:** both `\` and `/` work in settings and in `designc.json`; paths in the output always use `/`.

## A data repo owned by another team (data source reference)

When the dbt or SQL files live in a repo you do not own, add it under **Set up, Read-only references, Add a data source** (`designc.json` `references: {warehouse: {kind: "data", path: "../data-platform", data: {adapter, roots}}}`).

- **Extract warehouse code map** (Code map sidebar, References) runs only this data scanner on that folder. App code in the same repo (.NET, JS) is never read, so a repo that mixes app code and data engineering code works, and so does a folder of loose `.sql` files.
- `data` has the same shape as the codebase setting: `adapter` (`auto`, `dbt-files`, `sql-ddl`, `off`) and `roots` (folders inside it, "Only these folders" in Set up; empty means the whole folder). The default is automatic.
- Choose the folder that holds `dbt_project.yml`. If you choose its `models` folder by mistake, Extract says so and names the parent folder to choose; it reads nothing outside the folder you chose.
- With no dbt project and no `.sql` file that has CREATE TABLE, VIEW or PROCEDURE, Extract says so plainly and reads nothing.
- The Data tab then shows these tables beside the codebase's, grouped as `<key> (read-only) · <schema>`; it appears even when the codebase has no map. A table from a data source cannot be touched by a work unit, and blast radius and impact stay on the codebase. The source's nodes are never written to `asbuilt/facts.json`: they live in `asbuilt/facts-<key>.json`.
- Agents read it with `get_code_map {reference: "warehouse"}` (`match` and `section` work; a long answer says what it left out). A legacy reference never shows tables.
- Not done: linking code in this repo to a table of the data source.
