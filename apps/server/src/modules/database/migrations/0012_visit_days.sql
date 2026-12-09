CREATE TABLE visit_days (
  day         TEXT PRIMARY KEY,
  views       INTEGER NOT NULL,
  visitors    INTEGER NOT NULL,
  peak_online INTEGER NOT NULL,
  peak_at     INTEGER
) WITHOUT ROWID;
