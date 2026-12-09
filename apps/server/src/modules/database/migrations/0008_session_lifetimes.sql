UPDATE plans SET ttl_seconds = 10800 WHERE id = 'free';
UPDATE settings SET value = '1' WHERE key = 'max_session_days';
