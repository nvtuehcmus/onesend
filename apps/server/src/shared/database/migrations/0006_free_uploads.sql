-- onesend D1 schema, version 6: a daily ceiling on what free sessions upload.
--
-- Uploads are what the service pays for: every stored chunk is a write to the
-- blob store and then a day of storage. Sessions created without a key share a
-- daily allowance: all of them together may upload at most
-- `max_free_upload_bytes_per_day` in a UTC day, and one network at most
-- `max_free_upload_bytes_per_network_per_day` of it, so that a single source
-- cannot use it up for everyone. When either is reached, free sessions take no
-- new files until the next UTC day; text still works, and sessions created
-- with a key are not counted. A file counts by the space it reserves when it
-- is declared, so deleting it later does not give the allowance back.
--
-- The rows hold a keyed hash of the network, never the address, and are
-- deleted by the daily retention sweep.

CREATE TABLE free_uploads (
  day   INTEGER NOT NULL, -- days since 1970-01-01, UTC
  scope TEXT    NOT NULL, -- '*' for all free sessions, else the network's keyed hash
  bytes INTEGER NOT NULL,
  PRIMARY KEY (day, scope)
) WITHOUT ROWID;

INSERT INTO settings (key, value, note) VALUES
  ('max_free_upload_bytes_per_day', '1099511627776', 'Bytes all sessions without a key may upload together in a UTC day (1 TiB). When reached, they take no new files until the next day. Caps what the free plan can cost.'),
  ('max_free_upload_bytes_per_network_per_day', '21474836480', 'Bytes sessions without a key may take from one network in a UTC day (20 GiB), so that one source cannot use up the daily allowance for everyone.');
