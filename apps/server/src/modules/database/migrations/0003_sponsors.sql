CREATE TABLE sponsors (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  url        TEXT NOT NULL CHECK (url LIKE 'https://%' AND length(url) <= 500),
  logo       BLOB NOT NULL CHECK (length(logo) BETWEEN 1 AND 102400),
  logo_type  TEXT NOT NULL CHECK (logo_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/avif')),
  starts_at  INTEGER NOT NULL,
  ends_at    INTEGER NOT NULL CHECK (ends_at > starts_at),
  created_at INTEGER NOT NULL
);

CREATE INDEX sponsors_period ON sponsors (ends_at, starts_at);

CREATE TABLE sponsor_views (
  sponsor_id TEXT NOT NULL,
  day        TEXT NOT NULL,
  views      INTEGER NOT NULL,
  PRIMARY KEY (sponsor_id, day)
) WITHOUT ROWID;

INSERT INTO settings (key, value, note) VALUES
  ('sponsor_contact', '""', 'Where to ask about sponsoring, an https or mailto address. While no sponsor is shown, the slot invites sponsors with this link; empty hides the slot.');
