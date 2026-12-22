#!/bin/sh
# Runs one browser check in a free slot, beside at most one other:
#
#   packages/e2e/slot.sh wave7-lang firefox [--only names] [--shots dir]
#
# For several people (or agents) working in this checkout at the same time. Each slot has its own
# browser and site ports and its own copy of the build, so nobody waits for another's whole run:
# only the builds queue (lib/build.mjs takes target/.wxt.lock for them). Waits its turn when both
# slots are taken, first come first served. The time limit (E2E_TIMEOUT, default 1200 s) starts once
# the slot is free. wave10-mining needs fixed ports, so it uses no slot but a lock of its own.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
[ $# -ge 2 ] || { echo "usage: slot.sh <check> <chromium|firefox> [options]" >&2; exit 2; }
check=$(basename "$1" .mjs); shift
[ -f "$ROOT/packages/e2e/$check.mjs" ] || { echo "no such check: $check" >&2; exit 2; }
export TMPDIR="$ROOT/target/tmp" E2E_NO_GPU="${E2E_NO_GPU:-1}"
mkdir -p "$TMPDIR"
cd "$ROOT" || exit 2
if [ "$check" = wave10-mining ]; then
  slot=mining n=3
  exec 9>target/.e2e-slot-mining.lock; flock 9
else
  # Only the first in the queue looks for a slot; the kernel hands the queue on in order.
  exec 8>target/.e2e-queue.lock; flock 8
  slot=
  while [ -z "$slot" ]; do
    for s in 1 2; do
      exec 9>"target/.e2e-slot-$s.lock"
      if flock -n 9; then slot=$s; break; fi
    done
    [ -n "$slot" ] || sleep 1
  done
  exec 8>&-
  n=$slot
fi
export E2E_CDP_PORT=$((9420 + n)) E2E_RDP_PORT=$((6120 + n)) E2E_SITE_PORT=$((25000 + n * 1000))
export E2E_BUILD_RUN="slot-$$-$(date +%s)" E2E_BUILD_SLOT="slot$slot-"
# A crash or the time limit can leave this slot's browser running.
sweep() { pkill -f "[r]emote-debugging-port=$E2E_CDP_PORT "; pkill -f "[s]tart-debugger-server $E2E_RDP_PORT "; }
trap 'sweep; exit 143' TERM INT HUP
sweep
# The children do not inherit the lock, or a browser left over would keep the slot.
timeout -k 10 "${E2E_TIMEOUT:-1200}" node "packages/e2e/$check.mjs" "$@" 9>&-
code=$?
sweep
exit $code
