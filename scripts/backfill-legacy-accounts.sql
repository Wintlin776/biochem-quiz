-- Idempotent migration: backfill existing unmanaged sync_users key hashes into passphrase_accounts.
-- Run against Cloudflare D1 before disabling ALLOW_LEGACY_UNMANAGED_SYNC in production:
--   npx wrangler d1 execute <DB_NAME> --remote --file=scripts/backfill-legacy-accounts.sql
--
-- Existing rows in passphrase_accounts (active, pending, disabled, or admin) are preserved untouched.
-- Newly imported rows are granted status='active', sync_enabled=1, ai_enabled=0.

INSERT OR IGNORE INTO passphrase_accounts (
  key_hash,
  label,
  key_hint,
  status,
  is_admin,
  sync_enabled,
  ai_enabled,
  ai_daily_limit,
  ai_requests_total,
  ai_tokens_total,
  sync_pushes_total,
  last_seen_at,
  last_ai_at,
  last_sync_at,
  created_at,
  updated_at
)
SELECT
  key_hash,
  '历史同步用户 ' || substr(key_hash, 1, 8) AS label,
  'legacy:' || substr(key_hash, 1, 6) AS key_hint,
  'active' AS status,
  0 AS is_admin,
  1 AS sync_enabled,
  0 AS ai_enabled,
  NULL AS ai_daily_limit,
  0 AS ai_requests_total,
  0 AS ai_tokens_total,
  0 AS sync_pushes_total,
  MAX(rev) AS last_seen_at,
  0 AS last_ai_at,
  MAX(rev) AS last_sync_at,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000 AS created_at,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000 AS updated_at
FROM (
  SELECT
    substr(owner, instr(owner, ':v1:') + 4) AS key_hash,
    rev
  FROM sync_users
  WHERE (
    owner LIKE 'sync:v1:%'
    OR owner LIKE 'histology:v1:%'
    OR owner LIKE 'immunology:v1:%'
    OR owner LIKE 'mayuan:v1:%'
    OR owner LIKE 'anatomy:v1:%'
  )
)
WHERE length(key_hash) = 64
  AND key_hash NOT GLOB '*[^0-9a-f]*'
GROUP BY key_hash;
