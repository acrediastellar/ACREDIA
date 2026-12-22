#!/usr/bin/env bash
# Build the contract and optimize it in place, so the tests, CI and every
# deployment use the same file. Needs cargo and Node.js (for npx).
#
# A plain `cargo build` leaves an unoptimized file at the same path, which
# costs roughly twice as much to deploy. Always run this before deploying.
set -euo pipefail
cd "$(dirname "$0")/.."

BINARYEN_VERSION=132.0.0 # pinned: another version changes the WASM hash
WASM=target/wasm32v1-none/release/acredia_stellar.wasm

cargo build --locked --release --target wasm32v1-none

# Write a new file and rename it over the build output: cargo hard-links that
# output to its cache, so writing in place would corrupt the cache.
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
npx --yes --package="binaryen@${BINARYEN_VERSION}" wasm-opt \
  -Oz --converge --mvp-features --enable-mutable-globals \
  "$WASM" -o "$tmp/out.wasm"
before=$(wc -c < "$WASM")
cp "$tmp/out.wasm" "$WASM.tmp"
mv "$WASM.tmp" "$WASM"

echo "WASM:   $(pwd)/$WASM"
echo "Size:   $before -> $(wc -c < "$WASM") bytes"
echo "SHA256: $(sha256sum "$WASM" 2>/dev/null || shasum -a 256 "$WASM")"
