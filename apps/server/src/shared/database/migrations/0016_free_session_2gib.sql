-- onesend D1 schema, version 16: a session without a key holds at most 2 GiB
-- again from 05/12/2026 (version 7 had cut it to 1 GiB).
--
-- A session keeps the limits it was created with, so free sessions made
-- before this keep their 1 GiB until they end, within 3 hours. The daily
-- allowances of free uploads (version 6) are unchanged; they, not this, cap
-- what the free plan can cost.
--
-- Back to 1 GiB: UPDATE plans SET max_session_bytes = 1073741824 WHERE id = 'free';
UPDATE plans SET max_session_bytes = 2147483648 WHERE id = 'free';
