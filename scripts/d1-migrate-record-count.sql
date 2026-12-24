-- Migration for existing production Cloudflare D1 databases.
-- 1) Add sync_users.record_count (run once; skip this statement if the column already exists):
ALTER TABLE sync_users ADD COLUMN record_count INTEGER NOT NULL DEFAULT 0;

-- 2) Idempotent composite index for action-filtered activity log queries:
CREATE INDEX IF NOT EXISTS activity_logs_action ON activity_logs(action, created_at DESC);

-- 3) Idempotent backfill of exact per-owner record counts (safe to re-run at any time):
UPDATE sync_users
SET record_count = (
  SELECT COUNT(*) FROM sync_records WHERE sync_records.owner = sync_users.owner
);
