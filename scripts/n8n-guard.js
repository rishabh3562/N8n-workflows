#!/usr/bin/env node
'use strict';

// Scans n8n workflow JSON exports for accidentally-embedded credentials
// (as opposed to safe credential *references*), and can strip them out.
//
// Usage:
//   node scripts/n8n-guard.js check [path...]        exit 1 if anything found
//   node scripts/n8n-guard.js clean [path...]        dry-run, prints what would change
//   node scripts/n8n-guard.js clean --write [path...] actually rewrites the files
//
// Defaults to scanning every *.json file in the repo (skipping .git/node_modules).

const fs = require('fs');
const path = require('path');

const IGNORE_DIRS = new Set(['.git', 'node_modules', '.claude']);

// Fields n8n itself writes into a `credentials.<type>` block when it's just
// a *reference* to a credential stored in your n8n instance. Anything else
// showing up in that block means real secret data got embedded in the export.
const SAFE_CREDENTIAL_FIELDS = new Set([
  'id', 'name', '__rl', 'mode', 'value', 'cachedResultName', 'cachedResultUrl',
]);

const SECRET_KEY_PATTERN =
  /(api[_-]?key|apikey|secret|token|password|passwd|private[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|authorization|bearer)/i;

const VALUE_PATTERNS = [
  { name: 'AWS access key', re: /AKIA[0-9A-Z]{16}/ },
  { name: 'Bearer token', re: /Bearer\s+[A-Za-z0-9\-_.=]{20,}/ },
  { name: 'JWT-looking string', re: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'PEM private key block', re: /-----BEGIN (RSA |EC |)PRIVATE KEY-----/ },
];

function findJsonFiles(dir) {
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findJsonFiles(full));
    } else if (entry.isFile() && entry.name.endsWith('.json')) {
      results.push(full);
    }
  }
  return results;
}

function resolveTargets(args) {
  const targets = args.length ? args : ['.'];
  const files = [];
  for (const t of targets) {
    const stat = fs.existsSync(t) && fs.statSync(t);
    if (!stat) continue;
    if (stat.isDirectory()) files.push(...findJsonFiles(t));
    else if (t.endsWith('.json')) files.push(t);
  }
  return [...new Set(files)];
}

// Walks the parsed JSON tree. `inCredentialBlock` is true for the object
// directly under a `credentials.<credType>` key (e.g. `credentials.googleSheetsOAuth2Api`).
function walk(node, keyPath, inCredentialBlock, findings, mutate) {
  if (Array.isArray(node)) {
    node.forEach((v, i) => walk(v, `${keyPath}[${i}]`, false, findings, mutate));
    return;
  }
  if (node && typeof node === 'object') {
    for (const key of Object.keys(node)) {
      const value = node[key];
      const childPath = keyPath ? `${keyPath}.${key}` : key;

      if (inCredentialBlock && !SAFE_CREDENTIAL_FIELDS.has(key)) {
        findings.push({
          path: childPath,
          severity: 'HIGH',
          reason: `unexpected field "${key}" inside a credentials block (real secret data, not just a reference)`,
        });
        if (mutate) delete node[key];
        continue;
      }

      if (typeof value === 'string') {
        if (SECRET_KEY_PATTERN.test(key) && value.length > 0) {
          findings.push({ path: childPath, severity: 'HIGH', reason: `key name "${key}" looks credential-like` });
          if (mutate) node[key] = '[REDACTED_BY_n8n-guard]';
          continue;
        }
        for (const p of VALUE_PATTERNS) {
          if (p.re.test(value)) {
            findings.push({ path: childPath, severity: 'HIGH', reason: `value matches ${p.name}` });
            if (mutate) node[key] = '[REDACTED_BY_n8n-guard]';
            break;
          }
        }
        continue;
      }

      const nextInCredentialBlock = key === 'credentials' && value && typeof value === 'object';
      if (nextInCredentialBlock) {
        // `credentials` itself maps credType -> block; recurse one level to mark the blocks.
        for (const credType of Object.keys(value)) {
          walk(value[credType], `${childPath}.${credType}`, true, findings, mutate);
        }
      } else {
        walk(value, childPath, false, findings, mutate);
      }
    }
  }
}

// Only scan files that actually look like n8n workflow exports, so
// package.json / tsconfig.json / etc. lying around the repo aren't swept in.
function looksLikeN8nWorkflow(data) {
  return data && typeof data === 'object' && Array.isArray(data.nodes) && typeof data.connections === 'object';
}

function scanFile(file, mutate) {
  const raw = fs.readFileSync(file, 'utf8');
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    return { file, findings: [], parseError: true };
  }
  if (!looksLikeN8nWorkflow(data)) {
    return { file, findings: [], skipped: true };
  }
  const findings = [];
  walk(data, '', false, findings, mutate);
  return { file, findings, data, raw };
}

function printReport(results) {
  let total = 0;
  for (const r of results) {
    if (r.parseError) continue;
    if (!r.findings.length) continue;
    total += r.findings.length;
    console.log(`\n${r.file}`);
    for (const f of r.findings) {
      console.log(`  [${f.severity}] ${f.path} — ${f.reason}`);
    }
  }
  return total;
}

function cmdCheck(args) {
  const files = resolveTargets(args);
  const results = files.map((f) => scanFile(f, false));
  const total = printReport(results);
  if (total === 0) {
    console.log(`n8n-guard: checked ${files.length} file(s), no embedded credentials found.`);
    process.exit(0);
  }
  console.log(`\nn8n-guard: found ${total} issue(s) across ${results.filter((r) => r.findings.length).length} file(s). Run "clean" to fix, or --write to apply.`);
  process.exit(1);
}

function cmdClean(args) {
  const write = args.includes('--write');
  const targets = args.filter((a) => a !== '--write');
  const files = resolveTargets(targets);
  const results = files.map((f) => scanFile(f, true));
  const total = printReport(results);

  if (total === 0) {
    console.log(`n8n-guard: checked ${files.length} file(s), nothing to clean.`);
    return;
  }

  if (!write) {
    console.log(`\nn8n-guard: dry run — ${total} issue(s) would be redacted. Re-run with --write to apply (a .bak backup is made for each changed file).`);
    return;
  }

  for (const r of results) {
    if (!r.findings.length) continue;
    fs.writeFileSync(`${r.file}.bak`, r.raw);
    fs.writeFileSync(r.file, JSON.stringify(r.data, null, 2) + '\n');
    console.log(`cleaned: ${r.file} (backup at ${r.file}.bak)`);
  }
}

function main() {
  const [, , cmd, ...rest] = process.argv;
  if (cmd === 'check') return cmdCheck(rest);
  if (cmd === 'clean') return cmdClean(rest);
  console.log('Usage: n8n-guard <check|clean> [--write] [path...]');
  process.exit(cmd ? 1 : 0);
}

main();
