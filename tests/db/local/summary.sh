#!/usr/bin/env bash
# Prints the per-category catalog fingerprint of the running local database (compare with production's).
W="${PGWORK:-/tmp/er-localdb}"; P="${PGPORT_LOCAL:-54329}"
{ cat "$(dirname "$0")/fingerprint.sql"; echo "${1:-select k, count(*) cnt, md5(string_agg(n || '=' || h, ';' order by n)) h from (select * from objs) o group by k order by k}"; } \
  | sed 's/^select k, n, md5(v) h from objs$/, fp as (select k, n, md5(v) h from objs)/' \
  | sed 's/(select \* from objs) o/fp o/' \
  | psql -X -A -F ' ' -t -h "$W" -p "$P" -U postgres -d postgres
