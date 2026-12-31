#!/bin/sh
# Tests the extension in a real GNOME Shell without a screen: tests/shell/run.sh [script.js]
set -eu
here=$(cd "$(dirname "$0")" && pwd)
export POA_EXTENSIONS=poa-notes@firkowski.github.io
export POA_SOURCE="$here/../../extension"
POA_REPOSITORY=$(cd "$here/../.." && pwd)
export POA_REPOSITORY
POA_SCHEMAS=$(mktemp -d)
export POA_SCHEMAS
POA_LOG=${POA_LOG:-$POA_SCHEMAS/shell.log}
export POA_LOG
glib-compile-schemas --strict --targetdir="$POA_SCHEMAS" "$POA_SOURCE/schemas"

status=0
"$here/session.sh" gjs -m "$here/${1:-dropdown.js}" || status=$?
# Anything the extension complained about counts, even if every step worked.
# Except "ensure_style", a mistake in the dash of GNOME 51 when a new app is installed.
if grep -E 'poa-notes@|JS ERROR' "$POA_LOG" | grep -v 'ensure_style.*firstIcon'; then status=1; fi
[ $status = 0 ] || { echo "The log of GNOME Shell:"; tail -n 40 "$POA_LOG"; }
rm -rf "$POA_SCHEMAS"
exit $status
