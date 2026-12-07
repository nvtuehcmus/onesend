-- onesend D1 schema, version 13: the buyer chooses the paid plan's days and
-- space, from 04/12/2026.
--
-- A key is bought once, for a number of days and an amount of space picked on
-- two sliders, and the price follows the choice. The numbers are settings, so a
-- price or a range is changed by editing a row, without a deploy:
--
--   price = (perDayVnd + perGibDayVnd × GiB) × days ^ dayExponent,
--           rounded up to a multiple of roundVnd
--
-- With the values below, 100 GB for 1 day costs 15,000 dong, as before.
--
-- The order records what was chosen and the amount (`orders.storage_bytes`, new;
-- `days` and `amount_vnd` were there). A payment settles it only for exactly
-- that amount; the key then works for its days, with its space.
--
-- A key's space is what all its sessions may send together (`passes.used_bytes`,
-- new): a file counts when it is declared, a deleted file still counts, and only
-- the part of a file that was never uploaded is given back. Its sessions live
-- until the key ends, at least a day (the paid plan's `ttl_seconds`), so the
-- longest a session may live rises to 30 days. The bucket's lifecycle rule
-- (32 days) stays longer than that, as it must.
--
-- Additive only, so a version still running during the deploy keeps working.
-- The new version reads neither `offers` nor `pass_files`; a later migration
-- may drop them.
--
-- Back: UPDATE settings SET value = '1' WHERE key = 'max_session_days';
--       DELETE FROM settings WHERE key IN ('paid_plan', 'plus_days', 'plus_storage_gib', 'plus_price');

ALTER TABLE orders ADD COLUMN storage_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE passes ADD COLUMN used_bytes INTEGER NOT NULL DEFAULT 0;

INSERT INTO settings (key, value, note) VALUES
  ('paid_plan', '"plus"', 'The plan sold as keys.'),
  ('plus_days', '{"min":1,"max":30}', 'Whole days a key may be bought for. The most must not exceed max_session_days.'),
  ('plus_storage_gib', '[100,200,300,500,750,1024,1536,2048]', 'Space a key may be bought with, in GiB (shown as GB), smallest first.'),
  ('plus_price', '{"perDayVnd":10000,"perGibDayVnd":50,"dayExponent":0.8,"roundVnd":1000}', 'Price of a key in dong: (perDayVnd + perGibDayVnd x GiB) x days^dayExponent, rounded up to roundVnd. Below 1, dayExponent makes each further day a little cheaper.');

UPDATE settings SET value = '30' WHERE key = 'max_session_days';
