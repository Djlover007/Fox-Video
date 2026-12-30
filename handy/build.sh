#!/usr/bin/env bash
# Baut die APK: handy/build.sh NUMMER REPO [ABIS]
set -euo pipefail
cd "$(dirname "$0")"
export BUILD_NUMBER=$1 ABIS=${3:-arm64-v8a,armeabi-v7a}
T=${RUNNER_TEMP:-/tmp}
curl -sSfL --retry 3 -o "$T/ncnn-android.zip" https://github.com/Tencent/ncnn/releases/download/20261020/ncnn-20261020-android-vulkan.zip
echo "6e0c5f9b397faf32b923de2ef6210af9bf375851869dceff06a8005331981086  $T/ncnn-android.zip" | sha256sum -c
rm -rf "$T/ncnn-android" && unzip -q "$T/ncnn-android.zip" -d "$T/ncnn-android"
export NCNN_ROOT="$T/ncnn-android/ncnn-20261020-android-vulkan"
NDK_VERSION=$(ls "$ANDROID_HOME/ndk" | sort -V | tail -1); export NDK_VERSION
echo "NDK $NDK_VERSION"
export NDK="$ANDROID_HOME/ndk/$NDK_VERSION" FF_OUT="${FF_OUT:-$T/ffmpeg-android}"
bash ffmpeg.sh "$FF_OUT" ${ABIS//,/ }
rm -rf www android icons && mkdir -p www && sed "s#__REPO__#$2#" index.html > www/index.html
npm install --no-audit --no-fund
npx cap add android
python3 -c 'import PIL' 2>/dev/null || pip install -q pillow
(cd "$T" && python3 "$GITHUB_WORKSPACE/tools/make-icons.py" "$GITHUB_WORKSPACE/handy/icons")
node setup-android.js
npx cap sync android
chmod +x android/gradlew
(cd android && ./gradlew assembleDebug --console=plain -q)
cp android/app/build/outputs/apk/debug/app-debug.apk FoxVideo.apk
ls -la FoxVideo.apk; unzip -l FoxVideo.apk | grep -E 'libfoxki|libffmpeg|ki/'
