#!/bin/sh
# Installs Poa for the current user, or updates it. No root needed.
#   ./install.sh            install or update
#   ./install.sh --remove   remove; notes stay where they are
set -eu
cd "$(dirname "$0")"
uuid=poa-notes@firkowski.github.io
id=io.github.firkowski.PoaNotes
data=${XDG_DATA_HOME:-$HOME/.local/share}
app=$data/poa-notes-desktop

# GNOME only knows a new extension after the next login, so it can't simply be told to turn it on.
switch() {
    gjs -c '
        const [uuid, on] = ARGV;
        const shell = new imports.gi.Gio.Settings({schema_id: "org.gnome.shell"});
        for (const [key, wanted] of [["enabled-extensions", on === "on"], ["disabled-extensions", false]]) {
            const others = shell.get_strv(key).filter(it => it !== uuid);
            shell.set_strv(key, wanted ? [...others, uuid] : others);
        }
        imports.gi.Gio.Settings.sync();
    ' "$uuid" "$1"
}

for command in gnome-extensions gjs; do
    command -v $command > /dev/null || { echo "Poa needs GNOME 46 or newer ($command is missing)." >&2; exit 1; }
done

if [ "${1:-}" = --remove ]; then
    switch off
    # Not with gnome-extensions, which only removes what GNOME has already found at login.
    rm -rf "$data/gnome-shell/extensions/$uuid" "$app"
    rm -f "$data/applications/$id.desktop" "$data/icons/hicolor/scalable/apps/$id.svg"
    echo "Poa is removed. Your notes are untouched."
    exit
fi

major=$(gnome-shell --version | sed 's/[^0-9]*\([0-9]*\).*/\1/')
[ "$major" -ge 46 ] || { echo "Poa needs GNOME 46 or newer, this is GNOME $major." >&2; exit 1; }

if [ ! -f "$uuid.shell-extension.zip" ]; then
    # Run from the source code rather than from a release.
    archive=$(./build.sh)
    exec "./${archive%.zip}/install.sh"
fi
gnome-extensions install --force "$uuid.shell-extension.zip"
switch on

rm -rf "$app"
mkdir -p "$data/applications" "$data/icons/hicolor/scalable/apps"
cp -R app "$app"
mv "$app/$id.svg" "$data/icons/hicolor/scalable/apps"
sed "s|@APP@|$app|" "$app/$id.desktop" > "$data/applications/$id.desktop"
rm "$app/$id.desktop"

echo "Poa is installed. You can open Poa Notes right away."
echo "For the list in the top bar, log out and in again."
