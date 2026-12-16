#!/usr/bin/env bash
# Package VLC TV Web App as a .wgt for Samsung Tizen TV.
#
# Output: dist/madebypatk-vlctv.wgt
#
# Sign the resulting .wgt with your Samsung distributor cert before installing.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${ROOT}/tizen-web-vlc"
OUT="${ROOT}/dist/madebypatk-vlcweb.wgt"

mkdir -p "${ROOT}/dist"
rm -f "${OUT}"

cd "${SRC}"
zip -rq "${OUT}" \
    config.xml \
    index.html \
    icon.png \
    ko-fi-qr.webp \
    css \
    js \
    service

ls -lh "${OUT}"
echo ""
echo "Sign and install:"
echo "  sdb connect <tv-ip>"
echo "  sdb install ${OUT}"
