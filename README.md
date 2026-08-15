# N8n-workflows

A workspace for building, testing, and running [n8n](https://n8n.io) automation workflows.

## Contents

- `scrapper/` — a Google Maps lead-scraping workflow pair (`main-workflow.json` scrapes emails from search results and saves them to a Google Sheet; `runner.json` drives it across a list of search queries).

Each `.json` file is a raw n8n workflow export and can be imported directly into an n8n instance via **Import from File**.

## Note on credentials

These files should only ever contain *references* to n8n credentials (a name/id resolved against your own n8n instance), never real API keys or tokens. If you export a workflow "with credentials," strip the secrets before committing.

## Credential guard

`scripts/n8n-guard.js` scans every n8n workflow JSON file in the repo for embedded secrets (unexpected data inside a `credentials` block, hardcoded API keys/tokens/passwords, AWS keys, JWTs, PEM blocks) and can strip them out.

```bash
# check only — exits 1 if anything is found (safe to wire into a pre-commit hook or CI)
npm run check-secrets

# see what would be redacted, without touching files
npm run clean-secrets

# actually redact in place (writes a *.json.bak backup of each changed file first)
node scripts/n8n-guard.js clean --write
```

To use it as a plain CLI command instead of `npm run ...`, run `npm link` once in this folder — that adds an `n8n-guard` command to your PATH (`n8n-guard check`, `n8n-guard clean --write`). `npm unlink -g n8n-workflows` removes it again.
