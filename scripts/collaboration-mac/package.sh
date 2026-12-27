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
export RD_NAME="研发协作台${tag:+验收$tag}"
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
mv "$app/Contents/MacOS/Electron" "$app/Contents/MacOS/YanfaChat"
plist="$app/Contents/Info.plist"
plutil -replace CFBundleName -string "$RD_NAME" "$plist"
plutil -replace CFBundleDisplayName -string "$RD_NAME" "$plist"
plutil -replace CFBundleIdentifier -string "$RD_ID" "$plist"
plutil -replace CFBundleExecutable -string 'YanfaChat' "$plist"
plutil -replace CFBundleShortVersionString -string "$version" "$plist"
plutil -replace CFBundleVersion -string "$version" "$plist"
plutil -replace CFBundleIconFile -string icon.icns "$plist"
node --input-type=module - "$src/icon.svg" "$res/icon.png" <<'JS'
import {chromium} from './apps/desktop/node_modules/playwright-core/index.mjs';
import {pathToFileURL} from 'node:url';
const chrome=await chromium.launch({channel:"chrome",headless:true});
try {
 const page=await chrome.newPage({viewport:{width:1024,height:1024}});
 await page.goto(pathToFileURL(process.argv[2]).href);
 await page.screenshot({path:process.argv[3],omitBackground:true});
} finally {await chrome.close()}
JS
mkdir "$out/icon.iconset"
for n in 16 32 128 256 512;do
  sips -z "$n" "$n" "$res/icon.png" --out "$out/icon.iconset/icon_${n}x${n}.png" >/dev/null
  sips -z "$((2*n))" "$((2*n))" "$res/icon.png" --out "$out/icon.iconset/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil -c icns "$out/icon.iconset" -o "$res/icon.icns"
codesign --force --deep --sign - --timestamp=none "$app"
codesign --verify --deep --strict "$app"
echo "$app"
