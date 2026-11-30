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

## Enabling live mode (not done)

Create a pilot workspace row, set `ANTHROPIC_API_KEY` with `npx wrangler secret put`, confirm the model IDs and prices in `worker/meter.ts`, and make one smoke call inside the 2 USD smoke budget. Compare the ledger with the provider's usage page. The public sample stays recorded either way.

## Data deletion and retention for a pilot customer

What is stored for a workspace: members' display names, work orders and sites, checklist values, notes, photos (re-encoded, no Exif), device mutation IDs, report revisions, customer acceptances (a typed name and a time), hashed customer-link tokens, report jobs and an audit log.

- **Delete one workspace on request:** every domain table carries `workspace_id`. `wipeWorkspace(db, id, true)` in `worker/domain.ts` deletes from each in a safe order; the equivalent SQL is one `DELETE ... WHERE workspace_id = ?` per table listed in `WS_TABLES`, then the `workspaces` row. There is no admin route for this yet: run it with `npx wrangler d1 execute fieldproof --remote`. Customer links stop working at once because their rows are gone.
- **Ledger rows** hold a run ID that begins with the workspace ID, token counts and cost, no content. Keep them for accounting or delete `WHERE run_id LIKE '<workspace>:%'`.
- **Backups:** D1 Time Travel keeps a window of history (7 or 30 days depending on the Cloudflare plan when this was written; check the current figure), so deleted data remains restorable by the operator for that long. Say so to the customer.
- **Retention:** nothing expires automatically for a pilot workspace. Agree a period in the pilot terms and delete by hand until a scheduled job exists. Demo workspaces expire after 24 hours and are swept on the next demo start.
- **Pilot-interest form:** `DELETE FROM pilot_interest WHERE email = ?` on request. It stores email, company, the note, consent and a keyed hash of the IP address.
- **On the phone:** signing out deletes the app's IndexedDB database and local storage on that device.
