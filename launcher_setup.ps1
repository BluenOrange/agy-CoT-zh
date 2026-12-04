# AGY Shared Auto-Heal Shortcut Launcher Setup (零常驻更新自愈启动器)
param(
    [ValidateSet("register", "unregister", "status", "restore-shortcuts")]
    [string]$Action = "status",
    [string]$PluginId,
    [string]$PluginDir,
    [string]$AppDir,
    [string]$LauncherDir,
    [string[]]$ShortcutRoots
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = "Stop"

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

function Get-DefaultShortcutRoots {
    $roots = @()
    $d1 = [Environment]::GetFolderPath('Desktop')
    $d2 = [Environment]::GetFolderPath('CommonDesktopDirectory')
    if ($d1) { $roots += $d1 }
    if ($d2) { $roots += $d2 }
    if ($env:APPDATA) {
        $roots += (Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs")
        $roots += (Join-Path $env:APPDATA "Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar")
    }
    if ($env:ProgramData) {
        $roots += (Join-Path $env:ProgramData "Microsoft\Windows\Start Menu\Programs")
    }
    return ($roots | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -Unique)
}

function Get-ShortcutId([string]$FullPath) {
    $base = ([System.IO.Path]::GetFileNameWithoutExtension($FullPath).ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')
    if (-not $base) { $base = "antigravity" }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try {
        $bytes = [System.Text.Encoding]::UTF8.GetBytes($FullPath.ToLowerInvariant())
        $hex = ([BitConverter]::ToString($sha.ComputeHash($bytes)) -replace '-', '').Substring(0, 8).ToLowerInvariant()
        return "$base-$hex"
    } finally {
        $sha.Dispose()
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
        schemaVersion = 1
        appDir = ""
        plugins = [ordered]@{}
        shortcuts = [ordered]@{}
    }
}

function Save-Manifest([string]$ManifestPath, $Manifest) {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    $json = $Manifest | ConvertTo-Json -Depth 10
    [System.IO.File]::WriteAllText($ManifestPath, $json, $utf8NoBom)
}

function Write-LauncherShim([string]$TargetLauncherDir, [string]$SourceLauncherJs, [string]$ExePath) {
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

    $vbsLines = @(
        'Option Explicit',
        'Dim fso, shell, launcherDir, exeFile, exePath, launcherJs, f, cmd, i, procEnv, rc, afterSep, a',
        'Set fso = CreateObject("Scripting.FileSystemObject")',
        'Set shell = CreateObject("WScript.Shell")',
        'launcherDir = fso.GetParentFolderName(WScript.ScriptFullName)',
        'exeFile = fso.BuildPath(launcherDir, "exe_path.txt")',
        'launcherJs = fso.BuildPath(launcherDir, "agy_launcher.js")',
        'exePath = ""',
        'If fso.FileExists(exeFile) Then',
        '  On Error Resume Next',
        '  Set f = fso.OpenTextFile(exeFile, 1, False, -1)',
        '  If Err.Number = 0 And Not f Is Nothing Then',
        '    If Not f.AtEndOfStream Then exePath = Trim(f.ReadLine())',
        '    f.Close',
        '  End If',
        '  On Error GoTo 0',
        'End If',
        'If exePath = "" Or Not fso.FileExists(exePath) Then',
        '  exePath = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%\Programs\antigravity\Antigravity.exe")',
        'End If',
        'If Not fso.FileExists(exePath) Then WScript.Quit 1',
        'Set procEnv = shell.Environment("PROCESS")',
        'If fso.FileExists(launcherJs) Then',
        '  cmd = QuoteWinArg(exePath) & " " & QuoteWinArg(launcherJs)',
        '  For i = 0 To WScript.Arguments.Count - 1',
        '    cmd = cmd & " " & QuoteWinArg(WScript.Arguments(i))',
        '  Next',
        '  procEnv("ELECTRON_RUN_AS_NODE") = "1"',
        '  On Error Resume Next',
        '  rc = shell.Run(cmd, 0, False)',
        '  If Err.Number = 0 Then WScript.Quit 0',
        '  On Error GoTo 0',
        'End If',
        'On Error Resume Next',
        'procEnv.Remove "ELECTRON_RUN_AS_NODE"',
        'On Error GoTo 0',
        'cmd = QuoteWinArg(exePath)',
        'afterSep = False',
        'For i = 0 To WScript.Arguments.Count - 1',
        '  a = WScript.Arguments(i)',
        '  If afterSep Then',
        '    cmd = cmd & " " & QuoteWinArg(a)',
        '  ElseIf a = "--" Then',
        '    afterSep = True',
        '  End If',
        'Next',
        'shell.Run cmd, 1, False',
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
    [System.IO.File]::WriteAllText((Join-Path $TargetLauncherDir "launch.vbs"), $vbsText, [System.Text.Encoding]::ASCII)
}

function Restore-SavedShortcuts($Manifest) {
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
    return [ordered]@{ restored = $restored; skipped = $skipped }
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
    $out = [ordered]@{
        launcherDir = $resolvedLauncherDir
        manifestExists = (Test-Path -LiteralPath $manifestPath)
        appDir = $manifest.appDir
        plugins = @($manifest.plugins.Keys)
        shortcuts = @($manifest.shortcuts.Keys | ForEach-Object { $manifest.shortcuts[$_].path })
    }
    Write-Output ($out | ConvertTo-Json -Depth 6)
    exit 0
}

if ($Action -eq "restore-shortcuts") {
    $res = Restore-SavedShortcuts $manifest
    if (Test-Path -LiteralPath $manifestPath) { Save-Manifest $manifestPath $manifest }
    Write-Output ([ordered]@{ action = "restore-shortcuts"; restored = $res.restored; skipped = $res.skipped } | ConvertTo-Json -Depth 6)
    exit 0
}

if ($Action -eq "unregister") {
    if (-not $PluginId) { throw "unregister 需要指定 -PluginId" }
    if ($manifest.plugins.Contains($PluginId)) {
        [void]$manifest.plugins.Remove($PluginId)
    }
    $restored = @()
    $skipped = @()
    if ($manifest.plugins.Count -eq 0) {
        $r = Restore-SavedShortcuts $manifest
        $restored = $r.restored
        $skipped = $r.skipped
    }
    if (Test-Path -LiteralPath $manifestPath) { Save-Manifest $manifestPath $manifest }
    Write-Output ([ordered]@{
        action = "unregister"
        pluginId = $PluginId
        remainingPlugins = @($manifest.plugins.Keys)
        restoredShortcuts = $restored
        skippedShortcuts = $skipped
    } | ConvertTo-Json -Depth 6)
    exit 0
}

if ($Action -eq "register") {
    if (-not $PluginId) { throw "register 需要指定 -PluginId" }
    if (-not $exePath -or -not (Test-Path -LiteralPath $exePath)) {
        throw "未找到 Antigravity.exe，无法注册自动恢复启动器。"
    }
    $sourceLauncherJs = Join-Path $PSScriptRoot "agy_launcher.js"
    Write-LauncherShim $resolvedLauncherDir $sourceLauncherJs $exePath

    $manifest.appDir = $resolvedAppDir
    $manifest.plugins[$PluginId] = Get-PluginDescriptor $PluginId $PluginDir

    $roots = if ($ShortcutRoots -and $ShortcutRoots.Count -gt 0) { $ShortcutRoots } else { Get-DefaultShortcutRoots }
    $wsh = New-Object -ComObject WScript.Shell
    $wscriptExe = Join-Path $env:SystemRoot "System32\wscript.exe"
    $launchVbsPath = Join-Path $resolvedLauncherDir "launch.vbs"

    $hooked = @()
    $skipped = @()

    foreach ($rootDir in $roots) {
        if (-not $rootDir -or -not (Test-Path -LiteralPath $rootDir)) { continue }
        $links = Get-ChildItem -LiteralPath $rootDir -Filter "*Antigravity*.lnk" -Recurse -File -ErrorAction SilentlyContinue
        foreach ($lnk in $links) {
            try {
                $sc = $wsh.CreateShortcut($lnk.FullName)
                $t = [string]$sc.TargetPath
                $a = [string]$sc.Arguments
                $leaf = if ($t) { Split-Path -Leaf $t } else { "" }
                $isAgyExe = ($leaf -ieq "Antigravity.exe")
                $isHooked = ($leaf -ieq "wscript.exe") -and ($a -match "launch\.vbs")
                if (-not $isAgyExe -and -not $isHooked) { continue }

                $scId = Get-ShortcutId $lnk.FullName
                if (-not $isHooked) {
                    $manifest.shortcuts[$scId] = [ordered]@{
                        path = $lnk.FullName
                        targetPath = $t
                        arguments = $a
                        workingDirectory = [string]$sc.WorkingDirectory
                        iconLocation = [string]$sc.IconLocation
                        description = [string]$sc.Description
                    }
                } elseif (-not $manifest.shortcuts.Contains($scId)) {
                    $manifest.shortcuts[$scId] = [ordered]@{
                        path = $lnk.FullName
                        targetPath = $exePath
                        arguments = ""
                        workingDirectory = $resolvedAppDir
                        iconLocation = "$exePath,0"
                        description = [string]$sc.Description
                    }
                }

                $savedOrig = $manifest.shortcuts[$scId]
                $origTargetExe = if ($savedOrig.targetPath -and (Test-Path -LiteralPath $savedOrig.targetPath)) { [string]$savedOrig.targetPath } else { $exePath }
                $origIcon = [string]$savedOrig.iconLocation
                $desiredIcon = if ([string]::IsNullOrWhiteSpace($origIcon) -or $origIcon.StartsWith(",")) { "$origTargetExe,0" } else { $origIcon }

                $sc.TargetPath = $wscriptExe
                $sc.Arguments = ("//B //NoLogo `"{0}`" --shortcut-id={1} --" -f $launchVbsPath, $scId)
                $sc.WorkingDirectory = if ($savedOrig.workingDirectory) { [string]$savedOrig.workingDirectory } else { $resolvedAppDir }
                $sc.IconLocation = $desiredIcon
                $sc.Save()
                $hooked += $lnk.FullName
            } catch {
                $skipped += ("{0}: {1}" -f $lnk.FullName, $_.Exception.Message)
            }
        }
    }

    Save-Manifest $manifestPath $manifest
    Write-Output ([ordered]@{
        action = "register"
        pluginId = $PluginId
        launcherDir = $resolvedLauncherDir
        plugins = @($manifest.plugins.Keys)
        hookedShortcuts = $hooked
        skippedShortcuts = $skipped
    } | ConvertTo-Json -Depth 6)
    exit 0
}
