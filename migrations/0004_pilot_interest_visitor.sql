-- Per-visitor rate cap for the pilot-interest form. The value is a keyed hash of the connecting address, never the address.
ALTER TABLE pilot_interest ADD COLUMN visitor_hash TEXT;
CREATE INDEX pilot_interest_visitor ON pilot_interest (visitor_hash, at);
