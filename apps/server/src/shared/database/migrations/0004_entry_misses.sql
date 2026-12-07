-- onesend D1 schema, version 4: sessions the code alone opens.
--
-- A session without a password is now entered with its eight-digit code
-- alone. Anyone who guesses a live code gets in, so guessing has to stay slow:
-- every failed attempt to enter (a code with no session behind it, a wrong
-- password or link) is recorded against the network it came from, and a
-- network with too many in the last hour is refused for a while. The rows
-- hold a keyed hash of the network, never the address, and are deleted by the
-- daily retention sweep.

CREATE TABLE entry_misses (
  ip_hash TEXT NOT NULL,
  at      INTEGER NOT NULL
);

CREATE INDEX entry_misses_by_network ON entry_misses (ip_hash, at);

INSERT INTO settings (key, value, note) VALUES
  ('max_entry_misses_per_ip_per_hour', '30', 'Failed attempts to enter a session (unknown code, wrong password or link) one network may make in an hour before entering is refused for it. Keeps guessing the codes of open sessions slow.');
