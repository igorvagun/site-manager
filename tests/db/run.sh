#!/usr/bin/env bash
# Checks the database access rules: loads a Supabase stand-in, supabase/schema.sql (twice, it must be re-runnable)
# and tests/db/rls.test.sql into an EMPTY PostgreSQL database. Never point this at a real project.
# Usage: DATABASE_URL=postgres://postgres@localhost:5432/postgres tests/db/run.sh
set -euo pipefail
cd "$(dirname "$0")/../.."
: "${DATABASE_URL:?set DATABASE_URL to an empty test database}"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f tests/db/supabase-stub.sql
PGOPTIONS="-c client_min_messages=warning" psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/schema.sql
PGOPTIONS="-c client_min_messages=warning" psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -f supabase/schema.sql
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -o /dev/null -f tests/db/rls.test.sql
