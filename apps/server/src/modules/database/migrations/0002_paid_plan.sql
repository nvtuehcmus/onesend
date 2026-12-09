ALTER TABLE plans ADD COLUMN pass_devices INTEGER;
ALTER TABLE plans ADD COLUMN pass_storage_bytes INTEGER;

INSERT INTO plans (id, name, ttl_seconds, max_session_bytes, max_file_bytes, max_files,
                   max_devices, max_downloads, pass_devices, pass_storage_bytes)
VALUES ('plus', 'Plus', 86400, 107374182400, 107374182400, 2000, 20, 500, 3, 107374182400);

CREATE TABLE offers (
  id        TEXT PRIMARY KEY,
  plan_id   TEXT NOT NULL REFERENCES plans (id),
  days      INTEGER NOT NULL,
  price_vnd INTEGER NOT NULL,
  sort      INTEGER NOT NULL,
  active    INTEGER NOT NULL DEFAULT 1
);

INSERT INTO offers (id, plan_id, days, price_vnd, sort) VALUES
  ('plus-1d', 'plus', 1, 7000, 1),
  ('plus-3d', 'plus', 3, 25000, 2),
  ('plus-7d', 'plus', 7, 50000, 3),
  ('plus-30d', 'plus', 30, 150000, 4);

CREATE TABLE passes (
  id            TEXT PRIMARY KEY,
  key_hash      TEXT NOT NULL UNIQUE,
  plan_id       TEXT NOT NULL,
  state         TEXT NOT NULL,
  max_devices   INTEGER NOT NULL,
  storage_bytes INTEGER NOT NULL,
  created_at    INTEGER NOT NULL,
  paid_at       INTEGER,
  expires_at    INTEGER
);

CREATE INDEX passes_unpaid ON passes (created_at) WHERE state = 'unpaid';

CREATE TABLE pass_devices (
  id           TEXT PRIMARY KEY,
  pass_id      TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  label        TEXT NOT NULL,
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  revoked_at   INTEGER
);

CREATE INDEX pass_devices_active ON pass_devices (pass_id) WHERE revoked_at IS NULL;
CREATE INDEX pass_devices_revoked ON pass_devices (revoked_at) WHERE revoked_at IS NOT NULL;

CREATE TABLE pass_files (
  pass_id     TEXT NOT NULL,
  session_uid TEXT NOT NULL,
  file_id     TEXT NOT NULL,
  bytes       INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  PRIMARY KEY (session_uid, file_id)
) WITHOUT ROWID;

CREATE INDEX pass_files_pass ON pass_files (pass_id, expires_at);

CREATE TABLE orders (
  id         TEXT PRIMARY KEY,
  reference  TEXT NOT NULL UNIQUE,
  offer_id   TEXT NOT NULL,
  pass_id    TEXT NOT NULL,
  kind       TEXT NOT NULL,
  days       INTEGER NOT NULL,
  amount_vnd INTEGER NOT NULL,
  provider   TEXT NOT NULL,
  state      TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  paid_at    INTEGER,
  applied_at INTEGER
);

CREATE INDEX orders_pending ON orders (created_at) WHERE state = 'pending';
CREATE INDEX orders_pass ON orders (pass_id);

ALTER TABLE sessions ADD COLUMN pass_id TEXT;

INSERT INTO settings (key, value, note) VALUES
  ('max_session_days', '31', 'The longest any session may live, whatever its key. The bucket lifecycle rule must be at least a day longer.'),
  ('unpaid_order_retention_days', '7', 'How long an order that was never paid, and the key it would have bought, are kept.'),
  ('revoked_device_retention_days', '30', 'How long a device that was signed out of a key stays recorded.');
