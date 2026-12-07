-- onesend D1 schema, version 1.
-- D1 holds configuration and operational records only. It never holds a key,
-- a password-derived value, a file name or file content.

-- What a session may use. The numbers are copied into a session when it is
-- created, so editing a plan never changes a session that is already running.
CREATE TABLE plans (
  id                TEXT PRIMARY KEY,
  name              TEXT NOT NULL,
  ttl_seconds       INTEGER NOT NULL,
  max_session_bytes INTEGER NOT NULL,
  max_file_bytes    INTEGER NOT NULL,
  max_files         INTEGER NOT NULL,
  max_devices       INTEGER NOT NULL,
  max_downloads     INTEGER NOT NULL
);

INSERT INTO plans (id, name, ttl_seconds, max_session_bytes, max_file_bytes, max_files, max_devices, max_downloads)
VALUES ('free', 'Free', 86400, 2147483648, 2147483648, 200, 5, 20);

-- Every number the service enforces that is not part of a plan. Values are JSON.
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  note  TEXT NOT NULL
);

INSERT INTO settings (key, value, note) VALUES
  ('default_plan', '"free"', 'Plan given to a new session.'),
  ('grant_ttl_seconds', '600', 'How long an upload grant is valid.'),
  ('purge_settle_seconds', '300', 'Extra wait after the last grant could expire, before a destroyed session is checked one last time and recorded as purged.'),
  ('lockout_steps', '[{"failures":5,"seconds":60},{"failures":10,"seconds":900}]', 'Wrong passwords or links in a row, and how long new attempts are refused afterwards.'),
  ('lockout_hard_failures', '20', 'Wrong attempts in total after which entry stays closed until the owner reopens it.'),
  ('max_sessions_per_ip_per_day', '50', 'Sessions one client address may create in 24 hours.'),
  ('sweep_grace_seconds', '120', 'How long after expiry the 5-minute sweep waits before it nudges a session.'),
  ('sweep_batch', '15', 'Sessions one sweep run handles. Each costs up to three subrequests; the default fits the 50 a Workers Free invocation gets.'),
  ('orphan_grace_seconds', '3600', 'The hourly sweep never deletes a blob younger than this.'),
  ('orphan_scan_pages', '4', 'Listing pages (100 sessions each) the hourly sweep reads per run. It continues where it stopped.'),
  ('orphan_breaker', '15', 'If one hourly run finds more orphaned sessions than this, it deletes nothing and reports.'),
  ('directory_retention_days', '30', 'How long a purged session stays in the directory.'),
  ('report_retention_days', '180', 'How long a closed abuse report is kept.'),
  ('run_log_retention_days', '30', 'How long sweep run records are kept.');

-- One row per session: the directory the sweeps read. A row is inserted before
-- the session accepts any data, so a blob without a live row is an orphan.
CREATE TABLE sessions (
  uid             TEXT PRIMARY KEY,
  code            TEXT NOT NULL,
  plan_id         TEXT NOT NULL,
  created_at      INTEGER NOT NULL,
  expires_at      INTEGER NOT NULL,
  purged_at       INTEGER,
  purged_objects  INTEGER,
  creator_ip_hash TEXT NOT NULL
);

-- At most one live session per code. This index is the code allocator.
CREATE UNIQUE INDEX sessions_live_code ON sessions (code) WHERE purged_at IS NULL;
CREATE INDEX sessions_due ON sessions (expires_at) WHERE purged_at IS NULL;
CREATE INDEX sessions_purged ON sessions (purged_at) WHERE purged_at IS NOT NULL;
CREATE INDEX sessions_creator ON sessions (creator_ip_hash, created_at);

CREATE TABLE abuse_reports (
  id               TEXT PRIMARY KEY,
  code             TEXT NOT NULL,
  session_uid      TEXT,
  reason           TEXT NOT NULL,
  details          TEXT NOT NULL,
  contact          TEXT NOT NULL,
  -- 1 when the reporter proved they could enter the session.
  verified         INTEGER NOT NULL,
  reporter_ip_hash TEXT NOT NULL,
  status           TEXT NOT NULL DEFAULT 'open',
  created_at       INTEGER NOT NULL,
  closed_at        INTEGER
);

CREATE INDEX abuse_reports_status ON abuse_reports (status, created_at);

-- One row per sweep run, kept because the platform only shows the last 100
-- scheduled invocations.
CREATE TABLE retention_runs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  job         TEXT NOT NULL,
  started_at  INTEGER NOT NULL,
  finished_at INTEGER NOT NULL,
  checked     INTEGER NOT NULL,
  acted       INTEGER NOT NULL,
  errors      INTEGER NOT NULL,
  note        TEXT NOT NULL
);

CREATE INDEX retention_runs_started ON retention_runs (started_at);

-- Where a sweep stopped, so the next run continues from there.
CREATE TABLE sweep_state (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
