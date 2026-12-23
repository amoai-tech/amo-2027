#!/usr/bin/env bash
# Generate public-schema types atomically: never truncate the committed file on failure.
set -euo pipefail
tmp="$(mktemp "${TMPDIR:-/tmp}/amo-db-types.XXXXXX")"
trap 'rm -f "$tmp"' EXIT
supabase gen types --lang typescript --schema public > "$tmp"
chmod 644 "$tmp"
mv "$tmp" src/lib/supabase/database.types.ts
