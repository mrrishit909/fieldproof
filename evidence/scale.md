# Local scale note

Produced by `node scripts/scale.mjs` on 2026-11-29 (Node 24, Apple silicon Mac). It builds an **in-memory SQLite** database from the real migrations, seeds synthetic rows and times queries in process. It touches no network and no deployed system. D1 is SQLite behind a network hop, so read these as "is the query shape and index right", not as production latency.

## Seeded rows

60 workspaces, 2,160 work orders, 9,600 checklist items, 9,600 device mutations, 3,600 photo records (metadata only), 2,400 report revisions, 1,200 report jobs, 9,600 audit events.

## Query timings (3,000 runs each)

| Query | Median | p99 | Plan |
|---|---:|---:|---|
| 1. Checklist of one job (every screen load and every sync) | 5.1 us | 9.6 us | `SEARCH work_items USING INDEX` primary key `(workspace_id, job_id)` |
| 2. Mutation gate lookup by ID (every device action) | 1.2 us | 2.7 us | `SEARCH mutations USING INDEX` primary key `(workspace_id, id)` |
| 3. The day's schedule for a workspace (dispatcher screen) | 39.6 us | 150.8 us | `SEARCH work_orders USING INDEX work_orders_day`, members by primary key, temp B-tree for the last ORDER BY term |
| 4. Latest report job for a work order (part of every job view) | 6.1 us | 21.3 us | `SEARCH jobs` by `workspace_id` prefix only, then `json_extract` on every job row of that workspace, temp B-tree for ORDER BY |
| 5. Next photo or note ID (`COUNT` per workspace) | 1.5 us | 9.3 us | covering index on `(workspace_id, mutation_id)` |

Every hot query is an index search scoped by `workspace_id`. Nothing scans across workspaces.

## First bottleneck

**Photo bytes in D1, not query time.** Photos are stored as 100 KB chunks in `photo_chunks` because the build may not use R2. Under the assumptions below, one crew writes roughly 284 MB (light) to 936 MB (heavy) of photos a month, so a single 500 MB D1 database fills in about 1.8 months for one light crew and about two weeks for one heavy crew. A paying pilot needs R2 (or a per-workspace database plus a retention rule) before it needs anything else.

Second, in the queries: number 4 reads every report job of a workspace and parses JSON for each. It is fine at 20 jobs per workspace and grows linearly; a `job_id` column with an index removes it. `listOrders` also builds a full job view per checklist-bearing order (one today, by design of the sample).

## Model cost per paying workspace

Prices are the integer nano-USD per token in `worker/meter.ts` for `claude-haiku-5-5`: 100 in, 500 out (0.10 and 0.50 USD per million tokens), checked 2026-11-29. No live call has been made, so the token counts are **assumptions**, not measurements.

Assumptions:
- One draft sends about 1,500 text tokens (system prompt, notes, checklist) and 4 photos at about 1,600 tokens each. The image figure is an assumption about how the API counts a photo with a 1,600 px long edge; the real number comes from the free token-count call before each request.
- Typical output 800 tokens; the reservation always assumes the full 4,000.
- 3 photos per job at the 300 KB cap.
- Light crew: 5 technicians x 3 jobs a day x 21 days = 315 jobs a month, 1.2 drafts per job.
- Heavy crew: 5 technicians x 8 jobs a day x 26 days = 1,040 jobs a month, 1.5 drafts per job.
- Price hypothesis 79 USD a month per crew (untested, not on sale).

| | Drafts a month | Model cost per draft | Model cost a month | 79 USD minus model cost |
|---|---:|---:|---:|---:|
| Light | 378 | 0.00119 USD typical (0.00279 reserved) | 0.45 USD | 78.55 USD |
| Heavy | 1,560 | 0.00119 USD typical (0.00279 reserved) | 1.86 USD | 77.14 USD |

Model cost is under 3 percent of the hypothetical price even for a heavy crew. This is contribution **before hosting, storage, support and payment fees**, none of which are estimated here; photo storage is the cost to price first. The 35 USD hard cap in the ledger would cover about 12,500 worst-case drafts.
