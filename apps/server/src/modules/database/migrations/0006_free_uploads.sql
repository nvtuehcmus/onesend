CREATE TABLE free_uploads (
  day   INTEGER NOT NULL,
  scope TEXT    NOT NULL,
  bytes INTEGER NOT NULL,
  PRIMARY KEY (day, scope)
) WITHOUT ROWID;

INSERT INTO settings (key, value, note) VALUES
  ('max_free_upload_bytes_per_day', '1099511627776', 'Bytes all sessions without a key may upload together in a UTC day (1 TiB). When reached, they take no new files until the next day. Caps what the free plan can cost.'),
  ('max_free_upload_bytes_per_network_per_day', '21474836480', 'Bytes sessions without a key may take from one network in a UTC day (20 GiB), so that one source cannot use up the daily allowance for everyone.');
