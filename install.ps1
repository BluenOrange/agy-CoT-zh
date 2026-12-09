# AGY 思考过程翻译插件安装脚本 (Windows)
param(
    [string]$TargetDir
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"

Write-Host "==========================================" -ForegroundColor Cyan
Write-Host "🚀 开始安装 AGY 思考过程翻译插件 (agy-cot-zh)..." -ForegroundColor Cyan
Write-Host "==========================================" -ForegroundColor Cyan

$sourceDir = $PSScriptRoot
$pluginSource = $null
foreach ($cand in @($sourceDir, (Join-Path $sourceDir "agy-cot-zh"), (Join-Path $sourceDir "agy-CoT-zh"), (Join-Path $sourceDir "agy-CoT-zh-main"))) {
    if ($cand -and (Test-Path (Join-Path $cand "plugin.json"))) {
        $pluginSource = $cand
        break
    }
}
if (-not $pluginSource) {
    $sub = Get-ChildItem -Path $sourceDir -Directory -ErrorAction SilentlyContinue | Where-Object { Test-Path (Join-Path $_.FullName "plugin.json") } | Select-Object -First 1
    if ($sub) { $pluginSource = $sub.FullName }
}
if (-not $pluginSource) {
    Write-Error "❌ 未找到 plugin.json，请确认脚本在 agy-CoT-zh / agy-cot-zh 目录下运行！"
    exit 1
}

$userHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
if (-not $TargetDir) {
    $TargetDir = Join-Path $userHome ".gemini\config\plugins\agy-cot-zh"
}
Write-Host "源目录: $pluginSource" -ForegroundColor Gray
Write-Host "目标安装路径: $TargetDir" -ForegroundColor Gray

$srcFull = [System.IO.Path]::GetFullPath($pluginSource).TrimEnd('\', '/')
$dstFull = [System.IO.Path]::GetFullPath($TargetDir).TrimEnd('\', '/')

if (-not (Test-Path $TargetDir)) {
    New-Item -ItemType Directory -Path $TargetDir -Force | Out-Null
}

if ($srcFull -ieq $dstFull) {
    Write-Host "ℹ️ 当前已在目标插件目录中运行，跳过文件复制。" -ForegroundColor Gray
} else {
    $excludeNames = @(".git", ".github", ".gitignore", ".gitattributes", "config.json")
    Get-ChildItem -Path $pluginSource -Force | ForEach-Object {
        $name = $_.Name
        if ($excludeNames -contains $name) { return }
        if ($name -like "*.zip" -or $name -like "*.log" -or $name -like "*.tmp*") { return }
        $destPath = Join-Path $TargetDir $name
        if ($_.PSIsContainer) {
            Copy-Item -Path $_.FullName -Destination $TargetDir -Recurse -Force
        } else {
            Copy-Item -Path $_.FullName -Destination $destPath -Force
        }
    }
}

$requiredFiles = @(
    "plugin.json",
    "asar_patcher.js",
    "main_ipc.js",
    "preload_ui.js",
    "apply_patch.ps1",
    "uninstall_patch.ps1",
    "agy_launcher.js",
    "launcher_setup.ps1",
    "assets\logo.svg",
    "skills\cot-zh\SKILL.md"
)
foreach ($rel in $requiredFiles) {
    if (-not (Test-Path (Join-Path $TargetDir $rel))) {
        Write-Error "❌ 安装校验失败，缺少文件: $rel"
        exit 1
    }
}

Write-Host "✅ 插件文件已安装到: $TargetDir" -ForegroundColor Green
$running = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue
if ($running) {
    Write-Host "⚠️ 检测到 Antigravity 正在运行（会锁定 resources\app.asar）。" -ForegroundColor Yellow
    Write-Host "👉 请在外部 PowerShell 窗口中执行以下一键注入并重启命令（同时自动启用更新自愈守护，不改快捷方式）：" -ForegroundColor Yellow
    Write-Host "   powershell -NoProfile -ExecutionPolicy Bypass -File `"$TargetDir\apply_patch.ps1`" -AutoRestart" -ForegroundColor White
} else {
    Write-Host "👉 下一步请执行客户端补丁注入（默认同时启用更新自愈守护，更新免重打）：" -ForegroundColor Yellow
    Write-Host "   powershell -NoProfile -ExecutionPolicy Bypass -File `"$TargetDir\apply_patch.ps1`"" -ForegroundColor White
}
Write-Host "==========================================" -ForegroundColor Cyan