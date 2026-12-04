#Requires -Version 7.0
<#
.SYNOPSIS
    一键构建并启动 Riven 本地实例。

.DESCRIPTION
    把「编译后端、构建前端、挑端口、起服务、等健康、打开浏览器」这几步合成一条命令。
    每一步都是幂等的：已经是最新的产物不会重建，重复执行只做剩下的事。

    前置条件只有两个可执行文件：go（1.26+）与 npm（仅在需要构建前端时用）。
    node_modules 缺失时会自动 npm install。

    默认参数针对本机开发：数据落在 ./data，前端取 ./webapp/dist，端口 8099。

.PARAMETER Port
    监听端口，默认 8099。被占用时报错退出，不会静默换端口——本地调试时端口漂移比报错更难查。

.PARAMETER DataDir
    数据目录，默认 ./data。首次启动会在其中创建 SQLite 库并打印初始化令牌。

.PARAMETER NoBrowser
    不自动打开浏览器。

.PARAMETER Rebuild
    无条件重建后端与前端，忽略产物新鲜度。

.EXAMPLE
    pwsh -File scripts/start.ps1

.EXAMPLE
    pwsh -File scripts/start.ps1 -Port 8099 -Rebuild
#>
[CmdletBinding()]
param(
    [int]$Port = 8099,
    [string]$DataDir = "data",
    [switch]$NoBrowser,
    [switch]$Rebuild
)

$ErrorActionPreference = "Stop"

# 脚本可能从任意目录被调用，一切相对路径都以仓库根为基准。
$Root = Split-Path -Parent $PSScriptRoot
$DistDir = Join-Path $Root "dist"
$Bin = Join-Path $DistDir "riven.exe"
$WebDir = Join-Path $Root "webapp"
$WebDist = Join-Path $WebDir "dist"
$ThemeDir = Join-Path $Root "theme"

if (-not $IsWindows) {
    $Bin = Join-Path $DistDir "riven"
}

# ---------------------------------------------------------------- 输出

function Write-Step($text) { Write-Host "==> $text" -ForegroundColor Cyan }
function Write-Ok($text) { Write-Host "  ok  $text" -ForegroundColor Green }
function Write-Warn($text) { Write-Host "  !!  $text" -ForegroundColor Yellow }
function Fail($text) {
    Write-Host "  xx  $text" -ForegroundColor Red
    exit 1
}

# ---------------------------------------------------------------- 前置检查

Write-Step "检查工具链"

$go = Get-Command go -ErrorAction SilentlyContinue
if (-not $go) { Fail "找不到 go。安装 Go 1.26 或以上后重试：https://go.dev/dl/" }
# `go version` 的输出本身就带 "go version" 前缀，不再补一个。
Write-Ok (& go version)

# npm 在 Windows 上是 npm.cmd，直接写 npm 在部分场景解析不到。
$npm = if ($IsWindows) { "npm.cmd" } else { "npm" }
if (-not (Get-Command $npm -ErrorAction SilentlyContinue)) {
    Fail "找不到 npm。安装 Node.js 22 或以上后重试：https://nodejs.org/"
}
Write-Ok ("node " + (& node --version))

# ---------------------------------------------------------------- 产物新鲜度
#
# 用「最新源文件的写入时间 vs 产物的写入时间」判断要不要重建。比哈希便宜，也比「每次都重建」
# 更符合重复执行的实际用法：改一行业务代码不该等前端重新打包。

function Get-NewestWrite {
    param([string[]]$Paths)

    $newest = [datetime]::MinValue
    foreach ($path in $Paths) {
        if (-not (Test-Path -LiteralPath $path)) { continue }
        $item = Get-Item -LiteralPath $path
        $files = if ($item.PSIsContainer) {
            Get-ChildItem -LiteralPath $path -Recurse -File -ErrorAction SilentlyContinue
        } else {
            @($item)
        }
        foreach ($file in $files) {
            if ($file.LastWriteTimeUtc -gt $newest) { $newest = $file.LastWriteTimeUtc }
        }
    }
    return $newest
}

