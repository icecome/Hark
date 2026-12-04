#!/usr/bin/env bash
# 一键构建并启动 Riven 本地实例（Linux / macOS / Git Bash）。
#
# 与 scripts/start.ps1 同一条流水线：编译后端、构建前端、挑端口、起服务、等健康、打印入口。
# 产物新鲜时跳过对应步骤，重复执行只做剩下的事。
#
# 用法：
#   ./scripts/start.sh                     # 端口 8099，数据落 ./data
#   ./scripts/start.sh -p 8100             # 换端口
#   ./scripts/start.sh -d .testdata/a      # 换数据目录
#   ./scripts/start.sh -r                  # 无条件重建
#   ./scripts/start.sh -n                  # 不打开浏览器
#
# 前置：go 1.26+；npm 仅在需要构建前端时用到（node_modules 缺失会自动安装）。

set -euo pipefail

PORT=8099
DATA_DIR="data"
NO_BROWSER=0
REBUILD=0

while getopts "p:d:nrh" opt; do
  case "$opt" in
    p) PORT="$OPTARG" ;;
    d) DATA_DIR="$OPTARG" ;;
    n) NO_BROWSER=1 ;;
    r) REBUILD=1 ;;
    h) sed -n '2,16p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) exit 2 ;;
  esac
done

# 脚本可能从任意目录被调用，一切相对路径都以仓库根为基准。
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT/dist"
BIN="$DIST_DIR/riven"
WEB_DIR="$ROOT/webapp"
WEB_DIST="$WEB_DIR/dist"
THEME_DIR="$ROOT/theme"

step() { printf '\033[36m==> %s\033[0m\n' "$1"; }
ok()   { printf '\033[32m  ok  %s\033[0m\n' "$1"; }
warn() { printf '\033[33m  !!  %s\033[0m\n' "$1"; }
fail() { printf '\033[31m  xx  %s\033[0m\n' "$1" >&2; exit 1; }

# ---------------------------------------------------------------- 前置检查

step "检查工具链"

command -v go >/dev/null 2>&1 || fail "找不到 go。安装 Go 1.26 或以上后重试：https://go.dev/dl/"
ok "$(go version)"

command -v npm >/dev/null 2>&1 || fail "找不到 npm。安装 Node.js 22 或以上后重试：https://nodejs.org/"
ok "node $(node --version)"

# ---------------------------------------------------------------- 产物新鲜度
#
# 用「最新源文件的 mtime vs 产物的 mtime」判断要不要重建。比哈希便宜，也比每次都重建更贴合
# 重复执行的实际用法：改一行业务代码不该等前端重新打包。

# GNU stat 用 -c %Y，BSD/macOS stat 用 -f %m。两个都试，谁成功用谁。
mtime_of() {
  stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || echo 0
}

newest_mtime() {
  # 打印给定路径（文件或目录）下最新的修改时间；空目录或不存在时打印 0。
  local newest=0
  local path m
  for path in "$@"; do
    [ -e "$path" ] || continue
    if [ -d "$path" ]; then
      m=$(find "$path" -type f -exec stat -c %Y {} + 2>/dev/null | sort -n | tail -1 || true)
      [ -n "${m:-}" ] || m=$(find "$path" -type f -exec stat -f %m {} + 2>/dev/null | sort -n | tail -1 || true)
    else
      m=$(mtime_of "$path")
    fi
    [ -n "${m:-}" ] && [ "$m" -gt "$newest" ] && newest=$m
  done
  echo "$newest"
}

is_stale() {
  local artifact="$1"; shift
  [ "$REBUILD" -eq 1 ] && return 0
  [ -e "$artifact" ] || return 0
  local artifact_time source_time
  artifact_time=$(mtime_of "$artifact")
  source_time=$(newest_mtime "$@")
  [ "$source_time" -gt "$artifact_time" ]
}

# ---------------------------------------------------------------- 前端

if is_stale "$WEB_DIST/index.html" \
  "$WEB_DIR/src" "$WEB_DIR/index.html" "$WEB_DIR/package.json" \
  "$WEB_DIR/package-lock.json" "$WEB_DIR/vite.config.ts" "$WEB_DIR/tsconfig.json" \
  "$WEB_DIR/postcss.config.js"; then
  if [ ! -d "$WEB_DIR/node_modules" ]; then
    step "安装前端依赖（首次执行，约一分钟）"
    ( cd "$WEB_DIR" && npm install --no-audit --no-fund ) || fail "npm install 失败"
    ok "node_modules 就绪"
  fi

  step "构建前端"
  # npm run build 先跑 tsc -b 再 vite build：类型错误必须在这里挡住，否则带着类型错误打包
  # 出来的产物在运行期才炸。
  ( cd "$WEB_DIR" && npm run build ) || fail "前端构建失败"
  ok "webapp/dist 已更新"
else
  ok "前端产物是最新的，跳过构建"
fi

