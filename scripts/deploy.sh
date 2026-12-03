#!/usr/bin/env bash
# First deploy and redeploy of FieldProof to Cloudflare. Safe to run again: every step checks before it changes anything.
# It never prints a secret value, never sets an API key, and refuses to run when wrangler is not logged in.
# Usage: scripts/deploy.sh            (optional: FIELDPROOF_URL=https://... to override the URL that is checked)
set -euo pipefail
cd "$(dirname "$0")/.."

NAME=fieldproof
PLACEHOLDER=00000000-0000-0000-0000-000000000000
W="npx wrangler"

echo "1/6 login check"
if ! $W whoami >/dev/null 2>&1; then
  echo "Not logged in to Cloudflare. Run: npx wrangler login   Nothing was changed." >&2
  exit 1
fi
if [ -n "${ANTHROPIC_API_KEY:-}" ]; then
  echo "ANTHROPIC_API_KEY is set in this shell. Unset it: this script never handles the API key. Nothing was changed." >&2
  exit 1
fi

echo "2/6 D1 database"
db_id() { $W d1 list --json | node -e 'let s="";process.stdin.on("data",(d)=>s+=d).on("end",()=>{const r=JSON.parse(s).find((d)=>d.name===process.argv[1]);process.stdout.write(r?r.uuid:"")})' "$NAME"; }
ID="$(db_id)"
if [ -z "$ID" ]; then
  $W d1 create "$NAME" >/dev/null
  ID="$(db_id)"
  echo "created database $NAME"
else
  echo "database $NAME exists"
fi
[ -n "$ID" ] || { echo "Could not find the database id after creating it." >&2; exit 1; }
if grep -q "$PLACEHOLDER" wrangler.jsonc; then
  node -e 'const fs=require("fs");fs.writeFileSync("wrangler.jsonc",fs.readFileSync("wrangler.jsonc","utf8").replace(process.argv[1],process.argv[2]))' "$PLACEHOLDER" "$ID"
  echo "wrote the database id into wrangler.jsonc (commit that change)"
elif ! grep -q "$ID" wrangler.jsonc; then
  echo "wrangler.jsonc names a different database id than the account's $NAME database. Fix it by hand." >&2
  exit 1
fi

echo "3/6 migrations (remote)"
$W d1 migrations apply "$NAME" --remote

echo "4/6 build and deploy"
npm run build
OUT="$($W deploy 2>&1)"
echo "$OUT" | grep -v -i secret || true
URL="${FIELDPROOF_URL:-$(echo "$OUT" | grep -Eo 'https://[A-Za-z0-9.-]+\.workers\.dev' | head -1)}"
[ -n "$URL" ] || { echo "Deployed, but no URL was found in the output. Set FIELDPROOF_URL and run again." >&2; exit 1; }

echo "5/6 session secret"
if $W secret list 2>/dev/null | grep -q '"SESSION_SECRET"'; then
  echo "SESSION_SECRET is already set"
else
  # Generated here, piped straight to wrangler, never written to disk or to the terminal.
  node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("hex"))' | $W secret put SESSION_SECRET >/dev/null 2>&1
  sleep 30 # a new secret is a new version: let it reach every edge before the route checks
  echo "SESSION_SECRET set (value not shown)"
fi

echo "6/6 checks against $URL"
code() { curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$@"; }
ROOT="$(code "$URL/")"; DEEP="$(code "$URL/work")"; MISSING="$(code "$URL/no-such-page")"; API="$(code "$URL/api/session")"
echo "/                $ROOT   (want 200)"
echo "/work            $DEEP   (want 200)"
echo "/no-such-page    $MISSING   (want 404)"
echo "/api/session     $API   (want 401: no session, and proof the secret is configured; 500 means it is not)"
[ "$ROOT" = 200 ] && [ "$DEEP" = 200 ] && [ "$MISSING" = 404 ] && [ "$API" = 401 ] || { echo "One or more checks failed." >&2; exit 1; }
if npx wrangler secret list 2>/dev/null | grep -q '"ANTHROPIC_API_KEY"'; then echo "Deployed. No paid call was made. ANTHROPIC_API_KEY is set (value not shown): pilot workspaces run live."; else echo "Deployed. No paid call was made. ANTHROPIC_API_KEY is not set: everything runs in recorded mode."; fi