function Test-Stale {
    param([string]$Artifact, [string[]]$Sources)

    if ($Rebuild) { return $true }
    if (-not (Test-Path -LiteralPath $Artifact)) { return $true }
    $artifactTime = (Get-Item -LiteralPath $Artifact).LastWriteTimeUtc
    $sourceTime = Get-NewestWrite -Paths $Sources
    return $sourceTime -gt $artifactTime
}

# ---------------------------------------------------------------- 前端

$webIndex = Join-Path $WebDist "index.html"
$webSources = @(
    (Join-Path $WebDir "src"),
    (Join-Path $WebDir "index.html"),
    (Join-Path $WebDir "package.json"),
    (Join-Path $WebDir "package-lock.json"),
    (Join-Path $WebDir "vite.config.ts"),
    (Join-Path $WebDir "tsconfig.json"),
    (Join-Path $WebDir "postcss.config.js")
)

if (Test-Stale -Artifact $webIndex -Sources $webSources) {
    if (-not (Test-Path -LiteralPath (Join-Path $WebDir "node_modules"))) {
        Write-Step "安装前端依赖（首次执行，约一分钟）"
        Push-Location $WebDir
        try {
            & $npm install --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { Fail "npm install 失败（退出码 $LASTEXITCODE）" }
        } finally { Pop-Location }
        Write-Ok "node_modules 就绪"
    }

    Write-Step "构建前端"
    Push-Location $WebDir
    try {
        # npm run build 先跑 tsc -b 再 vite build：类型错误必须在这里挡住，否则带着类型错误
        # 打包出来的产物在运行期才炸。
        & $npm run build
        if ($LASTEXITCODE -ne 0) { Fail "前端构建失败（退出码 $LASTEXITCODE）" }
    } finally { Pop-Location }
    Write-Ok "webapp/dist 已更新"
} else {
    Write-Ok "前端产物是最新的，跳过构建"
}

# ---------------------------------------------------------------- 后端

$goSources = @(
    (Join-Path $Root "cmd"),
    (Join-Path $Root "internal"),
    (Join-Path $Root "go.mod"),
    (Join-Path $Root "go.sum")
)

if (Test-Stale -Artifact $Bin -Sources $goSources) {
    Write-Step "编译后端"
    if (-not (Test-Path -LiteralPath $DistDir)) {
        New-Item -ItemType Directory -Path $DistDir | Out-Null
    }
    Push-Location $Root
    try {
        & go build -o $Bin ./cmd/riven
        if ($LASTEXITCODE -ne 0) { Fail "go build 失败（退出码 $LASTEXITCODE）" }
    } finally { Pop-Location }
    Write-Ok ("dist/ 已更新（" + [math]::Round((Get-Item -LiteralPath $Bin).Length / 1MB) + " MB）")
} else {
    Write-Ok "后端二进制是最新的，跳过编译"
}

# ---------------------------------------------------------------- 端口

Write-Step "检查端口 $Port"

$inUse = $false
try {
    $client = [System.Net.Sockets.TcpClient]::new()
    $inUse = $client.ConnectAsync("127.0.0.1", $Port).Wait(400)
    $client.Dispose()
} catch {
    $inUse = $false
}
if ($inUse) {
    Fail "端口 $Port 已被占用。换一个：pwsh -File scripts/start.ps1 -Port 8100"
}
Write-Ok "端口可用"

# ---------------------------------------------------------------- 数据目录

if (-not [System.IO.Path]::IsPathRooted($DataDir)) {
    $DataDir = Join-Path $Root $DataDir
}
if (-not (Test-Path -LiteralPath $DataDir)) {
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
}
$DataDir = (Resolve-Path -LiteralPath $DataDir).Path

# ---------------------------------------------------------------- 启动

# 输出重定向到文件：初始化令牌是 stdout 打印的一次性字符串，只出现一次，必须落盘才能被读到。
$LogPath = Join-Path $DataDir "riven.log"
if (Test-Path -LiteralPath $LogPath) { Remove-Item -LiteralPath $LogPath -Force }

