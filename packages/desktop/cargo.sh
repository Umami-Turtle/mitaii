#!/bin/sh
# cargo for the desktop app: its own target folder, few jobs, low priority.
#   packages/desktop/cargo.sh build --features driver
root=$(cd "$(dirname "$0")/../.." && pwd)
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$root/target/desktop}" TMPDIR="$root/target/tmp"
mkdir -p "$TMPDIR"
cd "$root/packages/desktop/src-tauri" || exit 1
command=$1
shift
exec nice -n 15 cargo "$command" -j "${JOBS:-3}" "$@"
