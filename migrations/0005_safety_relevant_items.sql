-- A checklist item can be marked safety-relevant. A claim about such an item that rests on a note alone, with no photo,
-- is forced into "uncertain" by code (worker/report.ts), whatever words it uses.
ALTER TABLE work_items ADD COLUMN safety INTEGER NOT NULL DEFAULT 0;
