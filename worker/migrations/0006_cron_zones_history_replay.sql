-- Small values the worker keeps between runs, such as the last minute whose reminders went out.
CREATE TABLE meta (
  key TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);

-- Devices a capped run had to leave out; the next runs send to them first.
CREATE TABLE late_reminders (
  endpoint TEXT PRIMARY KEY,
  since INTEGER NOT NULL
);

-- With a zone, minute and days are local to it; NULL keeps the UTC meaning of rows from before this.
ALTER TABLE reminders ADD COLUMN zone TEXT;
-- Pushes in a row that failed, and when the device last registered: both let a dead subscription be dropped.
ALTER TABLE reminders ADD COLUMN failures INTEGER NOT NULL DEFAULT 0;
ALTER TABLE reminders ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;
UPDATE reminders SET updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000;

-- Sessions now end a year after they began. Those from before sessions recorded it count from their last
-- renewal, held back an hour so none passes for a fresh sign-in.
UPDATE sessions SET created_at = MIN(expires_at - 15552000000, CAST(strftime('%s', 'now') AS INTEGER) * 1000 - 3600000) WHERE created_at = 0;

-- Google sign-in tokens already accepted, by the hash of their signed part, until they expire.
CREATE TABLE used_tokens (
  id TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

-- Envelopes a write replaced, so a bad write can be taken back. saved_at is when that version was written.
CREATE TABLE vault_history (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  envelope BLOB NOT NULL,
  saved_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, version)
);
