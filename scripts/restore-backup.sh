#!/usr/bin/env bash
# Restore an encrypted nightly backup into the LOCAL Supabase stack and print row counts.
# Usage: scripts/restore-backup.sh <file.dump.gpg>
# Needs: gpg, pg_restore and psql (version 17), Docker and the local stack's CLI (npx supabase).
# The passphrase is asked for by gpg itself; it is never taken as an argument.
set -euo pipefail

if [ "$#" -ne 1 ] || [ ! -f "$1" ]; then
  echo "Usage: $0 <file.dump.gpg>" >&2
  exit 2
fi

LOCAL_DB="postgresql://postgres:postgres@127.0.0.1:54322/postgres"
# pg_restore --disable-triggers needs a superuser; the local stack's postgres role is not one.
LOCAL_ADMIN_DB="postgresql://supabase_admin:postgres@127.0.0.1:54322/postgres"
workdir="$(mktemp -d)"
trap 'rm -rf "$workdir"' EXIT
dump="$workdir/mllb.dump"

echo "Decrypting (gpg will ask for the passphrase)..."
gpg --decrypt --output "$dump" "$1"

echo "Resetting the local database without the seed..."
npx --yes supabase@2.122.0 db reset --no-seed

echo "Restoring data..."
# A few errors are normal (for example Supabase-owned objects); report them but still print counts.
if ! pg_restore --data-only --disable-triggers --no-owner --dbname "$LOCAL_ADMIN_DB" "$dump"; then
  echo "WARNING: pg_restore reported errors; check the row counts below." >&2
fi

echo "Row counts:"
psql "$LOCAL_DB" -v ON_ERROR_STOP=1 -c "
select 'leagues' as table_name, count(*) from public.leagues
union all select 'games', count(*) from public.games
union all select 'players', count(*) from public.players
union all select 'profiles', count(*) from public.profiles
union all select 'league_memberships', count(*) from public.league_memberships
union all select 'auth.users', count(*) from auth.users;"
