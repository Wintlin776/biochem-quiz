CREATE TABLE IF NOT EXISTS sync_users (
  owner TEXT PRIMARY KEY,
  rev INTEGER NOT NULL,
  epoch INTEGER NOT NULL,
  meta TEXT NOT NULL,
  token TEXT NOT NULL,
  record_count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sync_records (
  owner TEXT NOT NULL,
  qid TEXT NOT NULL,
  rev INTEGER NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY (owner, qid)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS sync_changes ON sync_records(owner, rev);
CREATE TABLE IF NOT EXISTS rate_limits (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_limits_expires ON rate_limits(expires_at);
CREATE TABLE IF NOT EXISTS passphrase_accounts (
  key_hash TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  key_hint TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  is_admin INTEGER NOT NULL DEFAULT 0,
  sync_enabled INTEGER NOT NULL DEFAULT 0,
  ai_enabled INTEGER NOT NULL DEFAULT 0,
  ai_daily_limit INTEGER,
  ai_requests_total INTEGER NOT NULL DEFAULT 0,
  ai_tokens_total INTEGER NOT NULL DEFAULT 0,
  sync_pushes_total INTEGER NOT NULL DEFAULT 0,
  last_seen_at INTEGER NOT NULL DEFAULT 0,
  last_ai_at INTEGER NOT NULL DEFAULT 0,
  last_sync_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS passphrase_accounts_status ON passphrase_accounts(status, created_at);
CREATE TABLE IF NOT EXISTS activity_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key_hash TEXT NOT NULL,
  action TEXT NOT NULL,
  course TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '{}',
  ip_hash TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_logs_time ON activity_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS activity_logs_key ON activity_logs(key_hash, created_at DESC);
CREATE INDEX IF NOT EXISTS activity_logs_action ON activity_logs(action, created_at DESC);
CREATE TABLE IF NOT EXISTS course_reactions (
  course TEXT PRIMARY KEY,
  thumbs_down INTEGER NOT NULL DEFAULT 0,
  poop INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS user_reactions (
  key_hash TEXT NOT NULL,
  course TEXT NOT NULL,
  thumbs_down INTEGER NOT NULL DEFAULT 0,
  poop INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key_hash, course)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS ai_interactions (
  interaction_id TEXT PRIMARY KEY,
  key_hash TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ai_interactions_created ON ai_interactions(created_at);
CREATE TABLE IF NOT EXISTS course_site_status (
  course TEXT PRIMARY KEY,
  is_open INTEGER NOT NULL DEFAULT 1,
  maintenance_message TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS admin_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS admin_notices_active ON admin_notices(is_active, updated_at DESC);

-- Community corrections
CREATE TABLE IF NOT EXISTS correction_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    threshold INTEGER NOT NULL CHECK(threshold > 0)
  );
CREATE TABLE IF NOT EXISTS correction_votes (
    course TEXT NOT NULL, question TEXT NOT NULL, chapter INTEGER NOT NULL,
    key_hash TEXT NOT NULL, reason TEXT NOT NULL, created_at INTEGER NOT NULL,
    resolved INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(course, question, key_hash)
  ) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS correction_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    course TEXT NOT NULL, question TEXT NOT NULL, key_hash TEXT NOT NULL,
    content TEXT NOT NULL, created_at INTEGER NOT NULL
  );
CREATE INDEX IF NOT EXISTS correction_thread
    ON correction_comments(course, question, id);