Write-Step "启动服务"

$env:RIVEN_ADDR = ":$Port"
$env:RIVEN_DATA_DIR = $DataDir
$env:RIVEN_APP_DIR = $WebDist
$env:RIVEN_THEME_DIR = $ThemeDir

$proc = Start-Process -FilePath $Bin `
    -WorkingDirectory $Root `
    -RedirectStandardOutput $LogPath `
    -RedirectStandardError (Join-Path $DataDir "riven.err.log") `
    -NoNewWindow `
    -PassThru

try {
    # 等健康检查通过。健康检查不碰数据库，所以它返回 ok 就意味着监听已经建立。
    $base = "http://127.0.0.1:$Port"
    $deadline = (Get-Date).AddSeconds(30)
    $healthy = $false
    while ((Get-Date) -lt $deadline) {
        if ($proc.HasExited) {
            Write-Host ""
            Get-Content -LiteralPath $LogPath -Tail 40 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" }
            Fail "服务启动后立即退出（退出码 $($proc.ExitCode)），日志见 $LogPath"
        }
        try {
            $res = Invoke-WebRequest -Uri "$base/health" -TimeoutSec 2 -UseBasicParsing -ErrorAction Stop
            if ($res.StatusCode -eq 200) { $healthy = $true; break }
        } catch {
            Start-Sleep -Milliseconds 300
        }
    }
    if (-not $healthy) { Fail "30 秒内没有通过健康检查，日志见 $LogPath" }

    # 首次启动会打印一次性初始化令牌。它的存在就是「这个实例还没初始化」的判据，
    # 比查数据库更直接：数据库可能被删、可能被换成别的实例。
    $token = $null
    $log = Get-Content -LiteralPath $LogPath -Raw -ErrorAction SilentlyContinue
    if ($log -and $log -match "token\s+:\s+([A-Z0-9-]+)") {
        $token = $Matches[1]
    }

    $target = if ($token) { "$base/setup" } else { "$base/" }

    Write-Host ""
    Write-Host ("=" * 68) -ForegroundColor DarkGray
    Write-Host "  Riven 已启动" -ForegroundColor Green
    Write-Host ""
    Write-Host "  地址      $target"
    Write-Host "  数据      $DataDir"
    Write-Host "  日志      $LogPath"
    Write-Host "  进程      $($proc.Id)"
    if ($token) {
        Write-Host ""
        Write-Host "  首次初始化令牌" -ForegroundColor Yellow
        Write-Host "  $token" -ForegroundColor Yellow
        Write-Host "  只能用一次，24 小时有效。初始化时设定邮箱与密码，此后只用它们登录。"
    }
    Write-Host ""
    Write-Host "  按 Ctrl+C 停止服务"
    Write-Host ("=" * 68) -ForegroundColor DarkGray
    Write-Host ""

    if (-not $NoBrowser) {
        Start-Process $target
    }

    # 前台等待。Ctrl+C 会中断 Wait-Process，finally 负责收尸。
    # 服务自己退出时（例如端口被别的进程抢先绑定），这里返回，finally 发现进程已退出就不再动手。
    Wait-Process -Id $proc.Id -ErrorAction SilentlyContinue
} finally {
    if ($proc -and -not $proc.HasExited) {
        Write-Host ""
        Write-Step "停止服务"
        # 先礼后兵：能发窗口关闭消息就发，发不了直接强杀，不要空等 5 秒。
        #
        # 控制台进程没有主窗口，CloseMainWindow 返回 false 且什么也不做。SQLite 开着 WAL，
        # 进程被硬杀不会损坏数据库，所以这里的强杀是安全的；空等反而让 Ctrl+C 像卡住了。
        if ($proc.CloseMainWindow()) {
            $null = $proc.WaitForExit(5000)
        }
        if (-not $proc.HasExited) {
            Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
        }
        Write-Ok "已停止"
    }
}
