ALTER TABLE orders ADD COLUMN storage_bytes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE passes ADD COLUMN used_bytes INTEGER NOT NULL DEFAULT 0;

INSERT INTO settings (key, value, note) VALUES
  ('paid_plan', '"plus"', 'The plan sold as keys.'),
  ('plus_days', '{"min":1,"max":30}', 'Whole days a key may be bought for. The most must not exceed max_session_days.'),
  ('plus_storage_gib', '[100,200,300,500,750,1024,1536,2048]', 'Space a key may be bought with, in GiB (shown as GB), smallest first.'),
  ('plus_price', '{"perDayVnd":10000,"perGibDayVnd":50,"dayExponent":0.8,"roundVnd":1000}', 'Price of a key in dong: (perDayVnd + perGibDayVnd x GiB) x days^dayExponent, rounded up to roundVnd. Below 1, dayExponent makes each further day a little cheaper.');

UPDATE settings SET value = '30' WHERE key = 'max_session_days';
