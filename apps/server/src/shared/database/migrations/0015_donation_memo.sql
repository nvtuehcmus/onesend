-- onesend D1 schema, version 15: donations by bank transfer, from 05/12/2026.
--
-- The support dialog (the puppy that peeks over the top of every sheet) can
-- show the account the payment provider receives transfers on, so that anyone
-- can give something towards running the service. `donation_memo` is the
-- content such a transfer carries: a notice of a transfer that holds it and
-- names no order is logged as a donation, not as a payment to pay back.
--
-- Empty, as here, the dialog offers no transfer: an instance shows its account
-- only once its operator chooses to, with
-- `npm run sponsor -- donate "UNG HO ONESEND"`.
--
-- Additive only, so a version still running during the deploy keeps working.
--
-- Back: DELETE FROM settings WHERE key = 'donation_memo';

INSERT INTO settings (key, value, note) VALUES
  ('donation_memo', '""', 'The content of a donation by bank transfer, such as "UNG HO ONESEND": letters, digits and spaces, up to 25. Empty: donations by transfer are not offered.');
