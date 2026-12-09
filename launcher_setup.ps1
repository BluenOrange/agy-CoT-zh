# AGY Shared Non-Invasive Auto-Heal Guard Setup (解锁瞬间自动补丁守护，不改任何快捷方式)
param(
    [ValidateSet("register", "unregister", "status", "stop-guard", "restore-shortcuts")]
    [string]$Action = "status",
    [string]$PluginId,
    [string]$PluginDir,
    [string]$AppDir,
    [string]$LauncherDir,
    [switch]$SkipStartup,
    [switch]$NoStartGuard
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"

$RUN_REG_PATH = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run"
$RUN_VALUE_NAME = "AGYAutoHealGuard"

function Get-UserHome {
    if ($env:USERPROFILE) { return $env:USERPROFILE }
    return $HOME
}

function ConvertTo-PlainMap($obj) {
    if ($null -eq $obj) { return $null }
    if ($obj -is [System.Collections.IDictionary]) {
        $m = [ordered]@{}
        foreach ($k in $obj.Keys) { $m[$k] = ConvertTo-PlainMap $obj[$k] }
        return $m
    }
    if ($obj -is [PSCustomObject]) {
        $m = [ordered]@{}
        foreach ($p in $obj.PSObject.Properties) { $m[$p.Name] = ConvertTo-PlainMap $p.Value }
        return $m
    }
    if (($obj -is [System.Collections.IEnumerable]) -and -not ($obj -is [string])) {
        $arr = New-Object System.Collections.ArrayList
        foreach ($item in $obj) { [void]$arr.Add((ConvertTo-PlainMap $item)) }
        return ,$arr.ToArray()
    }
    return $obj
}

function Resolve-AntigravityDir([string]$ExplicitAppDir) {
    if ($ExplicitAppDir -and (Test-Path (Join-Path $ExplicitAppDir "Antigravity.exe"))) {
        return $ExplicitAppDir
    }
    $candidates = @()
    if ($env:LOCALAPPDATA) { $candidates += (Join-Path $env:LOCALAPPDATA "Programs\antigravity") }
    if ($env:ProgramFiles) { $candidates += (Join-Path $env:ProgramFiles "Antigravity") }
    if (${env:ProgramFiles(x86)}) { $candidates += (Join-Path ${env:ProgramFiles(x86)} "Antigravity") }
    $proc = Get-Process -Name "Antigravity" -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($proc -and $proc.Path) { $candidates += (Split-Path -Parent $proc.Path) }

    foreach ($dir in ($candidates | Where-Object { $_ } | Select-Object -Unique)) {
        if (Test-Path (Join-Path $dir "Antigravity.exe")) { return $dir }
    }
    return $null
}

function Get-PluginDescriptor([string]$Id, [string]$ExplicitDir) {
    $homeDir = Get-UserHome
    $dir = if ($ExplicitDir) { $ExplicitDir } else { Join-Path $homeDir ".gemini\config\plugins\$Id" }
    switch ($Id) {
        "agy-meme" {
            return [ordered]@{
                order = 10
                enabled = $true
                pluginDir = $dir
                patcher = (Join-Path $dir "asar_patcher.js")
                env = [ordered]@{
                    AGYM_MODE = "patch"
                    AGYM_ASAR = "{{ASAR}}"
                    AGYM_BACKUP = "{{RESOURCES}}\app.asar.backup_agymeme"
                    AGYM_INJECTOR = (Join-Path $dir "final_injector.js")
                }
                markers = [ordered]@{
                    main = @()
                    preload = @("/* AGY Meme Composer Injector */")
                }
            }
        }
        "agy-conv-stats" {
            return [ordered]@{
                order = 20
                enabled = $true
                pluginDir = $dir
                patcher = (Join-Path $dir "asar_patcher.js")
                env = [ordered]@{
                    AGYCS_MODE = "patch"
                    AGYCS_ASAR = "{{ASAR}}"
                    AGYCS_BACKUP = "{{RESOURCES}}\app.asar.backup_convstats"
                    AGYCS_MAIN_IPC = (Join-Path $dir "main_ipc.js")
                    AGYCS_PRELOAD_UI = (Join-Path $dir "preload_ui.js")
                }
                markers = [ordered]@{
                    main = @("/* === BEGIN AGY_CONV_STATS_MAIN === */")
                    preload = @("/* === BEGIN AGY_CONV_STATS_PRELOAD === */")
                }
            }
        }
        "agy-cot-zh" {
            return [ordered]@{
                order = 30
                enabled = $true
                pluginDir = $dir
                patcher = (Join-Path $dir "asar_patcher.js")
                env = [ordered]@{
                    AGYCOT_MODE = "patch"
                    AGYCOT_ASAR = "{{ASAR}}"
                    AGYCOT_BACKUP = "{{RESOURCES}}\app.asar.backup_cotzh"
                    AGYCOT_MAIN_IPC = (Join-Path $dir "main_ipc.js")
                    AGYCOT_PRELOAD_UI = (Join-Path $dir "preload_ui.js")
                }
                markers = [ordered]@{
                    main = @("/* === BEGIN AGY_COT_ZH_MAIN === */")
                    preload = @("/* === BEGIN AGY_COT_ZH_PRELOAD === */")
                }
            }
        }
        default {
            throw "未知插件 ID: $Id (支持: agy-meme, agy-conv-stats, agy-cot-zh)"
        }
    }
}

function Read-Manifest([string]$ManifestPath) {
    if (Test-Path -LiteralPath $ManifestPath) {
        try {
            $raw = [System.IO.File]::ReadAllText($ManifestPath, [System.Text.Encoding]::UTF8)
            if ($raw.Trim()) {
                $parsed = ConvertTo-PlainMap ($raw | ConvertFrom-Json)
                if ($parsed -is [System.Collections.IDictionary]) {
                    if (-not ($parsed.plugins -is [System.Collections.IDictionary])) { $parsed.plugins = [ordered]@{} }
                    if (-not ($parsed.shortcuts -is [System.Collections.IDictionary])) { $parsed.shortcuts = [ordered]@{} }
                    return $parsed
                }
            }
        } catch {}
    }
    return [ordered]@{
        schemaVersion = 2
        mode = "guard"
        appDir = ""
        plugins = [ordered]@{}
        shortcuts = [ordered]@{}
    }
}

function Save-Manifest([string]$ManifestPath, $Manifest) {
    $dir = Split-Path -Parent $ManifestPath
    if ($dir -and -not (Test-Path -LiteralPath $dir)) {
        New-Item -ItemType Directory -Path $dir -Force | Out-Null
    }
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $Manifest["schemaVersion"] = 2
    $Manifest["mode"] = "guard"
    $json = $Manifest | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($ManifestPath, $json, $utf8NoBom)
}

function Get-GuardProcessPids([string]$TargetLauncherDir) {
    $guardVbsPath = (Join-Path $TargetLauncherDir "guard.vbs").ToLowerInvariant()
    $pids = @()
    try {
        Get-CimInstance Win32_Process -Filter "Name='wscript.exe'" -ErrorAction SilentlyContinue | ForEach-Object {
            $cmd = [string]$_.CommandLine
            if ($cmd -and $cmd.ToLowerInvariant().Contains($guardVbsPath)) {
                $pids += [int]$_.ProcessId
            }
        }
    } catch {}
    return $pids
}

function Stop-GuardProcess([string]$TargetLauncherDir) {
    $stopFile = Join-Path $TargetLauncherDir "guard.stop"
    $pids = Get-GuardProcessPids $TargetLauncherDir
    if ($pids.Count -gt 0) {
        try {
            [System.IO.File]::WriteAllText($stopFile, "stop", [System.Text.Encoding]::ASCII)
        } catch {}
        foreach ($procId in $pids) {
            try { Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue } catch {}
        }
        $deadline = (Get-Date).AddSeconds(3)
        while ((Get-Date) -lt $deadline) {
            if ((Get-GuardProcessPids $TargetLauncherDir).Count -eq 0) { break }
            Start-Sleep -Milliseconds 100
        }
    }
    if (Test-Path -LiteralPath $stopFile) {
        Remove-Item -LiteralPath $stopFile -Force -ErrorAction SilentlyContinue
    }
    return $pids
}

function Start-GuardProcess([string]$TargetLauncherDir) {
    $guardVbs = Join-Path $TargetLauncherDir "guard.vbs"
    $wscriptExe = Join-Path $env:SystemRoot "System32\wscript.exe"
    if ((Test-Path -LiteralPath $guardVbs) -and (Test-Path -LiteralPath $wscriptExe)) {
        Start-Process -FilePath $wscriptExe -ArgumentList "//B //NoLogo `"$guardVbs`"" -WindowStyle Hidden | Out-Null
        $deadline = (Get-Date).AddSeconds(3)
        while ((Get-Date) -lt $deadline) {
            if ((Get-GuardProcessPids $TargetLauncherDir).Count -gt 0) { return $true }
            Start-Sleep -Milliseconds 100
        }
    }
    return ((Get-GuardProcessPids $TargetLauncherDir).Count -gt 0)
}

function Write-GuardFiles([string]$TargetLauncherDir, [string]$SourceLauncherJs, [string]$ExePath) {
    if (-not (Test-Path -LiteralPath $TargetLauncherDir)) {
        New-Item -ItemType Directory -Path $TargetLauncherDir -Force | Out-Null
    }
    if (-not (Test-Path -LiteralPath $SourceLauncherJs)) {
        throw "未找到 agy_launcher.js: $SourceLauncherJs"
    }
    Copy-Item -LiteralPath $SourceLauncherJs -Destination (Join-Path $TargetLauncherDir "agy_launcher.js") -Force

    if ($ExePath) {
        [System.IO.File]::WriteAllText((Join-Path $TargetLauncherDir "exe_path.txt"), $ExePath, [System.Text.Encoding]::Unicode)
    }

    $obsoleteVbs = Join-Path $TargetLauncherDir "launch.vbs"
    if (Test-Path -LiteralPath $obsoleteVbs) {
        Remove-Item -LiteralPath $obsoleteVbs -Force -ErrorAction SilentlyContinue
    }

    $vbsLines = @(
        'Option Explicit',
        'Dim fso, shell, launcherDir, exeFile, manifestFile, stateFile, stopFile, launcherJs',
        'Dim runOnce, i, exePath, appDir, asarPath, verifiedSig, curSig, needsHeal, failCount, runCnt, rc, procEnv, cmd',
        '',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'Set shell = CreateObject("WScript.Shell")',
        'launcherDir = fso.GetParentFolderName(WScript.ScriptFullName)',
        'exeFile = fso.BuildPath(launcherDir, "exe_path.txt")',
        'manifestFile = fso.BuildPath(launcherDir, "manifest.json")',
        'stateFile = fso.BuildPath(launcherDir, "guard_state.txt")',
        'stopFile = fso.BuildPath(launcherDir, "guard.stop")',
        'launcherJs = fso.BuildPath(launcherDir, "agy_launcher.js")',
        '',
        'runOnce = False',
        'For i = 0 To WScript.Arguments.Count - 1',
        '  If LCase(WScript.Arguments(i)) = "--once" Then runOnce = True',
        'Next',
        '',
        'If Not runOnce Then',
        '  If CountOtherGuards(WScript.ScriptFullName) > 0 Then WScript.Quit 0',
        'End If',
        '',
        'If ShouldStopNow() Then WScript.Quit 0',
        'exePath = ResolveExe()',
        'If exePath = "" Then WScript.Quit 1',
        'appDir = fso.GetParentFolderName(exePath)',
        'asarPath = fso.BuildPath(fso.BuildPath(appDir, "resources"), "app.asar")',
        'verifiedSig = TrimText(ReadTextFile(stateFile, False))',
        'needsHeal = False',
        'failCount = 0',
        '',
        'Do',
        '  If ShouldStopNow() Then Exit Do',
        '  If exePath = "" Or Not fso.FileExists(exePath) Then exePath = ResolveExe()',
        '  If exePath <> "" Then',
        '    appDir = fso.GetParentFolderName(exePath)',
        '    asarPath = fso.BuildPath(fso.BuildPath(appDir, "resources"), "app.asar")',
        '  End If',
        '  curSig = GetFileSig(asarPath)',
        '  If curSig <> "" And curSig <> verifiedSig Then needsHeal = True',
        '',
        '  If needsHeal And fso.FileExists(exePath) And fso.FileExists(launcherJs) Then',
        '    runCnt = CountRunningAntigravity(exePath)',
        '    If runCnt > 0 Then',
        '      If runOnce Then WScript.Quit 0',
        '      WScript.Sleep 800',
        '    Else',
        '      WScript.Sleep 250',
        '      Set procEnv = shell.Environment("PROCESS")',
        '      procEnv("ELECTRON_RUN_AS_NODE") = "1"',
        '      cmd = QuoteWinArg(exePath) & " " & QuoteWinArg(launcherJs) & " --heal-only --manifest " & QuoteWinArg(manifestFile)',
        '      On Error Resume Next',
        '      rc = shell.Run(cmd, 0, True)',
        '      If Err.Number <> 0 Then rc = 1',
        '      procEnv.Remove "ELECTRON_RUN_AS_NODE"',
        '      On Error GoTo 0',
        '      If rc = 0 Then',
        '        verifiedSig = GetFileSig(asarPath)',
        '        If verifiedSig <> "" Then WriteTextAscii stateFile, verifiedSig',
        '        needsHeal = False',
        '        failCount = 0',
        '        If runOnce Then WScript.Quit 0',
        '        WScript.Sleep 5000',
        '      Else',
        '        failCount = failCount + 1',
        '        If runOnce Then WScript.Quit rc',
        '        Dim backoffMs',
        '        backoffMs = 1500 * failCount',
        '        If backoffMs > 15000 Then backoffMs = 15000',
        '        WScript.Sleep backoffMs',
        '      End If',
        '    End If',
        '  Else',
        '    If runOnce Then WScript.Quit 0',
        '    WScript.Sleep 5000',
        '  End If',
        'Loop',
        '',
        'Function ResolveExe()',
        '  Dim p',
        '  p = TrimText(ReadTextFile(exeFile, True))',
        '  If p <> "" And fso.FileExists(p) Then',
        '    ResolveExe = p',
        '    Exit Function',
        '  End If',
        '  p = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe")',
        '  If fso.FileExists(p) Then',
        '    ResolveExe = p',
        '    Exit Function',
        '  End If',
        '  ResolveExe = ""',
        'End Function',
        '',
        'Function ShouldStopNow()',
        '  If fso.FileExists(stopFile) Then',
        '    On Error Resume Next',
        '    fso.DeleteFile stopFile, True',
        '    On Error GoTo 0',
        '    ShouldStopNow = True',
        '    Exit Function',
        '  End If',
        '  If Not fso.FileExists(manifestFile) Then',
        '    ShouldStopNow = True',
        '    Exit Function',
        '  End If',
        '  Dim mTxt',
        '  mTxt = ReadTextFile(manifestFile, False)',
        '  If InStr(1, mTxt, """patcher""", 1) = 0 Then',
        '    ShouldStopNow = True',
        '    Exit Function',
        '  End If',
        '  ShouldStopNow = False',
        'End Function',
        '',
        'Function ReadTextFile(path, isUnicode)',
        '  On Error Resume Next',
        '  If Not fso.FileExists(path) Then',
        '    ReadTextFile = ""',
        '    Exit Function',
        '  End If',
        '  Dim f, fmt',
        '  If isUnicode Then fmt = -1 Else fmt = 0',
        '  Set f = fso.OpenTextFile(path, 1, False, fmt)',
        '  If Err.Number = 0 And Not f Is Nothing Then',
        '    If Not f.AtEndOfStream Then ReadTextFile = f.ReadAll() Else ReadTextFile = ""',
        '    f.Close',
        '  Else',
        '    ReadTextFile = ""',
        '  End If',
        '  On Error GoTo 0',
        'End Function',
        '',
        'Sub WriteTextAscii(path, content)',
        '  On Error Resume Next',
        '  Dim f',
        '  Set f = fso.OpenTextFile(path, 2, True, 0)',
        '  If Err.Number = 0 And Not f Is Nothing Then',
        '    f.Write content',
        '    f.Close',
        '  End If',
        '  On Error GoTo 0',
        'End Sub',
        '',
        'Function TrimText(s)',
        '  s = Replace(s, vbCr, "")',
        '  s = Replace(s, vbLf, "")',
        '  TrimText = Trim(s)',
        'End Function',
        '',
        'Function GetFileSig(path)',
        '  On Error Resume Next',
        '  If Not fso.FileExists(path) Then',
        '    GetFileSig = ""',
        '    Exit Function',
        '  End If',
        '  Dim fl',
        '  Set fl = fso.GetFile(path)',
        '  If Err.Number <> 0 Then',
        '    GetFileSig = ""',
        '  Else',
        '    GetFileSig = CStr(fl.Size) & "|" & CStr(fl.DateLastModified)',
        '  End If',
        '  On Error GoTo 0',
        'End Function',
        '',
        'Function CountOtherGuards(scriptPath)',
        '  On Error Resume Next',
        '  Dim wmi, col, p, matches, lowPath, cmd',
        '  matches = 0',
        '  lowPath = LCase(scriptPath)',
        '  Set wmi = GetObject("winmgmts:\\.\root\cimv2")',
        '  If Err.Number <> 0 Then',
        '    CountOtherGuards = 0',
        '    Exit Function',
        '  End If',
        '  Set col = wmi.ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name=''wscript.exe''")',
        '  For Each p In col',
        '    If Not IsNull(p.CommandLine) Then',
        '      cmd = LCase(CStr(p.CommandLine))',
        '      If InStr(1, cmd, lowPath, 1) > 0 Then matches = matches + 1',
        '    End If',
        '  Next',
        '  If matches > 1 Then CountOtherGuards = matches - 1 Else CountOtherGuards = 0',
        '  On Error GoTo 0',
        'End Function',
        '',
        'Function CountRunningAntigravity(targetExe)',
        '  On Error Resume Next',
        '  Dim wmi, col, p, cnt, lowTarget, lowPath',
        '  cnt = 0',
        '  lowTarget = LCase(targetExe)',
        '  Set wmi = GetObject("winmgmts:\\.\root\cimv2")',
        '  If Err.Number <> 0 Then',
        '    CountRunningAntigravity = 1',
        '    Exit Function',
        '  End If',
        '  Set col = wmi.ExecQuery("SELECT ProcessId, ExecutablePath FROM Win32_Process WHERE Name=''Antigravity.exe''")',
        '  If Err.Number <> 0 Then',
        '    CountRunningAntigravity = 1',
        '    Exit Function',
        '  End If',
        '  For Each p In col',
        '    lowPath = ""',
        '    If Not IsNull(p.ExecutablePath) Then lowPath = LCase(CStr(p.ExecutablePath))',
        '    If lowPath = "" Or lowPath = lowTarget Then cnt = cnt + 1',
        '  Next',
        '  CountRunningAntigravity = cnt',
        '  On Error GoTo 0',
        'End Function',
        '',
        'Function QuoteWinArg(s)',
        '  If s = "" Then',
        '    QuoteWinArg = """"""',
        '    Exit Function',
        '  End If',
        '  Dim needQuote, i, ch, bsCount, res',
        '  needQuote = (InStr(s, " ") > 0) Or (InStr(s, vbTab) > 0) Or (InStr(s, """") > 0)',
        '  If Not needQuote Then',
        '    QuoteWinArg = s',
        '    Exit Function',
        '  End If',
        '  res = """"',
        '  bsCount = 0',
        '  For i = 1 To Len(s)',
        '    ch = Mid(s, i, 1)',
        '    If ch = "\" Then',
        '      bsCount = bsCount + 1',
        '    ElseIf ch = """" Then',
        '      res = res & String(bsCount * 2 + 1, "\") & """"',
        '      bsCount = 0',
        '    Else',
        '      If bsCount > 0 Then',
        '        res = res & String(bsCount, "\")',
        '        bsCount = 0',
        '      End If',
        '      res = res & ch',
        '    End If',
        '  Next',
        '  If bsCount > 0 Then res = res & String(bsCount * 2, "\")',
        '  QuoteWinArg = res & """"',
        'End Function'
    )
    $vbsText = ($vbsLines -join "`r`n") + "`r`n"
    [System.IO.File]::WriteAllText((Join-Path $TargetLauncherDir "guard.vbs"), $vbsText, [System.Text.Encoding]::ASCII)
}

function Restore-LegacyShortcuts($Manifest, [string]$TargetLauncherDir) {
    $wsh = New-Object -ComObject WScript.Shell
    $restored = @()
    $skipped = @()
    $keys = @($Manifest.shortcuts.Keys)
    foreach ($k in $keys) {
        $entry = $Manifest.shortcuts[$k]
        $lnkPath = $entry.path
        if (-not $lnkPath -or -not (Test-Path -LiteralPath $lnkPath)) {
            [void]$Manifest.shortcuts.Remove($k)
            continue
        }
        try {
            $sc = $wsh.CreateShortcut($lnkPath)
            $curTarget = [string]$sc.TargetPath
            $curArgs = [string]$sc.Arguments
            if (((Split-Path -Leaf $curTarget) -ieq "wscript.exe") -and ($curArgs -match "launch\.vbs")) {
                $sc.TargetPath = [string]$entry.targetPath
                $sc.Arguments = [string]$entry.arguments
                if ($entry.workingDirectory) { $sc.WorkingDirectory = [string]$entry.workingDirectory }
                $sc.IconLocation = [string]$entry.iconLocation
                $sc.Description = [string]$entry.description
                $sc.Save()
                $restored += $lnkPath
            }
            [void]$Manifest.shortcuts.Remove($k)
        } catch {
            $skipped += ("{0}: {1}" -f $lnkPath, $_.Exception.Message)
        }
    }
    $obsoleteVbs = Join-Path $TargetLauncherDir "launch.vbs"
    if (Test-Path -LiteralPath $obsoleteVbs) {
        Remove-Item -LiteralPath $obsoleteVbs -Force -ErrorAction SilentlyContinue
    }
    return [ordered]@{ restored = $restored; skipped = $skipped }
}

function Test-StartupRegistered([string]$TargetLauncherDir) {
    if (-not (Test-Path -LiteralPath $RUN_REG_PATH)) { return $false }
    try {
        $props = Get-ItemProperty -LiteralPath $RUN_REG_PATH -ErrorAction SilentlyContinue
        if ($null -eq $props) { return $false }
        $val = $props.PSObject.Properties[$RUN_VALUE_NAME]
        if ($null -eq $val) { return $false }
        $guardVbs = (Join-Path $TargetLauncherDir "guard.vbs").ToLowerInvariant()
        return ([string]$val.Value).ToLowerInvariant().Contains($guardVbs)
    } catch {
        return $false
    }
}

$homeDir = Get-UserHome
$resolvedLauncherDir = if ($LauncherDir) { $LauncherDir } else { Join-Path $homeDir ".gemini\config\agy-launcher" }
$manifestPath = Join-Path $resolvedLauncherDir "manifest.json"
$manifest = Read-Manifest $manifestPath

$resolvedAppDir = Resolve-AntigravityDir $AppDir
if (-not $resolvedAppDir -and $manifest.appDir) {
    if (Test-Path (Join-Path $manifest.appDir "Antigravity.exe")) { $resolvedAppDir = [string]$manifest.appDir }
}
$exePath = if ($resolvedAppDir) { Join-Path $resolvedAppDir "Antigravity.exe" } else { "" }

if ($Action -eq "status") {
    $pids = @(Get-GuardProcessPids $resolvedLauncherDir)
    $stateFile = Join-Path $resolvedLauncherDir "guard_state.txt"
    $lastSig = if (Test-Path -LiteralPath $stateFile) { ([System.IO.File]::ReadAllText($stateFile, [System.Text.Encoding]::ASCII)).Trim() } else { "" }
    $out = [ordered]@{
        launcherDir = $resolvedLauncherDir
        manifestExists = (Test-Path -LiteralPath $manifestPath)
        mode = "guard"
        appDir = $manifest.appDir
        plugins = @($manifest.plugins.Keys)
        guardRunning = ($pids.Count -gt 0)
        guardPids = $pids
        startupRegistered = (Test-StartupRegistered $resolvedLauncherDir)
        lastVerifiedSig = $lastSig
        legacyShortcutsPendingRestore = @($manifest.shortcuts.Keys | ForEach-Object { $manifest.shortcuts[$_].path })
    }
    Write-Output ($out | ConvertTo-Json -Depth 6)
    exit 0
}

if ($Action -eq "stop-guard") {
    $stopped = @(Stop-GuardProcess $resolvedLauncherDir)
    Write-Output ([ordered]@{ action = "stop-guard"; stoppedPids = $stopped } | ConvertTo-Json -Depth 4)
    exit 0
}

if ($Action -eq "restore-shortcuts") {
    $res = Restore-LegacyShortcuts $manifest $resolvedLauncherDir
    if (Test-Path -LiteralPath $manifestPath) { Save-Manifest $manifestPath $manifest }
    Write-Output ([ordered]@{ action = "restore-shortcuts"; restored = $res.restored; skipped = $res.skipped } | ConvertTo-Json -Depth 6)
    exit 0
}

if ($Action -eq "unregister") {
    if (-not $PluginId) { throw "unregister 需要指定 -PluginId" }
    if ($manifest.plugins.Contains($PluginId)) {
        [void]$manifest.plugins.Remove($PluginId)
    }
    $legacyRes = Restore-LegacyShortcuts $manifest $resolvedLauncherDir
    $guardStopped = $false
    $startupRemoved = $false

    if ($manifest.plugins.Count -eq 0) {
        $stopped = @(Stop-GuardProcess $resolvedLauncherDir)
        $guardStopped = ($stopped.Count -gt 0) -or ((Get-GuardProcessPids $resolvedLauncherDir).Count -eq 0)
        if (-not $SkipStartup -and (Test-Path -LiteralPath $RUN_REG_PATH)) {
            try {
                Remove-ItemProperty -LiteralPath $RUN_REG_PATH -Name $RUN_VALUE_NAME -ErrorAction SilentlyContinue
                $startupRemoved = -not (Test-StartupRegistered $resolvedLauncherDir)
            } catch {}
        }
        $stateFile = Join-Path $resolvedLauncherDir "guard_state.txt"
        if (Test-Path -LiteralPath $stateFile) {
            Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
        }
    }

    if (Test-Path -LiteralPath $manifestPath) { Save-Manifest $manifestPath $manifest }
    Write-Output ([ordered]@{
        action = "unregister"
        pluginId = $PluginId
        remainingPlugins = @($manifest.plugins.Keys)
        guardStopped = $guardStopped
        startupRemoved = $startupRemoved
        restoredShortcuts = $legacyRes.restored
    } | ConvertTo-Json -Depth 6)
    exit 0
}

if ($Action -eq "register") {
    if (-not $PluginId) { throw "register 需要指定 -PluginId" }
    if (-not $exePath -or -not (Test-Path -LiteralPath $exePath)) {
        throw "未找到 Antigravity.exe，无法注册更新自愈守护。"
    }

    $legacyRes = Restore-LegacyShortcuts $manifest $resolvedLauncherDir
    $manifest.appDir = $resolvedAppDir
    $manifest.plugins[$PluginId] = Get-PluginDescriptor $PluginId $PluginDir

    $sourceLauncherJs = Join-Path $PSScriptRoot "agy_launcher.js"
    Write-GuardFiles $resolvedLauncherDir $sourceLauncherJs $exePath

    # Invalidate cached verified sig so guard inspects current app.asar if needed
    $stateFile = Join-Path $resolvedLauncherDir "guard_state.txt"
    if (Test-Path -LiteralPath $stateFile) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
    }
    Save-Manifest $manifestPath $manifest

    if (-not $SkipStartup) {
        if (-not (Test-Path -LiteralPath $RUN_REG_PATH)) {
            New-Item -Path $RUN_REG_PATH -Force | Out-Null
        }
        $wscriptExe = Join-Path $env:SystemRoot "System32\wscript.exe"
        $guardVbsPath = Join-Path $resolvedLauncherDir "guard.vbs"
        Set-ItemProperty -LiteralPath $RUN_REG_PATH -Name $RUN_VALUE_NAME -Value "`"$wscriptExe`" //B //NoLogo `"$guardVbsPath`""
    }

    [void](Stop-GuardProcess $resolvedLauncherDir)
    $guardRunning = $false
    if (-not $NoStartGuard) {
        $guardRunning = Start-GuardProcess $resolvedLauncherDir
    }

    Write-Output ([ordered]@{
        action = "register"
        pluginId = $PluginId
        launcherDir = $resolvedLauncherDir
        mode = "guard"
        plugins = @($manifest.plugins.Keys)
        startupRegistered = (Test-StartupRegistered $resolvedLauncherDir)
        guardRunning = $guardRunning
        restoredLegacyShortcuts = $legacyRes.restored
    } | ConvertTo-Json -Depth 6)
    exit 0
}
