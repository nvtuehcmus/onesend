CREATE TABLE session_starts (
  ip_hash TEXT NOT NULL,
  at      INTEGER NOT NULL
);

CREATE INDEX session_starts_by_network ON session_starts (ip_hash, at);

INSERT INTO session_starts (ip_hash, at)
  SELECT creator_ip_hash, created_at FROM sessions
   WHERE created_at >= (CAST(strftime('%s', 'now') AS INTEGER) - 86400) * 1000;

DELETE FROM sessions WHERE purged_at IS NOT NULL;
