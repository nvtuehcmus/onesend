-- onesend D1 schema, version 7: a session without a key holds at most 1 GiB
-- from 03/12/2026 (it was 2 GiB).
--
-- A session keeps the limits it was created with, so free sessions made
-- before this keep their 2 GiB until they end, within a day. The daily
-- allowances of free uploads (version 6) are unchanged; they, not this, cap
-- what the free plan can cost.
--
-- Back to 2 GiB: UPDATE plans SET max_session_bytes = 2147483648 WHERE id = 'free';
UPDATE plans SET max_session_bytes = 1073741824 WHERE id = 'free';
