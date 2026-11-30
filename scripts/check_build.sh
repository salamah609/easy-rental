#!/usr/bin/env bash
# "Build" check for the static site (no compile step): every file the pages and the offline cache reference exists,
# and every JavaScript file parses.
set -euo pipefail
cd "$(dirname "$0")/.."
status=0
refs=$( { grep -ohE '(src|href)="[^"#:?]+\.(js|css|webmanifest|png|svg|html)"' index.html book.html | sed -E 's/^(src|href)="//; s/"$//';
          sed -n '/^const SHELL/,/];/p' sw.js | grep -oE '"[^"]+"' | tr -d '"' | grep -v '^\./$'; } | sort -u)
for r in $refs; do [ -f "$r" ] || { echo "MISSING $r"; status=1; }; done
for f in js/*.js i18n.js config.js sw.js; do node --check "$f" || { echo "SYNTAX $f"; status=1; }; done
for f in vendor/pdf-lib.min.js vendor/fontkit.umd.min.js vendor/fonts/Cairo-Regular.ttf vendor/fonts/Cairo-Bold.ttf vendor/leaflet/leaflet.js vendor/leaflet/leaflet.css; do
  [ -s "$f" ] || { echo "MISSING lazy-loaded $f"; status=1; }; done
[ $status = 0 ] && echo "build check: $(echo "$refs" | wc -w) referenced files present, all scripts parse"
exit $status
