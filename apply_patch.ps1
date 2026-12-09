# AGY 思考过程翻译 (agy-cot-zh) 客户端一键注入脚本
param(
    [string]$AppDir,
    [switch]$AutoRestart,
    [switch]$Verify,
    [switch]$ExpectPatched,
    [switch]$NoLauncher
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"

function Get-UserHome {
    if ($env:USERPROFILE) { return $env:USERPROFILE }
    return $HOME
}

function Test-HasAsar([string]$Dir) {
    return ($Dir -and (Test-Path (Join-Path $Dir "resources\app.asar")))
}

function Resolve-AntigravityDir([string]$ExplicitAppDir) {
    if ($ExplicitAppDir) {
        if (Test-HasAsar $ExplicitAppDir) { return $ExplicitAppDir }
        return $null
    }

    $candidates = @()
    if ($env:LOCALAPPDATA) {
        $candidates += (Join-Path $env:LOCALAPPDATA "Programs\antigravity")
    }
    if ($env:ProgramFiles) {
        $candidates += (Join-Path $env:ProgramFiles "Antigravity")
    }
    if (${env:ProgramFiles(x86)}) {
        $candidates += (Join-Path ${env:ProgramFiles(x86)} "Antigravity")
    }

    $proc = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($proc -and $proc.Path) {
        $candidates += (Split-Path -Parent $proc.Path)
    }

    foreach ($cmdName in @("antigravity", "agy")) {
        $cmd = Get-Command $cmdName -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($cmd -and $cmd.Source) {
            $d1 = Split-Path -Parent $cmd.Source
            $d2 = if ($d1) { Split-Path -Parent $d1 } else { $null }
            $d3 = if ($d2) { Split-Path -Parent $d2 } else { $null }
            $candidates += @($d1, $d2, $d3)
        }
    }

    $regPaths = @(
        "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
        "HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*",
        "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*"
    )
    foreach ($rp in $regPaths) {
        try {
            Get-ItemProperty $rp -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like "*Antigravity*" } | ForEach-Object {
                if ($_.InstallLocation) { $candidates += $_.InstallLocation }
                if ($_.DisplayIcon) {
                    $iconPath = ($_.DisplayIcon -split ",")[0].Trim('"')
                    if ($iconPath) { $candidates += (Split-Path -Parent $iconPath) }
                }
            }
        } catch {}
    }

    foreach ($dir in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
        if (Test-HasAsar $dir) {
            return $dir
        }
    }
    return $null
}

function Test-IsAntigravityAncestor {
    try {
        $cur = $PID
        for ($i = 0; $i -lt 16 -and $cur -gt 0; $i++) {
            $p = Get-CimInstance Win32_Process -Filter "ProcessId=$cur" -ErrorAction SilentlyContinue
            if (-not $p) { break }
            if ($p.ProcessId -ne $PID -and ($p.Name -ieq "Antigravity.exe" -or $p.Name -ieq "Antigravity")) {
                return $true
            }
            if (-not $p.ParentProcessId -or $p.ParentProcessId -eq $cur) { break }
            $cur = [int]$p.ParentProcessId
        }
    } catch {}
    return $false
}

function Resolve-PluginFile([string]$fileName) {
    $local = Join-Path $PSScriptRoot $fileName
    if (Test-Path $local) { return $local }
    $global = Join-Path (Get-UserHome) ".gemini\config\plugins\agy-cot-zh\$fileName"
    if (Test-Path $global) { return $global }
    return $null
}

