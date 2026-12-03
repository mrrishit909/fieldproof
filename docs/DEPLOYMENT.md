# Deployment

Nothing has been deployed. These are the intended steps; treat the first run as untested.

## Secrets (names only)

| Name | Where | Purpose |
|---|---|---|
| `SESSION_SECRET` | Worker secret (`.dev.vars` locally) | Signs the session cookie and upload tokens; keys the pilot-interest visitor hash |
| `ANTHROPIC_API_KEY` | Worker secret, only when live mode is deliberately enabled | The model call. Never in a shell, a file in git or CI |
| `CLAUDE_MODEL` | Optional Worker variable | Overrides the default model ID |

`.env.example` lists the names. No value belongs in the repository.

## First deploy

```
npx wrangler login
scripts/deploy.sh
```

The script refuses to run when not logged in or when `ANTHROPIC_API_KEY` is set in the shell. It creates the D1 database `fieldproof` if it is missing and writes its ID into `wrangler.jsonc` (commit that), applies migrations remotely, builds, deploys, sets `SESSION_SECRET` if absent without showing it, then requests `/`, `/work`, `/no-such-page` and `/api/session` and prints the status codes (200, 200, 404, 401). It does not set the API key and makes no paid call.

Before the first run, apply the migrations to a throwaway database once: `npx wrangler d1 create fieldproof-scratch`, point a copy of the config at it, `npx wrangler d1 migrations apply fieldproof-scratch --remote`, then delete it.

## Redeploy

Run `scripts/deploy.sh` again. Every step checks before it changes anything: existing database, already-applied migrations and an existing secret are left alone.

## Rollback

- **Code:** `npx wrangler deployments list`, then `npx wrangler rollback <version-id>`. The previous Worker version serves immediately.
- **Data:** migrations are additive (new tables, new nullable columns) so the previous code runs against the newer schema; there are no down migrations. To return the data itself to an earlier moment use D1 Time Travel: `npx wrangler d1 time-travel info fieldproof`, then `npx wrangler d1 time-travel restore fieldproof --timestamp=<ISO time>`. This rewinds every workspace, so export first (`npx wrangler d1 export fieldproof --remote --output=backup.sql`) and tell pilot customers.
- **Spend:** `UPDATE budget SET kill = 1 WHERE id = 1` stops all paid calls at once. Removing the `ANTHROPIC_API_KEY` secret does the same.

## Enabling live mode

Create a pilot workspace (above), set `ANTHROPIC_API_KEY` with `npx wrangler secret put`, confirm the model IDs and prices in `worker/meter.ts`, and make one smoke call inside the 2 USD smoke budget. Compare the ledger with the provider's usage page. The public sample stays recorded either way.

## Pilot workspaces

A pilot workspace is created by the operator, starts empty, and is the only kind of workspace that makes a live (paid) report draft. There is no sign-up, no password reset and no member management.

**Create.** `node scripts/create-pilot.mjs "Company name" "Supervisor name" "Technician name" --remote` (leave out `--remote` for the local database). It prints the workspace ID and one invite code per person, once. Only the SHA-256 of each code is stored. Send each person the workspace ID and their own code by a channel you trust; a lost code cannot be recovered, only replaced by hand (`UPDATE members SET invite_hash = '<sha256 of a new code>' WHERE workspace_id = ? AND id = ?`).

**Sign in.** `/login`, workspace ID plus invite code. Five attempts per address and workspace in fifteen minutes; a session lasts 14 days. The supervisor creates the work order at `/orders/new` and approves reports; the technician captures the job at `/work`. The supervisor signs out from the page footer, the technician from the phone screen (which first warns about unsent work).

**Live drafting.** Needs the `ANTHROPIC_API_KEY` secret. The model is `CLAUDE_MODEL` in `wrangler.jsonc`. The screen says when live drafting is off and why (no key, stale prices, ledger unreadable, kill switch, cap reached); a pilot never falls back to the recorded example. Each press of the draft button is one paid call, bounded by the ledger.

**Delete a pilot workspace and its data.** There is no button. For the workspace ID:

```
for t in audit_events share_links acknowledgements revisions jobs photo_chunks photos notes mutations work_items work_orders members; do
  npx wrangler d1 execute fieldproof --remote --command "DELETE FROM $t WHERE workspace_id = '<WORKSPACE_ID>'"
done
npx wrangler d1 execute fieldproof --remote --command "DELETE FROM workspaces WHERE id = '<WORKSPACE_ID>'"
npx wrangler d1 execute fieldproof --remote --command "DELETE FROM rate_limits WHERE key LIKE '%:<WORKSPACE_ID>'"
```

Customer links for that workspace stop working at once. Ledger rows for its drafts (`run_id LIKE '<WORKSPACE_ID>:%'`) hold token counts and cost, no content; keep them for accounting or delete them too. Photos already sent to the model provider for a draft are outside this database: say so to the customer.

## Data deletion and retention for a pilot customer

What is stored for a workspace: members' display names, work orders and sites, checklist values, notes, photos (re-encoded, no Exif), device mutation IDs, report revisions, customer acceptances (a typed name and a time), hashed customer-link tokens, report jobs and an audit log.

- **Delete one workspace on request:** the commands are under "Pilot workspaces" above (one `DELETE ... WHERE workspace_id = ?` per table in `WS_TABLES`, then the `workspaces` row).
- **Ledger rows** hold a run ID that begins with the workspace ID, token counts and cost, no content. Keep them for accounting or delete `WHERE run_id LIKE '<workspace>:%'`.
- **Backups:** D1 Time Travel keeps a window of history (7 or 30 days depending on the Cloudflare plan when this was written; check the current figure), so deleted data remains restorable by the operator for that long. Say so to the customer.
- **Retention:** nothing expires automatically for a pilot workspace. Agree a period in the pilot terms and delete by hand until a scheduled job exists. Demo workspaces expire after 24 hours and are swept on the next demo start.
- **Pilot-interest form:** `DELETE FROM pilot_interest WHERE email = ?` on request. It stores email, company, the note, consent and a keyed hash of the IP address.
- **On the phone:** signing out deletes the app's IndexedDB database and local storage on that device.
