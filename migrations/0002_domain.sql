-- FieldProof domain. Every row belongs to one workspace. Times are ISO 8601 UTC text.
-- "jobs" are background jobs (the report draft); a service job is a work_order.

CREATE TABLE workspaces (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('demo','pilot')),  -- demo rows are disposable and resettable
  created_at TEXT NOT NULL,
  expires_at TEXT,                                     -- demo workspaces are swept after this
  join_hash TEXT                                       -- SHA-256 of the demo "second device" code
);

CREATE TABLE members (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('technician','supervisor','dispatcher')),
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE work_orders (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  id TEXT NOT NULL,                                    -- FP-2262
  technician_id TEXT NOT NULL,
  task TEXT NOT NULL, site TEXT NOT NULL, contact TEXT,
  start_min INTEGER NOT NULL, end_min INTEGER NOT NULL, -- minutes after midnight, site local time
  status TEXT NOT NULL,                                -- schedule status for orders without a checklist
  data_version INTEGER NOT NULL DEFAULT 1,             -- bumps whenever the checklist changes; a draft built on an older one is stale
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX work_orders_day ON work_orders (workspace_id, start_min);

CREATE TABLE work_items (
  workspace_id TEXT NOT NULL, job_id TEXT NOT NULL, n INTEGER NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('tick','photo','note','hand')),
  label TEXT NOT NULL, why TEXT,
  state TEXT NOT NULL CHECK (state IN ('todo','open','done','followup')),
  value TEXT,                                          -- JSON: {} | {photo_id} | {note_id,text} | {received_by} | {reason}
  sig TEXT,                                            -- what two devices must agree on for the edits not to conflict
  mutation_id TEXT,                                    -- the device mutation that set the current value
  version INTEGER NOT NULL DEFAULT 1,                  -- optimistic concurrency
  conflict TEXT,                                       -- JSON of the losing edit until a person reconciles it
  PRIMARY KEY (workspace_id, job_id, n)
);

-- One row per device mutation ID. The primary key is what makes a resend apply at most once.
CREATE TABLE mutations (
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,
  device_id TEXT NOT NULL, job_id TEXT NOT NULL, item_n INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('tick','photo','note','handover','followup')),
  payload TEXT NOT NULL, base_version INTEGER NOT NULL,
  received_at TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('pending','applied','conflict','rejected')),
  detail TEXT,
  repeats INTEGER NOT NULL DEFAULT 0,                  -- resends of the same ID that were ignored
  PRIMARY KEY (workspace_id, id)
);
CREATE INDEX mutations_job ON mutations (workspace_id, job_id, received_at);

CREATE TABLE notes (
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,        -- N-01
  job_id TEXT NOT NULL, item_n INTEGER NOT NULL, text TEXT NOT NULL,
  mutation_id TEXT NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id), UNIQUE (workspace_id, mutation_id)
);

CREATE TABLE photos (
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,        -- P-01
  job_id TEXT NOT NULL, item_n INTEGER NOT NULL, label TEXT NOT NULL,
  mutation_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','uploaded')),  -- pending: the action arrived, the image has not
  mime TEXT, bytes INTEGER, sha256 TEXT,
  created_at TEXT NOT NULL, uploaded_at TEXT,
  PRIMARY KEY (workspace_id, id), UNIQUE (workspace_id, mutation_id)
);

CREATE TABLE photo_chunks (                            -- ceiling: 300 KB per photo, R2 if this is outgrown
  workspace_id TEXT NOT NULL, photo_id TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL,
  PRIMARY KEY (workspace_id, photo_id, seq)
);

-- A report revision. Content never changes after insert: an edit is a new row with rev + 1.
CREATE TABLE revisions (
  workspace_id TEXT NOT NULL, job_id TEXT NOT NULL, rev INTEGER NOT NULL,
  content TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('model','technician','supervisor')),
  created_by TEXT NOT NULL, created_at TEXT NOT NULL,
  source_version INTEGER NOT NULL,                     -- work_orders.data_version the content was built from
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','superseded')),
  approved_by TEXT, approved_at TEXT,
  PRIMARY KEY (workspace_id, job_id, rev)
);
CREATE TRIGGER revisions_immutable BEFORE UPDATE OF content, rev, job_id, source, created_by, created_at, source_version ON revisions
BEGIN SELECT RAISE(ABORT, 'a report revision is immutable'); END;

-- The customer accepts one exact revision. A later revision voids it.
CREATE TABLE acknowledgements (
  workspace_id TEXT NOT NULL, job_id TEXT NOT NULL, rev INTEGER NOT NULL,
  name TEXT NOT NULL, at TEXT NOT NULL, voided_at TEXT,
  PRIMARY KEY (workspace_id, job_id, rev)
);

CREATE TABLE share_links (                             -- only the hash of the token is stored
  token_hash TEXT PRIMARY KEY,
  workspace_id TEXT NOT NULL, id TEXT NOT NULL, job_id TEXT NOT NULL,
  created_by TEXT NOT NULL, created_at TEXT NOT NULL, expires_at TEXT NOT NULL, revoked_at TEXT
);
CREATE INDEX share_links_job ON share_links (workspace_id, job_id, created_at);

CREATE TABLE jobs (
  workspace_id TEXT NOT NULL, id TEXT NOT NULL,        -- id is the client idempotency key
  kind TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('queued','running','reviewable','failed','cancelled')),
  input TEXT NOT NULL, error TEXT, result TEXT,
  mode TEXT NOT NULL CHECK (mode IN ('live','recorded')),
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  PRIMARY KEY (workspace_id, id)
);

CREATE TABLE audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
  action TEXT NOT NULL, subject TEXT NOT NULL, detail TEXT
);
CREATE INDEX audit_ws ON audit_events (workspace_id, id);