function Invoke-CotPatcher([string]$appDir, [string]$patcherPath, [hashtable]$envMap) {
    $antigravityExe = Join-Path $appDir "Antigravity.exe"
    $psi = New-Object System.Diagnostics.ProcessStartInfo
    if (Test-Path $antigravityExe) {
        $psi.FileName = $antigravityExe
        $psi.EnvironmentVariables["ELECTRON_RUN_AS_NODE"] = "1"
    } else {
        $psi.FileName = "node"
    }
    $psi.Arguments = "`"$patcherPath`""
    foreach ($kv in $envMap.GetEnumerator()) {
        $psi.EnvironmentVariables[$kv.Key] = $kv.Value
    }
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.StandardOutputEncoding = [System.Text.Encoding]::UTF8
    $psi.StandardErrorEncoding = [System.Text.Encoding]::UTF8
    $psi.UseShellExecute = $false
    $psi.CreateNoWindow = $true

    $proc = [System.Diagnostics.Process]::Start($psi)
    $stdout = $proc.StandardOutput.ReadToEnd()
    $stderr = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    return [PSCustomObject]@{
        ExitCode = $proc.ExitCode
        Stdout = $stdout.Trim()
        Stderr = $stderr.Trim()
    }
}

$resolvedDir = Resolve-AntigravityDir $AppDir
if (-not $resolvedDir) {
    Write-Error "❌ 未检测到 Antigravity 的 resources\app.asar。请确认 Antigravity 已安装，或使用 -AppDir `"<Antigravity安装目录>`" 参数指定路径。"
    exit 1
}

$patcherPath = Resolve-PluginFile "asar_patcher.js"
if (-not $patcherPath) {
    Write-Error "❌ 缺少核心脚本 asar_patcher.js。"
    exit 1
}

$asarPath = Join-Path $resolvedDir "resources\app.asar"

if ($Verify -or $ExpectPatched) {
    $envMap = @{
        AGYCOT_MODE = "verify"
        AGYCOT_ASAR = $asarPath
    }
    if ($ExpectPatched) { $envMap["AGYCOT_EXPECT"] = "1" }
    $res = Invoke-CotPatcher $resolvedDir $patcherPath $envMap
    if ($res.ExitCode -ne 0) {
        $msg = if ($res.Stderr) { $res.Stderr } else { $res.Stdout }
        Write-Error $msg
        exit $res.ExitCode
    }
    $info = ($res.Stdout -split "`r?`n" | Select-Object -Last 1) | ConvertFrom-Json
    $launcherManifest = Join-Path (Get-UserHome) ".gemini\config\agy-launcher\manifest.json"
    $launcherReg = $false
    $guardRunning = $false
    if (Test-Path -LiteralPath $launcherManifest) {
        try {
            $lm = ([System.IO.File]::ReadAllText($launcherManifest, [System.Text.Encoding]::UTF8)) | ConvertFrom-Json
            if ($lm.plugins -and ($lm.plugins.PSObject.Properties.Name -contains "agy-cot-zh")) {
                $launcherReg = $true
            }
        } catch {}
    }
    $launcherSetup = Resolve-PluginFile "launcher_setup.ps1"
    if ($launcherSetup) {
        try {
            $stOut = & powershell -NoProfile -ExecutionPolicy Bypass -File $launcherSetup -Action "status" -AppDir $resolvedDir 2>$null
            if ($LASTEXITCODE -eq 0 -and $stOut) {
                $stObj = $stOut | ConvertFrom-Json
                $guardRunning = [bool]$stObj.guardRunning
            }
        } catch {}
    }
    Write-Host ("ℹ️ Antigravity 目录: {0}" -f $resolvedDir) -ForegroundColor Gray
    Write-Host ("   版本: {0} | 已注入思考翻译: {1} | Meme 共存: {2} | 会话统计共存: {3} | 更新自愈守护: {4} (运行中: {5})" -f $info.version, $info.patched, $info.memePreserved, $info.convStatsPreserved, $launcherReg, $guardRunning) -ForegroundColor Cyan
    Write-Output $res.Stdout
    exit 0
}

$mainIpcPath = Resolve-PluginFile "main_ipc.js"
$preloadUiPath = Resolve-PluginFile "preload_ui.js"
if (-not $mainIpcPath -or -not $preloadUiPath) {
    Write-Error "❌ 缺少插件核心文件 (main_ipc.js / preload_ui.js)。"
    exit 1
}

