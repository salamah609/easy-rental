#!/usr/bin/env bash
# Local database integration run (no network, no production access):
#   1. fresh PostgreSQL 16 cluster  2. Supabase stand-in  3. original base tables  4. all repository migrations in order
#   5. (optional, --pending) all pending files in order  6. every DB test suite (each in its own rolled-back transaction)
# Usage: tests/db/local/run.sh [--pending] [--keep]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"   # newest installed server
[ -x "$PGBIN/initdb" ] || { echo "PostgreSQL server binaries not found (install postgresql)"; exit 1; }
WORK="${PGWORK:-/tmp/er-localdb}"
PORT="${PGPORT_LOCAL:-54329}"
PENDING=0; KEEP=0
for a in "$@"; do case "$a" in --pending) PENDING=1;; --keep) KEEP=1;; esac; done

run_pg() { if [ "$(id -u)" = 0 ]; then su postgres -s /bin/bash -c "$*"; else bash -c "$*"; fi; }
[ -d "$WORK" ] && run_pg "$PGBIN/pg_ctl -D $WORK/data -m immediate stop" >/dev/null 2>&1 || true
rm -rf -- "$WORK/data" "$WORK/sql"; mkdir -p "$WORK/sql"; chmod 777 "$WORK" "$WORK/sql"
run_pg "$PGBIN/initdb -D $WORK/data -U postgres --auth=trust -E UTF8 --locale=C.UTF-8" >/dev/null
run_pg "$PGBIN/pg_ctl -D $WORK/data -o '-p $PORT -k $WORK -c listen_addresses=' -l $WORK/pg.log -w start" >/dev/null
trap '[ "$KEEP" = 1 ] || run_pg "$PGBIN/pg_ctl -D $WORK/data -m fast stop" >/dev/null 2>&1' EXIT
PSQL="psql -X -q -v ON_ERROR_STOP=1 -h $WORK -p $PORT -U postgres -d postgres"

apply() { # $1 = label, $2 = file
  local f="$WORK/sql/$(basename "$2")"
  # pg_cron / pg_net are Supabase extensions: their schemas are stood in by the shim
  sed -E 's/^create extension if not exists (pg_cron|pg_net);/-- (local) &/' "$2" > "$f"
  if ! $PSQL -f "$f" > "$WORK/out.txt" 2>&1; then echo "FAIL  $1"; tail -20 "$WORK/out.txt"; exit 1; fi
  echo "ok    $1"
}
apply "supabase stand-in" "$ROOT/tests/db/local/000_supabase_shim.sql"
$PSQL -c "create extension btree_gist with schema extensions" >/dev/null
python3 "$ROOT/tests/db/local/base_schema.py" >/dev/null
apply "original base tables" "$ROOT/tests/db/local/00_base.sql"
for m in "$ROOT"/supabase/migrations/*.sql; do apply "migration $(basename "$m")" "$m"; done
apply "production-only objects (original app)" "$ROOT/tests/db/local/99_production_only.sql"
snap() { { echo "set snap.phase = '$1';"; cat "$ROOT/tests/db/local/snapshot.sql"; } > "$WORK/snap_$1.sql"; apply "data checksum ($1)" "$WORK/snap_$1.sql"; grep -o "ok - .*" "$WORK/out.txt" | sed "s/^/      /" || true; }
if [ "$PENDING" = 1 ]; then
  apply "seed: realistic existing data" "$ROOT/tests/db/local/seed.sql"
  snap before
  for m in "$ROOT"/supabase/pending/*.sql; do apply "pending   $(basename "$m")" "$m"; done
  snap after
  $PSQL -c "drop table public.__snap" >/dev/null
fi
suites="security_and_logic.sql analytics.sql"
[ "$PENDING" = 1 ] && suites="$suites round4_staff_whatsapp.sql round4_phase6.sql release_security.sql release_business.sql"
for s in $suites; do
  f="$WORK/sql/suite_$s"
  { echo "begin;"; grep -vE '^(begin|rollback);$' "$ROOT/tests/db/$s"; echo "rollback;"; } > "$f"
  if $PSQL -f "$f" > "$WORK/out.txt" 2>&1; then n=$(grep -c 'ok - ' "$WORK/out.txt" || true); echo "ok    suite $s ($([ "$n" = 0 ] && echo "assertions raise on failure" || echo "$n checks"))"; else echo "FAIL  suite $s"; grep -E "ERROR|FAIL" "$WORK/out.txt" | head -5; exit 1; fi
done
echo "ALL PASSED"
