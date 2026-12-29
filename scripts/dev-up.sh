#!/usr/bin/env bash
# 一键启动本地前后端测试环境（含测试账号初始化）。
#
# 用法：
#   ./scripts/dev-up.sh                 # 启动后端 :8099 + Vite :5273，浏览器打开前端
#   ./scripts/dev-up.sh -n              # 不打开浏览器
#   ./scripts/dev-up.sh -p 8099         # 后端端口（默认 8099，需与 vite.config.ts 一致）
#   ./scripts/dev-up.sh -r              # 强制重建前后端产物
#   ./scripts/dev-up.sh -d .testdata/dev # 数据目录（相对仓库根）
#   ./scripts/dev-up.sh stop            # 停止本脚本启动的前后端进程
#
# 测试账号：demo@localhost / Demo12345!（仅首次初始化时创建，随后复用）
# 凭据只打印在终端；数据目录里的日志不记录密码。

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PIDS_DIR="$ROOT/.testdata/dev"
VITE_PORT=5273
PORT=8099
DATA_DIR=".testdata/dev"
NO_BROWSER=0
REBUILD=0
EMAIL="demo@localhost"
PASSWORD="Demo12345!"

step() { printf '\033[36m==> %s\033[0m\n' "$1"; }
ok()   { printf '\033[32m  ok  %s\033[0m\n' "$1"; }
warn() { printf '\033[33m  !!  %s\033[0m\n' "$1"; }
fail() { printf '\033[31m  xx  %s\033[0m\n' "$1" >&2; exit 1; }

# 停止命令：按 pid 文件逐一终止，不误伤其他进程。
if [ "${1:-}" = "stop" ]; then
  for name in vite hark; do
    pidfile="$PIDS_DIR/$name.pid"
    if [ -f "$pidfile" ]; then
      pid=$(cat "$pidfile")
      if kill -0 "$pid" 2>/dev/null; then
        kill -TERM "$pid" 2>/dev/null || true
        for _ in $(seq 1 30); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
        kill -9 "$pid" 2>/dev/null || true
        ok "已停止 $name ($pid)"
      fi
      rm -f "$pidfile"
    fi
  done
  exit 0
fi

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

BIN="$ROOT/dist/hark"
WEB_DIR="$ROOT/webapp"
WEB_DIST="$WEB_DIR/dist"

# ---------------------------------------------------------------- 工具链
step "检查工具链"
command -v go >/dev/null 2>&1 || {
  # 本机 Go 安装在 ~/sdk/goX.Y/bin，PATH 里未必有；按版本从新到旧找。
  for candidate in "$HOME"/sdk/go*/bin/go /usr/local/go/bin/go /opt/homebrew/bin/go; do
    [ -x "$candidate" ] && export PATH="$(dirname "$candidate"):$PATH" && break
  done
}
command -v go >/dev/null 2>&1 || fail "找不到 go，安装 Go 1.26+ 或放到 ~/sdk/go*/bin/go"
ok "$(go version)"
command -v npm >/dev/null 2>&1 || fail "找不到 npm，安装 Node.js 22+"
ok "node $(node --version)"

# ---------------------------------------------------------------- 新鲜度
mtime_of() { stat -c %Y "$1" 2>/dev/null || stat -f %m "$1" 2>/dev/null || echo 0; }
newest_mtime() {
  local newest=0 path m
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
  [ "$(newest_mtime "$@")" -gt "$(mtime_of "$artifact")" ]
}

if is_stale "$WEB_DIST/index.html" \
  "$WEB_DIR/src" "$WEB_DIR/index.html" "$WEB_DIR/package.json" \
  "$WEB_DIR/package-lock.json" "$WEB_DIR/vite.config.ts" "$WEB_DIR/tsconfig.json"; then
  [ -d "$WEB_DIR/node_modules" ] || ( cd "$WEB_DIR" && npm install --no-audit --no-fund ) || fail "npm install 失败"
  step "构建前端"
  ( cd "$WEB_DIR" && npm run build ) || fail "前端构建失败"
  ok "webapp/dist 已更新"
else
  ok "前端产物是最新的"
fi

