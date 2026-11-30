#!/usr/bin/env bash
# Type-checks every Supabase Edge Function (deployed and pending) with Deno.
set -euo pipefail
cd "$(dirname "$0")/.."
DENO="${DENO:-deno}"
status=0
for f in supabase/functions/*/index.ts supabase/pending/functions/*/index.ts; do
  if "$DENO" check --node-modules-dir=none --no-lock --quiet "$f"; then echo "ok    $f"; else echo "FAIL  $f"; status=1; fi
done
exit $status
