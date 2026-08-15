# N8n-workflows

A working space for building, testing, and executing [n8n](https://n8n.io) automation workflows, developed with Claude Code's help.

## Layout

- `scrapper/` — a lead-gen scraping workflow pair:
  - `main-workflow.json` — searches Google Maps for a query, extracts result URLs, visits each page, scrapes emails, dedupes/filters them, and appends results to a Google Sheet.
  - `runner.json` — driver workflow that loops over a pinned list of search queries and executes `main-workflow.json` once per query, with a wait between runs.

Each `.json` file is a direct n8n workflow export (Workflows → ... → Download), importable as-is via n8n's "Import from File" option.

## Commit conventions

- **Never add a `Co-Authored-By: Claude` (or similar) trailer to commits.** The user pushes their own work and does not want Claude listed as a co-author.
- **Never `git push` unless explicitly asked** in that turn.

## Handling credentials

n8n workflow exports only include a *reference* to a credential (its name/id in the user's n8n instance) unless you explicitly choose "Export with credentials" in n8n, which embeds the real decrypted secret values in the JSON. If a workflow file ever contains real API keys, OAuth tokens, or passwords instead of just a credential reference, it must **not** be committed — strip the credentials or re-export without them first.

`scripts/n8n-guard.js` automates checking for this — see [README.md](README.md#credential-guard) for usage. Before committing any new/updated workflow JSON, run `npm run check-secrets`.
