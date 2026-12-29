#!/bin/sh
set -eu

assets=$(cd "$(dirname "$0")/../assets" && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/HWStorage-icon.XXXXXX")
trap 'rm -r "$work"' EXIT
icons="$work/HWStorage.iconset"
mkdir "$icons"

# macOS iconutil expects separate files for each logical size and display scale.
for size in 16 32 128 256 512; do
  name="$icons/icon_${size}x${size}"
  rsvg-convert -w "$size" -o "$name.png" "$assets/HWStorage.svg"
  rsvg-convert -w "$((size * 2))" -o "$name@2x.png" "$assets/HWStorage.svg"
done
iconutil -c icns "$icons" -o "$work/HWStorage.icns"
mv "$work/HWStorage.icns" "$assets/HWStorage.icns"
