#!/bin/bash
# 在已构建的 T3 工作区中打包，只写入指定的新目录。
set -euo pipefail
cd "$(dirname "$0")/../.."
src="$PWD/scripts/collaboration-mac"
runtime="${1:?请指定解压后的 Electron 目录}"
out="${2:?请指定一个新的绝对输出目录}"
build=${3:-dist-check}
version=${4:-0.1.18}
node_archive="${5:?请提供官方 node-v26.15.1-darwin-arm64.tar.gz}"
node_sha=61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515
[[ "$(shasum -a 256 "$node_archive" | cut -d ' ' -f 1)" = "$node_sha" ]] || { echo "Node 26.15.1 校验失败" >&2; exit 2; }
[[ "$out" = /* && ! -e "$out" && "$(cat "$runtime/version")" = '44.13.3' ]] || exit 2
mkdir -p "$out"
tag=${RD_BUILD_TAG:-}
[[ -z "$tag" || "$tag" =~ ^check[0-9]+$ ]] || exit 3
export RD_NAME="Chorus"
# 显示名可变，既有版本的数据目录和应用标识保持不变。
export RD_DATA_NAME="研发协作台${tag:+验收$tag}"
export RD_ID="local.yanfa.workspace${tag:+.$tag}"
app="$out/$RD_NAME.app"
res="$app/Contents/Resources"
node "$src/stage.mjs" "$app" "$build" "$version"
ditto --noextattr --norsrc "$runtime/Electron.app" "$app"
rm "$res/default_app.asar"
mkdir -p "$app/Contents/Helpers"
tar -xOzf "$node_archive" node-v26.15.1-darwin-arm64/bin/node >"$app/Contents/Helpers/node"
tar -xOzf "$node_archive" node-v26.15.1-darwin-arm64/LICENSE >"$res/LICENSE-Node"
chmod 755 "$app/Contents/Helpers/node"
[[ "$("$app/Contents/Helpers/node" --version)" = v26.15.1 ]]
cp "$runtime/LICENSE" "$res/LICENSE-Electron"
cp "$runtime/LICENSES.chromium.html" "$res/LICENSES.chromium.html"
mv "$app/Contents/MacOS/Electron" "$app/Contents/MacOS/$RD_NAME"
plist="$app/Contents/Info.plist"
plutil -replace CFBundleName -string "$RD_NAME" "$plist"
plutil -replace CFBundleDisplayName -string "$RD_NAME" "$plist"
plutil -replace CFBundleIdentifier -string "$RD_ID" "$plist"
plutil -replace CFBundleExecutable -string "$RD_NAME" "$plist"
plutil -replace CFBundleShortVersionString -string "$version" "$plist"
plutil -replace CFBundleVersion -string "$version" "$plist"
plutil -replace CFBundleIconFile -string icon.icns "$plist"
# 桌面和内置网页使用同一份 Chorus 图标，不改上游的资源。
sips -z 1024 1024 assets/chorus/icon.png --out "$res/icon.png" >/dev/null
mkdir "$out/icon.iconset"
for n in 16 32 128 256 512;do
  sips -z "$n" "$n" "$res/icon.png" --out "$out/icon.iconset/icon_${n}x${n}.png" >/dev/null
  sips -z "$((2*n))" "$((2*n))" "$res/icon.png" --out "$out/icon.iconset/icon_${n}x${n}@2x.png" >/dev/null
done
client="$res/app/apps/server/dist/client"
for n in 16 32; do
  cp "$out/icon.iconset/icon_${n}x${n}.png" "$client/favicon-${n}x${n}.png"
done
sips -z 48 48 -s format ico "$res/icon.png" --out "$client/favicon.ico" >/dev/null
sips -z 180 180 "$res/icon.png" --out "$client/apple-touch-icon.png" >/dev/null
sips -z 192 192 "$res/icon.png" --out "$client/icon-192x192.png" >/dev/null
cp "$out/icon.iconset/icon_512x512.png" "$client/icon-512x512.png"
sed -i '' "s/T3 Code/$RD_NAME/g" "$client/manifest.webmanifest"
iconutil -c icns "$out/icon.iconset" -o "$res/icon.icns"
codesign --force --deep --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"
echo "$app"
