#!/usr/bin/env bash
set -euo pipefail
umask 077

# 在独立构建目录中执行。签名文件留在仓库之外，后续升级继续使用同一把密钥。
here="$(cd "$(dirname "$0")" && pwd)"
cd "$here/../../apps/mobile"
version="${1:?Usage: package.sh VERSION VERSION_CODE OUTPUT_DIRECTORY}"
code="${2:?Missing Android version code}"
out="${3:?Missing absolute output directory}"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ && "$code" =~ ^[1-9][0-9]*$ && "$out" = /* ]] || {
  echo "Invalid version, version code or output directory" >&2
  exit 1
}
tools="${ANDROID_HOME:?Set ANDROID_HOME}/build-tools/37.0.0"
keys="${CHORUS_ANDROID_KEYS:-$HOME/.local/share/chorus/android-signing}"
target="$out/Chorus-$version-arm64.apk"
test -s "$keys/chorus.p12" && test -s "$keys/key.pass" || { echo "Missing signing key" >&2; exit 1; }
test ! -e "$target" && test ! -L "$target" || { echo "Output already exists" >&2; exit 1; }
[[ -x "${JAVA_HOME:?Set JAVA_HOME}/bin/jlink" && -x "$tools/apksigner" ]] || {
  echo "A full JDK and Android Build Tools 37.0.0 are required" >&2
  exit 1
}
lock=node_modules/.chorus-android.lock
mkdir "$lock" || { echo "Android build directory is busy" >&2; exit 1; }
trap 'rmdir "$lock"' EXIT
if [[ -L android || ( -d android && ! -f android/.chorus-build ) ]]; then
  echo "Existing Android project. Run in a separate build directory." >&2
  exit 1
fi

export APP_VARIANT=production EXPO_PUBLIC_CHORUS=1 MOBILE_VERSION_POLICY=appVersion
export T3CODE_MOBILE_VERSION="$version" CHORUS_ANDROID_VERSION_CODE="$code"
export EXPO_NO_TELEMETRY=1 EXPO_NO_GIT_STATUS=1
node_modules/.bin/expo prebuild --no-install --platform android
touch android/.chorus-build
cp "$here/agent_activity_mark.xml" android/app/src/main/res/drawable/
grep -Fq "applicationId 'com.chorus.mobile'" android/app/build.gradle
grep -Fq "versionName \"$version\"" android/app/build.gradle
grep -Eq "^[[:space:]]*versionCode $code$" android/app/build.gradle
grep -Fq "expo-observe" android/settings.gradle
(
  cd android
  ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a \
    --no-parallel --max-workers=1 --no-daemon \
    '-Dorg.gradle.jvmargs=-Xmx3600m -XX:MaxMetaspaceSize=896m -XX:ActiveProcessorCount=2 -XX:+UseSerialGC'
)
mkdir -p "$out"
apk=android/app/build/outputs/apk/release/app-release.apk
"$tools/apksigner" sign --ks "$keys/chorus.p12" --ks-key-alias chorus --ks-pass "file:$keys/key.pass" --out "$target" "$apk"
"$tools/apksigner" verify --verbose --print-certs "$target"
"$tools/zipalign" -c -P 16 4 "$target"
info="$("$tools/aapt" dump badging "$target")"
grep -Fq "package: name='com.chorus.mobile' versionCode='$code' versionName='$version'" <<<"$info"
grep -Fq "native-code: 'arm64-v8a'" <<<"$info"
shasum -a 256 "$target"
