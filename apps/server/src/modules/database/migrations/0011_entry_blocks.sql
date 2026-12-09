CREATE TABLE entry_blocks (
  ip_hash TEXT PRIMARY KEY,
  until   INTEGER NOT NULL
);

INSERT INTO settings (key, value, note) VALUES
  ('entry_burst_misses', '10', 'Failed attempts to enter a session (unknown code, wrong password or link) within entry_burst_seconds that block a network for entry_block_seconds.'),
  ('entry_burst_seconds', '600', 'The window, in seconds, in which entry_burst_misses failed entries block a network.'),
  ('entry_block_seconds', '3600', 'How long, in seconds, a blocked network may not enter any session. Counted from the failure that blocked it.');
