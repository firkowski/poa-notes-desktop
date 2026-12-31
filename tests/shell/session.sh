#!/bin/sh
# Runs a command inside a throwaway GNOME Shell without a screen: session.sh <command> [arguments…]
# Needs gnome-shell, gjs and python3-dbusmock. Nothing touches the real session or its settings.
set -eu

HOME=$(mktemp -d)
export HOME
export XDG_RUNTIME_DIR="$HOME/run" XDG_DATA_HOME="$HOME/data" XDG_CONFIG_HOME="$HOME/config"
export LIBGL_ALWAYS_SOFTWARE=1 GDK_BACKEND=wayland WAYLAND_DISPLAY=wayland-poa
unset DISPLAY
mkdir -m 700 "$XDG_RUNTIME_DIR"
mkdir "$XDG_DATA_HOME" "$XDG_CONFIG_HOME"

if [ -n "${POA_SOURCE:-}" ]; then
    target="$XDG_DATA_HOME/gnome-shell/extensions/$POA_EXTENSIONS"
    mkdir -p "$target"
    cp -RL "$POA_SOURCE/." "$target"
    glib-compile-schemas "$target/schemas"
fi

# GNOME Shell asks the login service about the session, so it gets a pretend one on a private bus.
cat > "$HOME/system.conf" <<CONF
<busconfig>
  <type>system</type>
  <listen>unix:path=$HOME/system-bus</listen>
  <policy context="default"><allow send_destination="*"/><allow receive_sender="*"/><allow own="*"/></policy>
</busconfig>
CONF
export DBUS_SYSTEM_BUS_ADDRESS="unix:path=$HOME/system-bus"
dbus-daemon --config-file="$HOME/system.conf" --nofork --nopidfile &
bus=$!
trap 'kill $bus $(jobs -p) 2>/dev/null || true; rm -rf "$HOME"' EXIT
while [ ! -S "$HOME/system-bus" ]; do sleep 0.1; done
python3 -m dbusmock --system --template logind > /dev/null &
gdbus wait --system --timeout 10 org.freedesktop.login1

dbus-run-session -- sh -eu -c '
    gsettings set org.gnome.shell welcome-dialog-last-shown-version 999
    gsettings set org.gnome.shell disable-extension-version-validation true
    gsettings set org.gnome.shell enabled-extensions "['"'"'${POA_EXTENSIONS:-}'"'"']"
    gsettings set org.gnome.desktop.interface enable-animations false
    gnome-shell --headless --wayland --no-x11 --unsafe-mode --wayland-display $WAYLAND_DISPLAY \
        --virtual-monitor 1280x800 > "$HOME/shell.log" 2>&1 &
    shell=$!
    status=0
    "$@" || status=$?
    [ -z "${POA_LOG:-}" ] || cp "$HOME/shell.log" "$POA_LOG"
    kill $shell
    exit $status
' sh "$@"
