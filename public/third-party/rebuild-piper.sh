#!/usr/bin/env bash
set -euo pipefail

if [[ ${1:-} != --inside-container ]]; then
  if [[ $# != 1 ]]; then
    echo "Usage: bash rebuild-piper.sh OUTPUT_DIRECTORY" >&2
    exit 2
  fi

  mkdir -p -- "$1"
  exec docker run --rm --platform linux/amd64 \
    --mount "type=bind,src=$(realpath -- "$0"),dst=/rebuild-piper.sh,readonly" \
    --mount "type=bind,src=$(realpath -- "$1"),dst=/output" \
    emscripten/emsdk@sha256:766c74500cac2e1060ca0590d9b4352db2de72651a6afb8049f6288820e1dc2a \
    bash /rebuild-piper.sh --inside-container "$(id -u)" "$(id -g)"
fi

apt-get update -qq
apt-get install -y --no-install-recommends \
  autoconf automake libtool pkg-config ca-certificates curl unzip

modules=/wasm/modules
mkdir -p "$modules/espeak-ng" "$modules/piper-phonemize"
espeak_data=8593723f10cfd9befd50de447f14bf0a9d2a14a4
espeak_wasm=0f65aa301e0d6bae5e172cc74197d32a6182200f
phonemizer=cfff8e52ebaea37c7e953ae2d06b174acb827ac4

curl -fsSL "https://codeload.github.com/rhasspy/espeak-ng/tar.gz/$espeak_data" |
  tar -xz --strip-components=1 -C "$modules/espeak-ng"
curl -fsSL "https://codeload.github.com/wide-video/piper-phonemize/tar.gz/$phonemizer" |
  tar -xz --strip-components=1 -C "$modules/piper-phonemize"
curl -fsSL "https://codeload.github.com/rhasspy/espeak-ng/zip/$espeak_wasm" -o /tmp/espeak-ng.zip

cd "$modules/espeak-ng"
./autogen.sh
./configure
make -j4

# Let the eSpeak compatibility headers define the wide-character predicates.
sed -i -E 's/int\s+(iswalnum|iswalpha|iswblank|iswcntrl|iswgraph|iswlower|iswprint|iswpunct|iswspace|iswupper|iswxdigit)\(wint_t\);/\/\/\0/g' \
  "$EMSDK/upstream/emscripten/cache/sysroot/include/wchar.h"

cd "$modules/piper-phonemize"
sed -i "s#https://github.com/rhasspy/espeak-ng/archive/$espeak_wasm.zip#/tmp/espeak-ng.zip#" CMakeLists.txt
emmake cmake -Bbuild -DCMAKE_INSTALL_PREFIX=install \
  -DCMAKE_TOOLCHAIN_FILE="$EMSDK/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake" \
  -DBUILD_TESTING=OFF \
  '-DCMAKE_CXX_FLAGS=-O3 -s INVOKE_RUN=0 -s MODULARIZE=1 -s EXPORT_NAME=createPiperPhonemize -s EXPORTED_FUNCTIONS=[_main] -s EXPORTED_RUNTIME_METHODS=[callMain,FS] --preload-file /wasm/modules/espeak-ng/espeak-ng-data@/espeak-ng-data'

espeak_source=build/e/src/espeak_ng_external
if ! emmake cmake --build build --config Release; then
  # Install the native language data instead of executing a WASM program in CMake.
  sed -i 's|include(cmake/data.cmake)|add_custom_target(data)\ninstall(DIRECTORY "/wasm/modules/espeak-ng/espeak-ng-data" DESTINATION share)|' \
    "$espeak_source/CMakeLists.txt"
  sed -i 's/using namespace std/\/\/\0/g' "$espeak_source/src/speechPlayer/src/speechWaveGenerator.cpp"
  emmake cmake --build build --config Release
fi

for extension in data js wasm; do
  install -m 0644 -o "$2" -g "$3" "build/piper_phonemize.$extension" /output/
done
