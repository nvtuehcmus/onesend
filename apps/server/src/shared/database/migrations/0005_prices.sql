-- Prices of the paid plan from 02/12/2026: 1 day 15,000 · 3 days 45,000 ·
-- 7 days 80,000 dong. The 30-day offer is no longer sold: it is switched off,
-- not deleted, since orders and keys bought with it still name it.
UPDATE offers SET price_vnd = 15000 WHERE id = 'plus-1d';
UPDATE offers SET price_vnd = 45000 WHERE id = 'plus-3d';
UPDATE offers SET price_vnd = 80000 WHERE id = 'plus-7d';
UPDATE offers SET active = 0 WHERE id = 'plus-30d';
