-- onesend D1 schema, version 10: every deletion of stored blobs goes through a queue.
--
-- The session objects (an ended session, deleted files, replaced entries of
-- the Text) and the five-minute and hourly sweeps (an expired session, an
-- orphaned prefix) no longer delete inline. Each deletion is recorded here
-- and sent to the `onesend-purge` queue, whose consumer, in the jobs Worker
-- (wrangler.jobs.jsonc), does it and removes the row.
-- A deletion that fails is tried again three times, a minute apart, then
-- moves to `onesend-purge-dlq`, which tries it again every three hours until
-- it succeeds. While a row is here the sweeps do not send the same deletion
-- again; a row older than 14 days is sent once more, in case its message was
-- lost. The daily sweep reports rows waiting for more than a day.
--
-- A row holds a session's id and code, or the names of its blobs, nothing of what it stored.
--
-- Back: DROP TABLE purge_jobs; (older code neither reads nor writes it)

CREATE TABLE purge_jobs (
  key       TEXT PRIMARY KEY, -- 'session:<uid>', 'orphan:<uid>', 'files:<uid>:<digest>' or 'blobs:<uid>:<digest>'
  job       TEXT NOT NULL,    -- the queue message, as JSON
  queued_at INTEGER NOT NULL
) WITHOUT ROWID;
