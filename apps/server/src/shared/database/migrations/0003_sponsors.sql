-- onesend D1 schema, version 3: the sponsor slot.
--
-- A sponsor pays for the free sessions for a period, and every page shows a
-- postage-paid imprint with its name and logo for as long as that period
-- lasts. The logo is kept in the row and served by this origin, so showing it
-- loads nothing from the sponsor and tells the sponsor nothing about the
-- visitor. `npm run sponsor` adds, lists and ends sponsors.

CREATE TABLE sponsors (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 60),
  -- Where the imprint links. https only, so a row cannot carry a script address.
  url        TEXT NOT NULL CHECK (url LIKE 'https://%' AND length(url) <= 500),
  -- A raster image only. An SVG is a document that can carry script.
  logo       BLOB NOT NULL CHECK (length(logo) BETWEEN 1 AND 102400),
  logo_type  TEXT NOT NULL CHECK (logo_type IN ('image/png', 'image/jpeg', 'image/webp', 'image/avif')),
  -- The period it is shown, in milliseconds since the epoch: from starts_at, until ends_at.
  starts_at  INTEGER NOT NULL,
  ends_at    INTEGER NOT NULL CHECK (ends_at > starts_at),
  created_at INTEGER NOT NULL
);

CREATE INDEX sponsors_period ON sponsors (ends_at, starts_at);

-- How many times a sponsor's logo was shown, per UTC day. A total only: no
-- address, no session, nothing that tells one visitor from another.
CREATE TABLE sponsor_views (
  sponsor_id TEXT NOT NULL,
  day        TEXT NOT NULL,
  views      INTEGER NOT NULL,
  PRIMARY KEY (sponsor_id, day)
) WITHOUT ROWID;

INSERT INTO settings (key, value, note) VALUES
  ('sponsor_contact', '""', 'Where to ask about sponsoring, an https or mailto address. While no sponsor is shown, the slot invites sponsors with this link; empty hides the slot.');
