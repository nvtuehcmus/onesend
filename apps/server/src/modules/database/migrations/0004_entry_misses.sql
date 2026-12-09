CREATE TABLE entry_misses (
  ip_hash TEXT NOT NULL,
  at      INTEGER NOT NULL
);

CREATE INDEX entry_misses_by_network ON entry_misses (ip_hash, at);

INSERT INTO settings (key, value, note) VALUES
  ('max_entry_misses_per_ip_per_hour', '30', 'Failed attempts to enter a session (unknown code, wrong password or link) one network may make in an hour before entering is refused for it. Keeps guessing the codes of open sessions slow.');
