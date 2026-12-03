-- Pilot sign-in. A pilot member signs in with the workspace ID and an invite code; only the code's SHA-256 is stored.
-- Demo actors have no invite hash and cannot sign in this way.
ALTER TABLE members ADD COLUMN invite_hash TEXT;

-- Fixed-window counters for sign-in attempts. key is "login:<address hash>:<workspace>"; no address is stored.
CREATE TABLE rate_limits (
  key TEXT PRIMARY KEY,
  window_start INTEGER NOT NULL,   -- unix seconds
  count INTEGER NOT NULL
);
