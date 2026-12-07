-- onesend D1 schema, version 14: how long a key that was paid for is kept,
-- from 04/12/2026, before payment by bank transfer goes on sale.
--
-- A paid key, its orders (reference, amount, when it was paid), the devices
-- it was used on and its file rows are deleted together two years after the
-- key ends: long enough to match a payment with the bank's record and to
-- declare the year's revenue, then gone. The daily retention sweep does it.
--
-- Additive only, so a version still running during the deploy keeps working.
--
-- Back: DELETE FROM settings WHERE key = 'paid_order_retention_days';

INSERT INTO settings (key, value, note) VALUES
  ('paid_order_retention_days', '730', 'How long after a paid key ends the key, its orders, its devices and its file rows are kept.');
