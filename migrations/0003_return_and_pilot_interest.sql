-- A supervisor can send a draft revision back instead of approving it. The revision's content still never changes;
-- these three columns are outside the immutability trigger on purpose, like the approval columns.
ALTER TABLE revisions ADD COLUMN returned_by TEXT;
ALTER TABLE revisions ADD COLUMN returned_at TEXT;
ALTER TABLE revisions ADD COLUMN return_note TEXT;

CREATE TABLE pilot_interest (                          -- private; never served by a public route
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL, email TEXT NOT NULL, organisation TEXT NOT NULL, note TEXT,
  consent INTEGER NOT NULL CHECK (consent = 1)
);
CREATE INDEX pilot_interest_at ON pilot_interest (at);
