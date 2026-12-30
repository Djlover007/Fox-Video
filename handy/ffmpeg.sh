#!/usr/bin/env bash
# Baut ein kleines FFmpeg (LGPL, ohne fremde Bibliotheken), das alte Videoformate in ein fuer Android lesbares MP4 umwandelt.
# Aufruf: ffmpeg.sh ZIELORDNER ABI...      ABI "host" baut zum Testen fuer diesen Rechner
set -euo pipefail
OUT=$1; shift; TAG=n7.1.3; SRC=${FF_SRC:-${RUNNER_TEMP:-/tmp}/ffmpeg-src}
[ -d "$SRC" ] || git clone -q --depth 1 -b $TAG https://github.com/FFmpeg/FFmpeg "$SRC"
for ABI in "$@"; do
  [ -f "$OUT/$ABI/libffmpeg.so" ] && continue
  B="$SRC-$ABI"; rm -rf "$B"; mkdir -p "$B" "$OUT/$ABI"; X=()
  if [ "$ABI" != host ]; then
    T="$NDK/toolchains/llvm/prebuilt/linux-x86_64/bin"
    case $ABI in
      arm64-v8a) A=aarch64; C=aarch64-linux-android26 ;;
      armeabi-v7a) A=arm; C=armv7a-linux-androideabi26; X+=(--cpu=armv7-a --enable-neon) ;;
      x86_64) A=x86_64; C=x86_64-linux-android26; X+=(--disable-x86asm) ;;
    esac
    X+=(--enable-cross-compile --target-os=android --arch=$A --cc="$T/$C-clang" --cxx="$T/$C-clang++" --ar="$T/llvm-ar" --nm="$T/llvm-nm" --ranlib="$T/llvm-ranlib" --strip="$T/llvm-strip" --extra-ldflags="-Wl,-z,max-page-size=16384" --enable-pic)
  else X+=(--disable-x86asm); fi
  (cd "$B" && "$SRC/configure" "${X[@]}" --disable-autodetect --enable-zlib --disable-doc --disable-debug --disable-ffplay --disable-ffprobe --disable-avdevice --disable-network --disable-hwaccels \
    --disable-encoders --enable-encoder=mpeg4,aac --disable-muxers --enable-muxer=mp4,null --disable-protocols --enable-protocol=file,pipe --disable-bsfs \
    --disable-filters --enable-filter=bwdif,scale,setsar,setparams,format,aformat,aresample,null,anull,copy,trim,atrim > conf.log 2>&1 || { tail -20 conf.log ffbuild/config.log; exit 1; }
   make -j"$(nproc)" ffmpeg > make.log 2>&1 || { tail -30 make.log; exit 1; })
  cp "$B/ffmpeg" "$OUT/$ABI/libffmpeg.so"; ls -la "$OUT/$ABI/libffmpeg.so"
done
