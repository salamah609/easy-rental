#!/usr/bin/env bash
# Assembles the web app for the Android app (Capacitor webDir = www/): only the files the app loads.
# The website (GitHub Pages) keeps serving the repository root as before.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OUT="$ROOT/www"
rm -rf "$OUT"; mkdir -p "$OUT"
cp "$ROOT"/{index.html,style.css,i18n.js,config.js,manifest.webmanifest} "$OUT/"
cp -r "$ROOT/js" "$ROOT/vendor" "$ROOT/icons" "$OUT/"
rm -f "$OUT/js/book.js"   # the public booking portal stays on the website
# every script/stylesheet index.html references must be present
missing=0
for f in $(grep -oE '(src|href)="[^"#:]+"' "$OUT/index.html" | sed -E 's/^(src|href)="//; s/"$//'); do
  [ -e "$OUT/$f" ] || { echo "missing in www: $f"; missing=1; }
done
[ "$missing" = 0 ] || exit 1
echo "www ready: $(find "$OUT" -type f | wc -l) files, $(du -sh "$OUT" | cut -f1)"
