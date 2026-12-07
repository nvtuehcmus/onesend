-- onesend D1 schema, version 17: buying in the chat, from 07/12/2026.
--
-- A key can be bought in the chat that the puppy opens. Its order then holds
-- the code of that conversation (`SX` and 8 characters), so that the server can
-- tell it when the payment arrives. The code is taken off the order as it is
-- paid, and goes with an unpaid order when that is deleted.
--
-- Additive only, so a version still running during the deploy keeps working.
--
-- Back: ALTER TABLE orders DROP COLUMN chat_ref;

ALTER TABLE orders ADD COLUMN chat_ref TEXT;
