# AGY 思考过程翻译 (agy-cot-zh) 客户端精准卸载脚本（保留其他插件补丁）
param(
    [string]$AppDir,
    [switch]$AutoRestart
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
    Write-Error "❌ 未检测到 Antigravity 的 resources\app.asar。请使用 -AppDir `"<Antigravity安装目录>`" 指定路径。"
    exit 1
}

$patcherPath = Resolve-PluginFile "asar_patcher.js"
if (-not $patcherPath) {
    Write-Error "❌ 未找到 asar_patcher.js，无法执行卸载。"
    exit 1
}

if ($AutoRestart) {
    if (Test-IsAntigravityAncestor) {
        $selfPath = Join-Path (Get-UserHome) ".gemini\config\plugins\agy-cot-zh\uninstall_patch.ps1"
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

$asarPath = Join-Path $resolvedDir "resources\app.asar"

$res = Invoke-CotPatcher $resolvedDir $patcherPath @{
    AGYCOT_MODE = "unpatch"
    AGYCOT_ASAR = $asarPath
}

if ($res.ExitCode -ne 0) {
    $msg = if ($res.Stderr) { $res.Stderr } else { $res.Stdout }
    Write-Error $msg
    exit $res.ExitCode
}

$info = ($res.Stdout -split "`r?`n" | Select-Object -Last 1) | ConvertFrom-Json
if ($info.status -eq "already_clean") {
    Write-Host ("ℹ️ 当前 app.asar ({0}) 未包含 AGY 思考过程翻译补丁，无需卸载。" -f $info.version) -ForegroundColor Gray
} else {
    Write-Host ("✅ AGY 思考过程翻译补丁已从 app.asar ({0}) 中精准卸载！Meme 共存: {1} | 会话统计共存: {2}" -f $info.version, $info.memePreserved, $info.convStatsPreserved) -ForegroundColor Green
    if (-not $AutoRestart) {
        Write-Host "👉 重启 Antigravity 后界面恢复。" -ForegroundColor Yellow
    }
}

$launcherSetup = Resolve-PluginFile "launcher_setup.ps1"
if ($launcherSetup) {
    $uJson = & powershell -NoProfile -ExecutionPolicy Bypass -File $launcherSetup -Action "unregister" -PluginId "agy-cot-zh" -AppDir $resolvedDir
    if ($LASTEXITCODE -eq 0 -and $uJson) {
        try {
            $uObj = $uJson | ConvertFrom-Json
            if ($uObj.restoredShortcuts -and @($uObj.restoredShortcuts).Count -gt 0) {
                Write-Host ("🔓 已还原 {0} 个旧版快捷方式为原版直连 Antigravity.exe。" -f @($uObj.restoredShortcuts).Count) -ForegroundColor Cyan
            }
            if ($uObj.guardStopped -or $uObj.startupRemoved) {
                Write-Host "🛑 所有自愈插件已卸载，后台更新自愈守护与开机自启已清理。" -ForegroundColor Cyan
            }
        } catch {}
    }
}

if ($AutoRestart) {
    $exe = Join-Path $resolvedDir "Antigravity.exe"
    if (Test-Path $exe) {
        Start-Process $exe
        Write-Host "🚀 已自动重启 Antigravity 客户端！" -ForegroundColor Cyan
    }
}