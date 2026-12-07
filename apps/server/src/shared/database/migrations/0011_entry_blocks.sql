-- onesend D1 schema, version 11: a burst of failed entries blocks a network.
--
-- Version 4 refuses a network with too many failed entries in the last hour
-- until its count drops. A network that fails `entry_burst_misses` times
-- within `entry_burst_seconds` is now also blocked from entering any session
-- for `entry_block_seconds`, counted from the failure that completed the
-- burst. A request refused for a block is not looked up, so it is not counted
-- and does not lengthen the block. A row holds the same keyed hash of the
-- network as `entry_misses`, never the address; the daily retention sweep
-- deletes the blocks that have ended.

CREATE TABLE entry_blocks (
  ip_hash TEXT PRIMARY KEY,
  until   INTEGER NOT NULL
);

INSERT INTO settings (key, value, note) VALUES
  ('entry_burst_misses', '10', 'Failed attempts to enter a session (unknown code, wrong password or link) within entry_burst_seconds that block a network for entry_block_seconds.'),
  ('entry_burst_seconds', '600', 'The window, in seconds, in which entry_burst_misses failed entries block a network.'),
  ('entry_block_seconds', '3600', 'How long, in seconds, a blocked network may not enter any session. Counted from the failure that blocked it.');