if ($AutoRestart) {
    if (Test-IsAntigravityAncestor) {
        $selfPath = Join-Path (Get-UserHome) ".gemini\config\plugins\agy-cot-zh\apply_patch.ps1"
        Write-Error ("❌ 当前脚本正运行在 Antigravity 子进程中，执行 -AutoRestart 会强行结束 Antigravity 导致脚本中断！请在外部 PowerShell 中执行：`npowershell -NoProfile -ExecutionPolicy Bypass -File `"{0}`" -AppDir `"{1}`" -AutoRestart" -f $selfPath, $resolvedDir)
        exit 2
    }
    $running = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue
    if ($running) {
        Write-Host "⏳ 正在关闭运行中的 Antigravity 以释放 app.asar 锁..." -ForegroundColor Yellow
        Stop-Process -Name "Antigravity" -Force -ErrorAction SilentlyContinue
        $deadline = (Get-Date).AddSeconds(8)
        while ((Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) {
            Start-Sleep -Milliseconds 250
        }
    }
}

$asarBackup = Join-Path $resolvedDir "resources\app.asar.backup_cotzh"

$res = Invoke-CotPatcher $resolvedDir $patcherPath @{
    AGYCOT_MODE = "patch"
    AGYCOT_ASAR = $asarPath
    AGYCOT_BACKUP = $asarBackup
    AGYCOT_MAIN_IPC = $mainIpcPath
    AGYCOT_PRELOAD_UI = $preloadUiPath
}

if ($res.ExitCode -ne 0) {
    $msg = if ($res.Stderr) { $res.Stderr } else { $res.Stdout }
    Write-Error $msg
    exit $res.ExitCode
}

$info = ($res.Stdout -split "`r?`n" | Select-Object -Last 1) | ConvertFrom-Json
Write-Host "✅ AGY 思考过程翻译补丁已成功写入 app.asar！" -ForegroundColor Green
Write-Host ("   安装目录: {0}" -f $resolvedDir) -ForegroundColor Gray
Write-Host ("   版本: {0} | 备份: {1} | Meme 共存: {2} | 会话统计共存: {3}" -f $info.version, $info.backupAction, $info.memePreserved, $info.convStatsPreserved) -ForegroundColor Gray
Write-Host ("   dist/main.js: {0} -> {1} 字节 | dist/preload.js: {2} -> {3} 字节 | 归档文件数: {4}" -f $info.mainBytes.before, $info.mainBytes.after, $info.preloadBytes.before, $info.preloadBytes.after, $info.packedCount) -ForegroundColor Gray

if (-not $NoLauncher) {
    $launcherSetup = Resolve-PluginFile "launcher_setup.ps1"
    if ($launcherSetup) {
        $pluginRootDir = Split-Path -Parent $patcherPath
        $lJson = & powershell -NoProfile -ExecutionPolicy Bypass -File $launcherSetup -Action "register" -PluginId "agy-cot-zh" -PluginDir $pluginRootDir -AppDir $resolvedDir
        if ($LASTEXITCODE -eq 0 -and $lJson) {
            try {
                $lObj = $lJson | ConvertFrom-Json
                Write-Host ("🛡️ 已启用后台更新自愈守护（不改任何快捷方式，开机自启={0}，运行中={1}；AGY 更新后退出客户端瞬间自动恢复补丁）" -f [bool]$lObj.startupRegistered, [bool]$lObj.guardRunning) -ForegroundColor Cyan
            } catch {}
        } else {
            Write-Warning "注册更新自愈守护时出现警告，但不影响主补丁使用。"
        }
    }
}

if ($AutoRestart) {
    $exe = Join-Path $resolvedDir "Antigravity.exe"
    if (Test-Path $exe) {
        Start-Process $exe
        Write-Host "🚀 已自动重启 Antigravity 客户端！" -ForegroundColor Cyan
    }
} else {
    Write-Host "👉 请完全重启 Antigravity 客户端以启用思考过程翻译。" -ForegroundColor Yellow
}