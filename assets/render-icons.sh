#!/usr/bin/env sh
# Writes the extension's icons from assets/icon.svg (assets/icon-16.svg for 16 px) with rsvg-convert.
# WXT finds public/icon/<size>.png by itself. assets/store-icon-128.png is the Chrome Web Store icon:
# the mark at 96 px inside 16 px of clear space, as the store asks.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
out="$here/../packages/extension/public/icon"
mkdir -p "$out"
rsvg-convert -w 16 -h 16 "$here/icon-16.svg" -o "$out/16.png"
for size in 32 48 96 128; do
  rsvg-convert -w "$size" -h "$size" "$here/icon.svg" -o "$out/$size.png"
done
rsvg-convert -w 96 -h 96 "$here/icon.svg" -o "$here/.store-mark.png"
magick -size 128x128 xc:none "$here/.store-mark.png" -geometry +16+16 -composite "$here/store-icon-128.png"
rm "$here/.store-mark.png"
