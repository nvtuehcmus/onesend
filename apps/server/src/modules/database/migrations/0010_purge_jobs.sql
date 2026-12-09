CREATE TABLE purge_jobs (
  key       TEXT PRIMARY KEY,
  job       TEXT NOT NULL,
  queued_at INTEGER NOT NULL
) WITHOUT ROWID;
