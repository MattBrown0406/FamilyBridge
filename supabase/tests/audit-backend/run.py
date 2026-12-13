"""Disposable PostgreSQL-only red/green test, never connects to a project.

Usage: python supabase/tests/audit-backend/run.py /path/to/node_modules/.bin/tsx
Requires Docker, the pinned Supabase PG image, and the project's installed tsx.
"""
import os
from pathlib import Path
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[3]
NAME = "familybridge-audit-backend-db"
IMAGE = "public.ecr.aws/supabase/postgres:17.6.1.143"
MIGRATION = "20261011000301_audit_crisis_atomicity_privacy.sql"
TSX = Path(sys.argv[1] if len(sys.argv) > 1 else ROOT / "node_modules/.bin/tsx").resolve()
if not TSX.is_file():
    raise SystemExit("Pass the path to the project's installed tsx executable")
if subprocess.run(["docker", "inspect", NAME], capture_output=True).returncode == 0:
    raise SystemExit(f"Refusing to touch existing container {NAME}; remove your own audit container explicitly first")


def sql(text, user="postgres"):
    result = subprocess.run(
        ["docker", "exec", "-i", NAME, "psql", "-X", "-qAt", "-U", user,
         "-d", "postgres", "-v", "ON_ERROR_STOP=1"],
        input=text, text=True, capture_output=True,
    )
    if result.returncode:
        raise RuntimeError(result.stderr)
    return result.stdout.strip()


def tests(expected_failures, filename="tests/audit-backend-crisis.test.ts", total=6):
    result = subprocess.run(
        [str(TSX), "--test", filename], cwd=ROOT,
        env={**os.environ, "FAMILYBRIDGE_AUDIT_DB": NAME, "NO_COLOR": "1"},
        text=True, capture_output=True,
    )
    print(result.stdout, result.stderr, flush=True)
    # Assert exact outcomes, so an infrastructure error cannot masquerade as RED.
    import re
    fail = re.search(r"(?:ℹ|#) fail (\d+)", result.stdout)
    passed = re.search(r"(?:ℹ|#) pass (\d+)", result.stdout)
    assert fail and int(fail[1]) == expected_failures, "Unexpected failure count"
    assert passed and int(passed[1]) == total - expected_failures, "Unexpected pass count"
    assert (result.returncode != 0) == bool(expected_failures)


subprocess.run(["docker", "run", "-d", "--name", NAME, "--network", "none",
                "-e", "POSTGRES_PASSWORD=local-audit-only", IMAGE], check=True)
try:
    for _ in range(90):
        # The image's temporary initialization server accepts Unix sockets before
        # a restart. TCP readiness identifies the final server instead.
        ready = subprocess.run(["docker", "exec", NAME, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"], capture_output=True)
        if ready.returncode == 0:
            break
        time.sleep(1)
    else:
        raise RuntimeError("Disposable PostgreSQL failed readiness")

    # The standalone DB image initializes Auth but not Storage service migrations.
    # Minimal prerequisite tables allow app SQL replay. These are NOT a Storage
    # API/schema equivalence test, and no tests below concern storage behavior.
    sql("""
      create table storage.buckets(id text primary key,name text,public boolean,
        file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(id uuid primary key default gen_random_uuid(),bucket_id text,name text);
      create function storage.foldername(text) returns text[] language sql as
        $$ select string_to_array($1,'/'); $$;
      grant all on storage.buckets,storage.objects to postgres;
      alter table storage.objects owner to postgres;
    """, "supabase_admin")
    files = sorted((ROOT / "supabase/migrations").glob("*.sql"))
    versions = [f.name.split("_")[0] for f in files]
    assert len(set(versions)) == len(versions), "Duplicate migration prefixes"
    # Replay only the historical baseline for these red/green tests. Later releases have their own
    # prerequisites and are exercised by scripts/sql-tests.sh against the complete Supabase schema.
    second = ROOT / "supabase/migrations/20261011000302_second_audit_active_finance_votes.sql"
    prior = files[:files.index(second)]
    assert prior[-1].name == MIGRATION
    for path in prior[:-1]:
        sql(path.read_text())
        print("REPLAY", path.name, flush=True)
    print("BASELINE: expecting four security/integrity regression failures", flush=True)
    tests(4)
    sql(prior[-1].read_text())
    print("FIXED: expecting all six tests to pass", flush=True)
    tests(0)
    print("SECOND AUDIT BASELINE: expecting two finance eligibility failures", flush=True)
    tests(2, "tests/second-audit-finance.test.ts", 3)
    sql(second.read_text())
    tests(0, "tests/second-audit-finance.test.ts", 3)
    tests(0)
    assert sql("select count(*) from families") == "0", "Fixture cleanup failed"
    print("Verified: SQL replay; SOS RED 4/6 then GREEN 6/6; finance RED 2/3 then GREEN 3/3; final SOS 6/6; no family fixtures left", flush=True)
finally:
    subprocess.run(["docker", "rm", "-f", NAME], check=True)
