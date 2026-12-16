#!/usr/bin/env bash
# Backup and restore drill (docs/operations.md). Dumps SOURCE_URL with pg_dump
# (read-only), restores into a new database on the same server marked
# si:disposable, and compares every public table's row count and content hash,
# the row-level security policies and the app_* functions. Drops the restored
# copy afterwards unless KEEP=1. Roles are cluster-wide and not in the dump:
# on a new server, restore `pg_dumpall --roles-only` first.
#
#   scripts/restore-drill.sh postgres://user:pass@host:port/dbname
set -euo pipefail
SOURCE_URL=${1:?usage: restore-drill.sh SOURCE_URL}
SERVER_URL=${SOURCE_URL%/*}
TARGET=restore_drill_$(date +%Y%m%d%H%M%S)
TARGET_URL=$SERVER_URL/$TARGET
DUMP=$(mktemp -d)/drill.dump

fingerprint() {
  psql "$1" -Atq -v ON_ERROR_STOP=1 <<'SQL'
select 'table ' || c.relname || ' ' ||
  (xpath('/row/n/text()', query_to_xml(format('select count(*) as n from %I', c.relname), false, true, '')))[1]::text || ' ' ||
  coalesce((xpath('/row/h/text()', query_to_xml(format('select md5(string_agg(t::text, ''|'' order by t::text)) as h from %I t', c.relname), false, true, '')))[1]::text, '-')
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind = 'r' order by c.relname;
select 'policies ' || count(*) from pg_policies where schemaname = 'public';
select 'rls ' || string_agg(relname, ',' order by relname) from pg_class where relrowsecurity and relnamespace = 'public'::regnamespace;
select 'function ' || p.proname || ' definer=' || p.prosecdef from pg_proc p where p.proname like 'app\_%' order by 1;
select 'migrations ' || count(*) from drizzle.__drizzle_migrations;
select 'extensions ' || string_agg(extname || ' ' || extversion, ',' order by extname) from pg_extension;
SQL
}

started=$(date +%s)
pg_dump --format=custom --no-password --file "$DUMP" "$SOURCE_URL"
dumped=$(date +%s)
psql "$SERVER_URL/postgres" -qc "create database $TARGET" -c "comment on database $TARGET is 'si:disposable'"
pg_restore --no-password --exit-on-error --dbname "$TARGET_URL" "$DUMP"
restored=$(date +%s)

fingerprint "$SOURCE_URL" > "$DUMP.source"
fingerprint "$TARGET_URL" > "$DUMP.restored"
if diff -u "$DUMP.source" "$DUMP.restored"; then result=identical; else result=DIFFERENT; fi
echo "{\"result\":\"$result\",\"tables\":$(grep -c '^table ' "$DUMP.source"),\"dumpBytes\":$(wc -c < "$DUMP" | tr -d ' '),\"dumpSeconds\":$((dumped - started)),\"restoreSeconds\":$((restored - dumped))}"
[ "${KEEP:-}" = 1 ] || psql "$SERVER_URL/postgres" -qc "drop database $TARGET"
rm -rf "$(dirname "$DUMP")"
[ "$result" = identical ]
