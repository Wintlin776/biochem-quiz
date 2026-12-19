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
