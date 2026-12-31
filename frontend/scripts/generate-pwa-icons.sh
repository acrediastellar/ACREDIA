#!/bin/bash
# generate-pwa-icons.sh - Regenerates every bitmap version of the logo from the
# two vector masters. Requires rsvg-convert (librsvg) and ImageMagick 7.
#
#   public/logo.svg    the full emblem, used at 28px and larger
#   src/app/icon.svg   the plain shield, for places too small for the emblem
#                      (Next.js also serves it as the browser tab icon)
#
# Outputs:
#   public/logo.png                     512x512, link previews, wallet prompt, README
#   src/app/favicon.ico                 16, 32 and 48px, for browsers without SVG icons
#   src/app/apple-icon.png              180x180, iPhone and iPad home screen
#   public/icons/icon-192.png           192x192, manifest purpose "any"
#   public/icons/icon-512.png           512x512, manifest purpose "any"
#   public/icons/icon-maskable-512.png  512x512, manifest purpose "maskable"
#
# tests/seo-assets.test.ts reads each file's header and fails if its real
# dimensions stop matching what is declared.

set -euo pipefail

cd "$(dirname "$0")/.."

LOGO="public/logo.svg"
MARK="src/app/icon.svg"
NAVY="#0a2540"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p public/icons

# tile <size> <shield percent> <output>: the shield centered on a navy square.
tile() {
    local content=$(($1 * $2 / 100))
    rsvg-convert -w "$content" -h "$content" "$MARK" -o "$TMP/tile.png"
    magick -size "${1}x${1}" "xc:$NAVY" "$TMP/tile.png" -gravity center -composite \
        -strip -define png:color-type=2 "$3"
}

rsvg-convert -w 512 -h 512 "$LOGO" -o "$TMP/logo.png"
magick "$TMP/logo.png" -strip -define png:compression-level=9 public/logo.png

for size in 16 32 48; do
    rsvg-convert -w "$size" -h "$size" "$MARK" -o "$TMP/favicon-$size.png"
done
magick "$TMP"/favicon-{16,32,48}.png src/app/favicon.ico

# iOS rounds the corners itself and paints transparency black, so this one is a
# full square.
tile 180 76 src/app/apple-icon.png

# "any" icons are shown as they are, so they carry their own rounded corners.
for size in 192 512; do
    radius=$((size * 22 / 100))
    tile "$size" 78 "$TMP/any.png"
    magick "$TMP/any.png" -alpha set \
        \( -size "${size}x${size}" xc:none -fill white \
           -draw "roundrectangle 0,0 $((size - 1)),$((size - 1)) ${radius},${radius}" \) \
        -compose DstIn -composite \
        -strip -define png:color-type=6 "public/icons/icon-${size}.png"
done

# Android may crop a maskable icon to any shape inside a circle of radius 40% of
# the tile, so the shield stays well within it.
tile 512 60 public/icons/icon-maskable-512.png

magick identify -format "%f %wx%h\n" public/logo.png src/app/favicon.ico src/app/apple-icon.png public/icons/*.png