# ---------------------------------------------------------------- 后端

if is_stale "$BIN" "$ROOT/cmd" "$ROOT/internal" "$ROOT/go.mod" "$ROOT/go.sum"; then
  step "编译后端"
  mkdir -p "$DIST_DIR"
  ( cd "$ROOT" && go build -o "$BIN" ./cmd/riven ) || fail "go build 失败"
  ok "dist/ 已更新（$(( $(wc -c <"$BIN") / 1048576 )) MB）"
else
  ok "后端二进制是最新的，跳过编译"
fi

# ---------------------------------------------------------------- 端口

step "检查端口 $PORT"

# 用 bash 的 /dev/tcp 探测：不需要 nc、lsof 这类不一定装了的工具。
#
# 探测放在子 shell 里，fd 随子 shell 退出自动关闭。不要写成 `exec 3>&- 2>/dev/null`：
# exec 的重定向作用于当前 shell 本身，那会把整个脚本的 stderr 永久指向 /dev/null，
# 后面所有报错都会消失——踩过一次，报错空白、只有退出码。
if (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null; then
  fail "端口 $PORT 已被占用。换一个：./scripts/start.sh -p 8100"
fi
ok "端口可用"

# ---------------------------------------------------------------- 数据目录

case "$DATA_DIR" in
  /*) ;;
  *) DATA_DIR="$ROOT/$DATA_DIR" ;;
esac
mkdir -p "$DATA_DIR"
DATA_DIR="$(cd "$DATA_DIR" && pwd)"

# ---------------------------------------------------------------- 启动

# 输出落盘：初始化令牌是 stdout 打印的一次性字符串，只出现一次，必须能被读到。
LOG="$DATA_DIR/riven.log"
ERRLOG="$DATA_DIR/riven.err.log"
: >"$LOG"
: >"$ERRLOG"

step "启动服务"

export RIVEN_ADDR=":$PORT"
export RIVEN_DATA_DIR="$DATA_DIR"
export RIVEN_APP_DIR="$WEB_DIST"
export RIVEN_THEME_DIR="$THEME_DIR"

"$BIN" >>"$LOG" 2>>"$ERRLOG" &
PID=$!

CLEANED=0
cleanup() {
  # trap 同时挂在 EXIT / INT / TERM 上：一个信号会先触发一次，退出时 EXIT 再触发一次。
  # 不加这个闸门，停止信息会打印两遍，读起来像起了两个进程。
  [ "$CLEANED" -eq 1 ] && return 0
  CLEANED=1
  if kill -0 "$PID" 2>/dev/null; then
    step "停止服务"
    # 先礼后兵：SIGTERM 走优雅关闭，超时才 SIGKILL，避免 SQLite 留下未完成的写。
    kill -TERM "$PID" 2>/dev/null || true
    for _ in $(seq 1 50); do
      kill -0 "$PID" 2>/dev/null || break
      sleep 0.1
    done
    kill -9 "$PID" 2>/dev/null || true
    ok "已停止"
  fi
}
trap cleanup EXIT INT TERM

BASE="http://127.0.0.1:$PORT"
deadline=$(( $(date +%s) + 30 ))
healthy=0
while [ "$(date +%s)" -lt "$deadline" ]; do
  if ! kill -0 "$PID" 2>/dev/null; then
    echo
    tail -40 "$LOG" || true
    fail "服务启动后立即退出，日志见 $LOG"
  fi
  if curl -fsS --max-time 2 "$BASE/health" >/dev/null 2>&1; then
    healthy=1
    break
  fi
  sleep 0.3
done
[ "$healthy" -eq 1 ] || fail "30 秒内没有通过健康检查，日志见 $LOG"

# 首次启动会打印一次性初始化令牌。它存在就意味着这个实例还没初始化。
TOKEN=$(grep -oE 'token[[:space:]]*:[[:space:]]*[A-Z0-9-]+' "$LOG" | head -1 | awk -F: '{gsub(/ /,"",$2); print $2}' || true)
TARGET="$BASE/"
[ -n "${TOKEN:-}" ] && TARGET="$BASE/setup"

echo
echo "===================================================================="
echo "  Riven 已启动"
echo
echo "  地址      $TARGET"
echo "  数据      $DATA_DIR"
echo "  日志      $LOG"
echo "  进程      $PID"
if [ -n "${TOKEN:-}" ]; then
  echo
  echo "  首次初始化令牌"
  echo "  $TOKEN"
  echo "  只能用一次，24 小时有效。初始化时设定邮箱与密码，此后只用它们登录。"
fi
echo
echo "  按 Ctrl+C 停止服务"
echo "===================================================================="
echo

if [ "$NO_BROWSER" -eq 0 ]; then
  if command -v xdg-open >/dev/null 2>&1; then xdg-open "$TARGET" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then open "$TARGET" >/dev/null 2>&1 || true
  fi
fi

# 前台等待。trap 负责收尸。
wait "$PID"
