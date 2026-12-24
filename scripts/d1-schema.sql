CREATE TABLE IF NOT EXISTS sync_users (
  owner TEXT PRIMARY KEY,
  rev INTEGER NOT NULL,
  epoch INTEGER NOT NULL,
  meta TEXT NOT NULL,
  token TEXT NOT NULL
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
CREATE TABLE IF NOT EXISTS question_errata (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course TEXT NOT NULL,
  chapter TEXT NOT NULL DEFAULT '',
  question_id TEXT NOT NULL,
  question_num TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  stem_excerpt TEXT NOT NULL DEFAULT '',
  reporter_key_hash TEXT NOT NULL DEFAULT '',
  ip_hash TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open',
  resolution_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS question_errata_status_time ON question_errata(status, created_at DESC);
CREATE INDEX IF NOT EXISTS question_errata_course_status ON question_errata(course, status, created_at DESC);