if is_stale "$BIN" "$ROOT/cmd" "$ROOT/internal" "$ROOT/go.mod" "$ROOT/go.sum"; then
  step "编译后端"
  mkdir -p "$ROOT/dist"
  ( cd "$ROOT" && go build -o "$BIN" ./cmd/hark ) || fail "go build 失败"
  ok "dist/hark 已更新"
else
  ok "后端二进制是最新的"
fi

# ---------------------------------------------------------------- 端口与数据目录
for port in "$PORT" "$VITE_PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null; then
    fail "端口 $port 已被占用。先执行 ./scripts/dev-up.sh stop，或用 -p 换后端端口"
  fi
done

case "$DATA_DIR" in
  /*) ;;
  *) DATA_DIR="$ROOT/$DATA_DIR" ;;
esac
mkdir -p "$DATA_DIR" "$PIDS_DIR"
DATA_DIR="$(cd "$DATA_DIR" && pwd)"
PIDS_DIR="$(cd "$PIDS_DIR" && pwd)"

# ---------------------------------------------------------------- 启动后端
step "启动后端 :$PORT"
HARK_ADDR=":$PORT" HARK_DATA_DIR="$DATA_DIR" HARK_APP_DIR="$WEB_DIST" \
  nohup "$BIN" >"$DATA_DIR/hark.log" 2>"$DATA_DIR/hark.err.log" &
HARK_PID=$!
echo "$HARK_PID" >"$PIDS_DIR/hark.pid"

BASE="http://127.0.0.1:$PORT"
deadline=$(( $(date +%s) + 30 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  kill -0 "$HARK_PID" 2>/dev/null || fail "后端启动失败，见 $DATA_DIR/hark.err.log"
  if curl -fsS --max-time 2 "$BASE/health" >/dev/null 2>&1; then break; fi
  sleep 0.3
done
curl -fsS --max-time 2 "$BASE/health" >/dev/null 2>&1 || fail "后端健康检查超时"

# ---------------------------------------------------------------- 首次初始化测试账号
TOKEN=$(grep -oE 'token[[:space:]]*:[[:space:]]*[A-Z0-9-]+' "$DATA_DIR/hark.log" | head -1 | awk -F: '{gsub(/ /,"",$2); print $2}' || true)
if [ -n "${TOKEN:-}" ]; then
  step "初始化测试账号"
  RESP=$(curl -fsS -H 'Content-Type: application/json' \
    -d "{\"token\":\"$TOKEN\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
    "$BASE/api/setup/enrol") || fail "初始化失败，见 $DATA_DIR/hark.log"
  echo "$RESP" | grep -q '"code":0' || fail "初始化返回异常: $RESP"
  ok "测试账号已创建（凭据见下方）"
else
  ok "已有账号，跳过初始化"
fi

# ---------------------------------------------------------------- 启动 Vite 开发服务器
step "启动前端开发服务器 :$VITE_PORT"
( cd "$WEB_DIR" && nohup npm run dev >"$PIDS_DIR/vite.log" 2>&1 & echo $! >"$PIDS_DIR/vite.pid" )
deadline=$(( $(date +%s) + 30 ))
while [ "$(date +%s)" -lt "$deadline" ]; do
  if curl -fsS --max-time 2 "http://127.0.0.1:$VITE_PORT/" >/dev/null 2>&1; then break; fi
  sleep 0.3
done
curl -fsS --max-time 2 "http://127.0.0.1:$VITE_PORT/" >/dev/null 2>&1 || fail "前端开发服务器启动超时，见 $PIDS_DIR/vite.log"
ok "前端就绪"

echo
echo "===================================================================="
echo "  Hark 本地测试环境已启动"
echo
echo "  前端（Vite）  http://127.0.0.1:$VITE_PORT/"
echo "  后端（直连）  $BASE/"
echo "  测试账号      $EMAIL"
echo "  测试密码      $PASSWORD"
echo "  数据目录      $DATA_DIR"
echo "  后端日志      $DATA_DIR/hark.log"
echo "  前端日志      $PIDS_DIR/vite.log"
echo
echo "  停止：./scripts/dev-up.sh stop"
echo "===================================================================="
echo

if [ "$NO_BROWSER" -eq 0 ]; then
  if command -v open >/dev/null 2>&1; then open "http://127.0.0.1:$VITE_PORT/" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then xdg-open "http://127.0.0.1:$VITE_PORT/" >/dev/null 2>&1 || true
  fi
fi
