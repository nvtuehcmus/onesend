-- onesend D1 schema, version 8: shorter storage, from 04/12/2026.
--
-- A session without a key deletes itself after 3 hours (it was 24). A session
-- created with a key lives a day: the longest any session may live drops from
-- 31 days to 1, and a key's session is never shorter than the paid plan's own
-- day, so each one lives exactly a day, however long its key lasts. A key
-- still lasts the days it was bought for; it applies to every session created
-- while it is active.
--
-- A session keeps the expiry it was created with, so sessions made before
-- this keep theirs. The bucket's lifecycle rule (32 days) stays longer than
-- the longest a session may live, as it must.
--
-- Back: UPDATE plans SET ttl_seconds = 86400 WHERE id = 'free';
--       UPDATE settings SET value = '31' WHERE key = 'max_session_days';
UPDATE plans SET ttl_seconds = 10800 WHERE id = 'free';
UPDATE settings SET value = '1' WHERE key = 'max_session_days';
