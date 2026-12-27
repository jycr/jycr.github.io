#!/bin/sh
set -eu
cd "$(dirname "$0")"
if command -v rsvg-convert >/dev/null 2>&1; then
  rsvg-convert --width 192 --height 192 icon.svg > icon-192.png
  rsvg-convert --width 512 --height 512 icon.svg > icon-512.png
  rsvg-convert --width 180 --height 180 icon.svg > apple-touch-icon.png
elif command -v sips >/dev/null 2>&1; then
  sips -s format png -z 192 192 icon.svg --out icon-192.png >/dev/null
  sips -s format png -z 512 512 icon.svg --out icon-512.png >/dev/null
  sips -s format png -z 180 180 icon.svg --out apple-touch-icon.png >/dev/null
else
  echo "Installez librsvg (rsvg-convert) ou lancez ce script sur macOS (sips)." >&2
  exit 1
fi
echo "Icônes PNG générées dans icons/."
