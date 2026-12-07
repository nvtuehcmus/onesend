-- onesend D1 schema, version 12: the visit counter.
--
-- Every page shows how many onesend pages are open now, how many browsers
-- opened onesend today and how many in all. The counting happens in one
-- Durable Object (PresenceObject), which copies each day's totals here about
-- once a minute, for `npm run stats`. A day is a counting day: midnight to
-- midnight in Vietnam (UTC+7).
--
-- Totals only, as for sponsor views: no address, no device, no session,
-- nothing that tells one visitor from another. Kept for as long as the site
-- runs; nothing here is about a person.
--
-- Back: DROP TABLE visit_days; (older code neither reads nor writes it)

CREATE TABLE visit_days (
  day         TEXT PRIMARY KEY, -- '2026-12-04', in Vietnam time
  views       INTEGER NOT NULL, -- pages opened (reloads included, reconnections not)
  visitors    INTEGER NOT NULL, -- browsers that opened onesend that day, each counted once
  peak_online INTEGER NOT NULL, -- most pages open at the same time
  peak_at     INTEGER           -- when that was, in milliseconds since 1970-01-01 UTC
) WITHOUT ROWID;
