#!/usr/bin/env bash
# designc showcase: the Fares sample with a spend history, so a demo needs no live build, no keys and no Docker.
# Usage: ./run.sh prepare | rehearse | app | change | reset
# Everything happens in a scratch copy (default /tmp/designc-showcase); this folder is never modified.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
APP="$(cd "$HERE/../.." && pwd)"
WORK="${WORK:-/tmp/designc-showcase}"
REG="$WORK/registry"; CODE="$WORK/codebase"

prepare() {
  rm -rf "$WORK"; mkdir -p "$WORK"
  cp -a "$HERE/registry" "$REG"; cp -a "$HERE/../fares-e2e/codebase" "$CODE"
  git -C "$CODE" init -q -b main
  git -C "$CODE" -c user.name=demo -c user.email=demo@example.invalid add -A
  git -C "$CODE" -c user.name=demo -c user.email=demo@example.invalid commit -qm "Fares sample baseline"
  echo "Scratch copy ready in $WORK"
}

stage="${1:-}"
case "$stage" in
  prepare|reset) prepare ;;
  rehearse)
    # What the freeze confirmation will say after the live change, computed without the app.
    node "$HERE/rehearse.js" "${2:-$HERE/registry}"
    ;;
  app)
    [ -d "$REG" ] || prepare
    cd "$APP" && npx electron . "$REG"
    ;;
  change)
    # Fallback for the live edit: adds live/relationships.dsl to the scratch model. The app picks the file change up.
    [ -d "$REG" ] || { echo "Run ./run.sh prepare first."; exit 1; }
    M="$REG/model/workspace.dsl"
    grep -q '"Reads booking status"' "$M" && { echo "The change is already in $M."; exit 0; }
    python3 - "$M" "$HERE/live/relationships.dsl" <<'PY'
import re, sys
m, add = sys.argv[1], open(sys.argv[2]).read()
t = open(m).read()
new = re.sub(r'\n  \}\n\}\s*$', '\n' + add + '  }\n}\n', t)
if new == t: sys.exit('Could not find the end of the model block.')
open(m, 'w').write(new)
PY
    echo "Added the DEMO-1301 relationships to $M. Freeze the handover in the app to see the forecast."
    ;;
  *) sed -n 2,4p "$0"; exit 2 ;;
esac
