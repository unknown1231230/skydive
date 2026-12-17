#!/bin/bash
# Run on a Mac with Xcode's command line tools and CMake.
set -euo pipefail
cd "$(dirname "$0")/.."
arch="${ARCH:-arm64}"
mkdir -p native/build build
swiftc -O -target "$arch-apple-macos12.0" native/desk.swift -o native/build/desk
if [ ! -x native/build/whisper-server ]; then
  rm -rf build/whisper-src
  git clone --quiet --depth 1 --branch b5907 https://github.com/ggml-org/whisper.cpp build/whisper-src
  cmake -S build/whisper-src -B build/whisper-src/out -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_OSX_ARCHITECTURES="$arch" -DCMAKE_OSX_DEPLOYMENT_TARGET=12.0 \
    -DBUILD_SHARED_LIBS=OFF -DGGML_METAL_EMBED_LIBRARY=ON -DGGML_NATIVE=OFF \
    -DWHISPER_BUILD_TESTS=OFF -DWHISPER_SDL2=OFF >/dev/null
  cmake --build build/whisper-src/out --target whisper-server -j "$(sysctl -n hw.ncpu)" >/dev/null
  cp build/whisper-src/out/bin/whisper-server native/build/whisper-server
fi
node scripts/parts.js darwin
npx electron-builder --mac dmg zip --"$arch" --publish never
