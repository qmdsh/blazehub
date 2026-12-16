#!/usr/bin/env bash
# 打包 BlazeHub 客户端插件，供公网分发 / DSH 设置页「添加插件」填写 tarball URL 安装。
#
# 用法:
#   ./scripts/pack-plugin.sh https://你的域名
#   ./scripts/pack-plugin.sh http://127.0.0.1:8899      # 本地自测
#   PUBLIC_BASE_URL=https://你的域名 ./scripts/pack-plugin.sh
#
# 产出（位于 web/plugin/，随站点静态托管）:
#   blazehub-client-<version>.tgz   带版本号的包
#   blazehub-client-latest.tgz      固定 URL，总是最新一次打包的结果
# 在 DSH「设置 → 插件 → 添加插件」中填写:
#   <BASE>/plugin/blazehub-client-latest.tgz
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
BASE="${1:-${PUBLIC_BASE_URL:-http://127.0.0.1:8899}}"
BASE="${BASE%/}"
case "$BASE" in
  http://*|https://*) ;;
  *) echo "错误: serverUrl 必须是 http(s) 地址，收到: $BASE" >&2; exit 1 ;;
esac

VERSION="$(node -p "require('$ROOT/plugin/package.json').version")"
OUT="$ROOT/web/plugin"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

mkdir -p "$TMP/pkg" "$OUT"
cp -R "$ROOT/plugin/lib" "$TMP/pkg/lib"
cp "$ROOT/plugin/package.json" "$ROOT/plugin/cordis.patch.yml" "$TMP/pkg/"

# 把插件默认连接地址改成公网地址（可用 profile 的 cordis.patch.yml 覆盖）
node - "$TMP/pkg/cordis.patch.yml" "$BASE" <<'EOF'
const fs = require('fs')
const [file, base] = process.argv.slice(2)
let text = fs.readFileSync(file, 'utf8')
if (!/^\s*serverUrl:/m.test(text)) throw new Error('cordis.patch.yml 缺少 serverUrl')
text = text.replace(/^(\s*serverUrl:\s*).*$/m, (_, prefix) => prefix + base)
fs.writeFileSync(file, text)
EOF

( cd "$TMP/pkg" && npm pack --pack-destination "$TMP" >/dev/null 2>&1 )
PKG="$TMP/blazehub-client-$VERSION.tgz"
[ -f "$PKG" ] || { echo "错误: npm pack 未生成 $PKG" >&2; exit 1; }

cp "$PKG" "$OUT/blazehub-client-$VERSION.tgz"
cp "$PKG" "$OUT/blazehub-client-latest.tgz"

# 前端「安装市场插件」弹窗读取版本号
printf '{"version":"%s","file":"blazehub-client-%s.tgz","url":"%s/plugin/blazehub-client-latest.tgz"}\n' \
  "$VERSION" "$VERSION" "$BASE" > "$OUT/version.json"

echo "已打包 blazehub-client ${VERSION}（serverUrl=${BASE}）"
echo "  $OUT/blazehub-client-$VERSION.tgz"
echo "  $OUT/blazehub-client-latest.tgz"
echo "安装地址（填到 DSH 设置 → 插件 → 添加插件）:"
echo "  $BASE/plugin/blazehub-client-latest.tgz"
