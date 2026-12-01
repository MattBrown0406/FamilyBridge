#!/usr/bin/env bash
# SQL access tests against a THROWAWAY local Postgres (Supabase CLI `db start`).
#
#   scripts/sql-tests.sh                 # start a fresh DB, apply every migration, run every test, remove the DB
#   scripts/sql-tests.sh FILE.sql ...    # same, but only the given test files
#   SQL_TESTS_KEEP=1 scripts/sql-tests.sh   # leave the DB running afterwards (container name is printed)
#   SQL_TESTS_DB_CONTAINER=name scripts/sql-tests.sh  # reuse a DB you already started (nothing is started or removed)
#
# Never touches production: it copies supabase/config.toml + supabase/migrations into a temp folder with its own
# project id (default "fb-sqltests") and port, so it cannot collide with your normal local stack or its data, and it
# never links, pushes or deploys. Needs Docker and the Supabase CLI. psql runs inside the DB container (no local psql).
#
# Test files: supabase/tests/*/*.test.sql (each runs in one transaction and rolls back). The year-end-audit
# repairs_before/after.sql pair is NOT run here: it needs a replay that stops halfway (see that folder).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PROJECT_ID="${SQL_TESTS_PROJECT_ID:-fb-sqltests}"
DB_PORT="${SQL_TESTS_DB_PORT:-54622}"
SUPABASE="${SUPABASE_BIN:-supabase}"
WORK=""
STARTED=0

cleanup() {
  if [[ "$STARTED" == 1 && "${SQL_TESTS_KEEP:-0}" != 1 ]]; then
    echo "--- removing the throwaway DB ($PROJECT_ID)"
    "$SUPABASE" stop --no-backup --workdir "$WORK" >/dev/null 2>&1 || true
  fi
  if [[ -n "$WORK" && "${SQL_TESTS_KEEP:-0}" != 1 ]]; then rm -rf "$WORK"; fi
}
trap cleanup EXIT

if [[ -n "${SQL_TESTS_DB_CONTAINER:-}" ]]; then
  DB="$SQL_TESTS_DB_CONTAINER"
else
  WORK="$(mktemp -d "${TMPDIR:-/tmp}/fb-sqltests.XXXXXX")"
  mkdir -p "$WORK/supabase"
  cp -R "$ROOT/supabase/migrations" "$WORK/supabase/migrations"
  # Own project id + ports; no seed file is copied.
  sed -e "s/^project_id = .*/project_id = \"$PROJECT_ID\"/" \
      -e "/^\[db\]/,/^\[/ s/^port = .*/port = $DB_PORT/" \
      -e "/^\[db\]/,/^\[/ s/^shadow_port = .*/shadow_port = $((DB_PORT - 2))/" \
      "$ROOT/supabase/config.toml" > "$WORK/supabase/config.toml"
  DB="supabase_db_$PROJECT_ID"
  if docker ps -a --format '{{.Names}}' | grep -qx "$DB"; then
    echo "A container named $DB already exists. Remove it (supabase stop --no-backup --project-id $PROJECT_ID) or set SQL_TESTS_PROJECT_ID." >&2
    exit 2
  fi
  echo "--- starting a throwaway DB ($PROJECT_ID, port $DB_PORT) and applying supabase/migrations"
  STARTED=1
  "$SUPABASE" db start --workdir "$WORK"
fi

psql_in() { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$DB" psql -U "${SQL_TESTS_DB_USER:-postgres}" -d postgres -X -q -v ON_ERROR_STOP=1 "$@"; }

# Every migration file must be applied (db start stops on the first error, but check anyway).
expected=$(ls "$ROOT"/supabase/migrations/*.sql | wc -l | tr -d ' ')
applied=$(psql_in -At -c "select count(*) from supabase_migrations.schema_migrations" 2>/dev/null || echo 0)
echo "--- migrations applied: $applied of $expected"
if [[ -z "${SQL_TESTS_DB_CONTAINER:-}" && "$applied" != "$expected" ]]; then
  echo "FAIL: not every migration was applied" >&2
  exit 1
fi

if [[ $# -gt 0 ]]; then
  files=("$@")
else
  files=()
  while IFS= read -r f; do files+=("$f"); done < <(cd "$ROOT" && ls supabase/tests/*/*.test.sql | sort)
fi

# Hosted projects made before Storage object versioning have a plain unique index on storage.objects(bucket_id, name)
# (bucketid_objname) that Storage upserts on; the CLI's newer Storage schema has only partial ones. The whole-app test
# upserts like the Storage API, and only the table owner can add the index, so it is added here (throwaway DB only).
docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$DB" psql -U supabase_admin -d postgres -X -q -v ON_ERROR_STOP=1 \
  -c "create unique index if not exists sqltests_objects_bucket_name on storage.objects(bucket_id, name)" >/dev/null

# Copy supabase/ into the container so psql runs each file by path (tests may `\ir` a migration).
SRC=/tmp/fb-sqltests-src
docker exec "$DB" rm -rf "$SRC"
docker exec "$DB" mkdir -p "$SRC"
docker cp "$ROOT/supabase" "$DB:$SRC/supabase" >/dev/null

# Known failures (supabase/tests/known-failures.txt): a listed file may fail without failing the run; its output is
# still printed. A listed file that passes fails the run, so the list never hides a fixed bug or a stale entry.
KNOWN="$ROOT/supabase/tests/known-failures.txt"
is_known() { [[ -f "$KNOWN" ]] && grep -v '^[[:space:]]*#' "$KNOWN" | awk '{print $1}' | grep -qx "$1"; }

pass=0; fail=0; known=0; failed=(); fixed=()
for f in "${files[@]}"; do
  path="$f"; [[ "$path" = /* ]] || path="$ROOT/$f"
  path="$(cd "$(dirname "$path")" && pwd)/$(basename "$path")"
  rel="${path#"$ROOT"/}"
  case "$path" in
    "$ROOT"/supabase/*) inside="$SRC/$rel" ;;
    *) docker exec "$DB" mkdir -p "$SRC/extra"; docker cp "$path" "$DB:$SRC/extra/" >/dev/null; inside="$SRC/extra/$(basename "$path")" ;;
  esac
  if out=$(psql_in -f "$inside" 2>&1 >/dev/null); then
    if is_known "$rel"; then
      fixed+=("$rel"); echo "PASS (listed as a known failure) $rel"
    else
      pass=$((pass + 1)); echo "ok   $rel"
    fi
    if [[ -n "${SQL_TESTS_VERBOSE:-}" && -n "$out" ]]; then echo "$out" | sed 's/^/     /'; fi
  elif is_known "$rel"; then
    known=$((known + 1)); echo "KNOWN FAIL $rel (see supabase/tests/known-failures.txt)"
    echo "$out" | sed 's/^/     /' | tail -20
  else
    fail=$((fail + 1)); failed+=("$rel"); echo "FAIL $rel"
    echo "$out" | sed 's/^/     /' | tail -40
  fi
done

echo "--- sql tests: $pass passed, $fail failed, $known known failures"
status=0
if [[ $fail -gt 0 ]]; then printf '  failed: %s\n' "${failed[@]}"; status=1; fi
if [[ ${#fixed[@]} -gt 0 ]]; then printf '  now passes, remove it from supabase/tests/known-failures.txt: %s\n' "${fixed[@]}"; status=1; fi
if [[ "${SQL_TESTS_KEEP:-0}" == 1 && "$STARTED" == 1 ]]; then echo "--- DB left running: container $DB (stop: supabase stop --no-backup --workdir $WORK)"; fi
exit $status
