#!/usr/bin/env node
// Backfill legacy sync_users (and optional exported SYNC_KV key hashes) into passphrase_accounts.
//
// Usage:
//   # Print SQL for Cloudflare D1 (optionally appending KV-only key hashes):
//   node scripts/backfill-legacy-accounts.mjs [--kv-hashes kv-keys.txt] > migration.sql
//   npx wrangler d1 execute <DB_NAME> --remote --file=migration.sql
//
//   # Apply directly to a local SQLite database (supports --dry-run):
//   node scripts/backfill-legacy-accounts.mjs --db ./local.sqlite [--kv-hashes kv-keys.txt] [--dry-run]

import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

const SAFE_HEX_RE = /^[0-9a-f]{64}$/;
const OWNER_PREFIX_RE = /^(?:sync|histology|immunology|mayuan|anatomy):v1:([0-9a-f]{64})$/;
const SQL_PATH = new URL("./backfill-legacy-accounts.sql", import.meta.url);

export function parseKvHashes(rawText) {
  const trimmed = String(rawText || "").trim();
  if (!trimmed) return [];
  let items = [];
  if (trimmed.startsWith("[")) {
    const parsed = JSON.parse(trimmed);
    if (!Array.isArray(parsed)) {
      throw new Error("Expected JSON array for --kv-hashes");
    }
    items = parsed.map(entry => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object" && typeof entry.name === "string") return entry.name;
      return "";
    });
  } else {
    items = trimmed.split(/\r?\n/);
  }
  const hashes = new Set();
  for (const item of items) {
    const s = String(item || "").trim().toLowerCase();
    if (!s || s.startsWith("#")) continue;
    const match = OWNER_PREFIX_RE.exec(s);
    if (match) {
      hashes.add(match[1]);
    } else if (SAFE_HEX_RE.test(s)) {
      hashes.add(s);
    }
  }
  return Array.from(hashes).sort();
}

export function buildKvBackfillSql(hashes, nowMs = Date.now()) {
  const ts = Math.floor(Number(nowMs) || Date.now());
  const valid = hashes.filter(h => SAFE_HEX_RE.test(h));
  if (!valid.length) return "";
  const lines = [
    "-- Backfill exported legacy SYNC_KV hashes into passphrase_accounts",
  ];
  for (const hash of valid) {
    const label = `历史KV用户 ${hash.slice(0, 8)}`;
    const hint = `legacy:${hash.slice(0, 6)}`;
    lines.push(
      `INSERT OR IGNORE INTO passphrase_accounts (key_hash, label, key_hint, status, is_admin, sync_enabled, ai_enabled, ai_daily_limit, ai_requests_total, ai_tokens_total, sync_pushes_total, last_seen_at, last_ai_at, last_sync_at, created_at, updated_at) VALUES ('${hash}', '${label}', '${hint}', 'active', 0, 1, 0, NULL, 0, 0, 0, 0, 0, 0, ${ts}, ${ts});`
    );
  }
  return lines.join("\n") + "\n";
}

function parseArgs(argv) {
  const args = { db: "", kvHashes: "", dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--db" && argv[i + 1]) {
      args.db = argv[++i];
    } else if (a === "--kv-hashes" && argv[i + 1]) {
      args.kvHashes = argv[++i];
    } else if (a === "--dry-run") {
      args.dryRun = true;
    } else if (a === "-h" || a === "--help") {
      console.log(
        "Usage: node scripts/backfill-legacy-accounts.mjs [--db <sqlite-file>] [--kv-hashes <file>] [--dry-run]"
      );
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${a}`);
    }
  }
  return args;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const baseSql = readFileSync(SQL_PATH, "utf8");
  const kvHashes = args.kvHashes ? parseKvHashes(readFileSync(args.kvHashes, "utf8")) : [];
  const kvSql = buildKvBackfillSql(kvHashes);
  const fullSql = kvSql ? `${baseSql.trimEnd()}\n\n${kvSql}` : baseSql;

  if (!args.db) {
    process.stdout.write(fullSql);
    return;
  }

  const sql = new DatabaseSync(args.db);
  try {
    const before = sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts").get().n;
    if (args.dryRun) {
      sql.exec("BEGIN");
      sql.exec(fullSql);
      const after = sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts").get().n;
      sql.exec("ROLLBACK");
      console.log(`DRY RUN: would insert ${after - before} legacy passphrase_accounts rows (existing: ${before}).`);
    } else {
      sql.exec("BEGIN");
      try {
        sql.exec(fullSql);
        sql.exec("COMMIT");
      } catch (err) {
        sql.exec("ROLLBACK");
        throw err;
      }
      const after = sql.prepare("SELECT COUNT(*) AS n FROM passphrase_accounts").get().n;
      console.log(`OK: inserted ${after - before} legacy passphrase_accounts rows (total: ${after}).`);
    }
  } finally {
    sql.close();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main();
}
