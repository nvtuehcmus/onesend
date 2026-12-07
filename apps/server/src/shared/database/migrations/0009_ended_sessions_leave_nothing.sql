-- onesend D1 schema, version 9: an ended session leaves nothing behind.
--
-- A session's directory row used to stay for 30 days after its purge
-- (`directory_retention_days`). From 04/12/2026 the row is deleted as soon as
-- the purge is complete, whether the owner destroyed the session or it ran
-- out, and the rows kept so far go now. The setting stays in the table, so
-- that an older version still finds it, but nothing reads it any more.
--
-- The rows were also what counted the sessions one network created in a day
-- (`max_sessions_per_ip_per_day`). That count moves to `session_starts`,
-- which holds a keyed hash of the network and a time, nothing about the
-- session itself, and is deleted by the daily retention sweep after a day.

CREATE TABLE session_starts (
  ip_hash TEXT NOT NULL,
  at      INTEGER NOT NULL
);

CREATE INDEX session_starts_by_network ON session_starts (ip_hash, at);

-- The last day's sessions still count.
INSERT INTO session_starts (ip_hash, at)
  SELECT creator_ip_hash, created_at FROM sessions
   WHERE created_at >= (CAST(strftime('%s', 'now') AS INTEGER) - 86400) * 1000;

DELETE FROM sessions WHERE purged_at IS NOT NULL;
