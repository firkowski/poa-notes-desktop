#!/bin/sh
# Puts everything that belongs in a release into dist/poa-notes-desktop-<version>.zip.
set -eu
cd "$(dirname "$0")"

version=$(sed -n 's/.*"version-name": "\(.*\)".*/\1/p' extension/metadata.json)
name=poa-notes-desktop-$version
uuid=poa-notes@firkowski.github.io

rm -rf dist
mkdir -p "dist/$name/extension"
cp -RL extension/. "dist/$name/extension"
cp LICENSE "dist/$name/extension"
glib-compile-schemas --strict "dist/$name/extension/schemas"
(cd "dist/$name/extension" && zip -qr "../$uuid.shell-extension.zip" .)
rm -r "dist/$name/extension"

cp -RL app "dist/$name/app"
cp LICENSE "dist/$name/app"
echo "$version" > "dist/$name/app/VERSION"
glib-compile-schemas --strict "dist/$name/app/schemas"

cp install.sh README.md CHANGELOG.md LICENSE "dist/$name"
(cd dist && zip -qr "$name.zip" "$name")
echo "dist/$name.zip"
