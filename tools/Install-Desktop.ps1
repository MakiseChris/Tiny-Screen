[CmdletBinding(DefaultParameterSetName='Install')]
param(
    [Parameter(Mandatory,ParameterSetName='Install')][switch]$Install,
    [Parameter(ParameterSetName='Install')][switch]$Codex,
    [Parameter(ParameterSetName='Install')][switch]$Antigravity,
    [Parameter(Mandatory,ParameterSetName='Remove')][switch]$Remove
)
$ErrorActionPreference = 'Stop'
$target = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Programs\TinyScreen'
$data = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'TinyScreen'
$engine = Join-Path $target 'engine'
$exe = Join-Path $target 'TinyScreen.exe'
$location = Join-Path $target 'project.txt'
$uninstaller = Join-Path $target 'Install-Desktop.ps1'
$registration = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\TinyScreen.Settings'
$ps = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$windowsShell = New-Object -ComObject WScript.Shell
$paths = foreach ($folder in 'Programs','DesktopDirectory') {
    Join-Path ([Environment]::GetFolderPath($folder)) 'TinyScreen.lnk'
}
$env:NODE_OPTIONS = ''
$env:NODE_PATH = ''
$env:LOCALAPPDATA = Split-Path -Parent $data
$env:PSModulePath = "$PSHOME\Modules;$env:PSModulePath"

function Get-TinyScreenHash([string]$Path) {
    $sha = [Security.Cryptography.SHA256]::Create()
    $stream = [IO.File]::OpenRead($Path)
    try { return [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-','') }
    finally { $stream.Dispose(); $sha.Dispose() }
}

function Assert-TinyScreenEngine([string]$Path) {
    $marker = Join-Path $Path 'installed.json'
    if ((Get-Item -LiteralPath $Path -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link.' }
    if (!(Test-Path -LiteralPath $marker) -or (Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json).product -ne 'TinyScreen') {
        throw "Not a TinyScreen installation: $Path"
    }
}
function Remove-TinyScreenEngine([string]$Path) {
    $resolved = (Resolve-Path -LiteralPath $Path).Path
    if ((Split-Path -Parent $resolved) -ne $target -or (Split-Path -Leaf $resolved) -notmatch '^engine(\.[0-9a-f]{32})?$') {
        throw 'Unsafe runtime path.'
    }
    Assert-TinyScreenEngine $resolved
    [IO.Directory]::Delete($resolved, $true)
}
function Close-TinyScreenWindow {
    foreach ($p in Get-Process -Name TinyScreen -ErrorAction SilentlyContinue) {
        if ($p.Path -ne $exe) { continue }
        if (!$p.CloseMainWindow() -or !$p.WaitForExit(20000)) { throw 'Close TinyScreen settings before continuing.' }
    }
}
function Move-TinyScreenStartup([string]$FromRoot, [string]$ToRoot) {
    $name = 'TinyScreen Agent Monitor'
    $prefix = '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "'
    $from = $prefix + (Join-Path $FromRoot 'tools\Start-TinyScreen.ps1') + '"'
    $to = $prefix + (Join-Path $ToRoot 'tools\Start-TinyScreen.ps1') + '"'
    $task = Get-ScheduledTask -TaskPath '\' -TaskName $name -ErrorAction SilentlyContinue
    $link = Join-Path ([Environment]::GetFolderPath('Startup')) "$name.lnk"
    if ($task -and @($task.Actions).Count -eq 1 -and $task.Actions.Execute -eq $ps -and $task.Actions.Arguments -eq $from) {
        $action = New-ScheduledTaskAction -Execute $ps -Argument $to -WorkingDirectory $ToRoot
        Set-ScheduledTask -TaskName $name -TaskPath '\' -Action $action | Out-Null
    }
    if (Test-Path -LiteralPath $link) {
        $shortcut = $windowsShell.CreateShortcut($link)
        if ($shortcut.TargetPath -eq $ps -and $shortcut.Arguments -eq $from) {
            $shortcut.Arguments = $to
            $shortcut.WorkingDirectory = $ToRoot
            $shortcut.Save()
        }
    }
}
function Copy-TinyScreenData([string]$OldRoot) {
    # Never put these files in Setup. Migrate only on the original machine.
    foreach ($name in 'settings.json','sessions.json','metrics.json') {
        $from = Join-Path $OldRoot ".runtime\$name"
        $to = Join-Path $data $name
        if ((Test-Path -LiteralPath $from -PathType Leaf) -and !(Test-Path -LiteralPath $to)) {
            [IO.File]::Copy($from,$to)
        }
    }
    $key = Join-Path $OldRoot 'firmware\private\control.key'
    $dest = Join-Path $data 'control.key'
    if ((Test-Path -LiteralPath $key -PathType Leaf) -and (Get-Item -LiteralPath $key).Length -eq 32) {
        if (!(Test-Path -LiteralPath $dest)) { [IO.File]::Copy($key,$dest) }
        $image = Join-Path $OldRoot 'firmware\.pio\build\mg01_private\firmware.bin'
        $output = Join-Path $data 'firmware.bin'
        if ((Test-Path -LiteralPath $image -PathType Leaf) -and !(Test-Path -LiteralPath $output) -and
            (Get-TinyScreenHash $key) -eq (Get-TinyScreenHash $dest)) {
            [IO.File]::Copy($image,$output)
        }
    }
}
function Register-TinyScreenApp {
    foreach ($path in $paths) {
        $shortcut = $windowsShell.CreateShortcut($path)
        $shortcut.TargetPath = $exe
        $shortcut.IconLocation = "$exe,0"
        $shortcut.WorkingDirectory = $target
        $shortcut.Save()
    }
    if (!(Test-Path -LiteralPath $registration)) { New-Item -Path $registration -Force | Out-Null }
    $properties = @{
        DisplayName = 'TinyScreen'
        DisplayVersion = (Get-Item -LiteralPath $exe).VersionInfo.FileVersion
        DisplayIcon = "$exe,0"
        InstallLocation = $target
        UninstallString = '"' + $ps + '" -NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -File "' + $uninstaller + '" -Remove'
        NoModify = 1
        NoRepair = 1
    }
    foreach ($key in $properties.Keys) {
        Set-ItemProperty -LiteralPath $registration -Name $key -Value $properties[$key]
    }
}
function Remove-TinyScreenApp {
    if (!$existing -or $PSScriptRoot -ne $target) { throw 'Invalid uninstall location.' }
    Assert-TinyScreenEngine $engine
    Close-TinyScreenWindow
    & (Join-Path $engine 'tools\Start-TinyScreen.ps1') -Stop
    & (Join-Path $engine 'tools\Install-TinyScreen.ps1') -Remove
    & (Join-Path $engine 'node.exe') (Join-Path $engine 'tools\agent-hooks.js') '-' '--remove'
    foreach ($path in $paths) {
        if ((Test-Path -LiteralPath $path) -and $windowsShell.CreateShortcut($path).TargetPath -eq $exe) {
            Remove-Item -LiteralPath $path
        }
    }
    Remove-TinyScreenEngine $engine
    foreach ($file in $exe, $uninstaller) {
        if (Test-Path -LiteralPath $file) { Remove-Item -LiteralPath $file }
    }
    if (!(Get-ChildItem -LiteralPath $target -Force)) { [IO.Directory]::Delete($target) }
    Remove-Item -LiteralPath $registration
}
function Install-TinyScreenApp {
    $incoming = Join-Path $PSScriptRoot 'engine'
    Assert-TinyScreenEngine $incoming
    $legacy = if ($existing -and (Test-Path -LiteralPath $location)) {
        [IO.File]::ReadAllText($location).Trim()
    }
    if (!$existing -and (Test-Path -LiteralPath $target) -and (Get-ChildItem -LiteralPath $target -Force)) {
        throw 'Install folder already in use.'
    }
    $upgrade = Test-Path -LiteralPath $engine
    if ($upgrade) { Assert-TinyScreenEngine $engine }
    foreach ($path in $paths) {
        if ((Test-Path -LiteralPath $path) -and $windowsShell.CreateShortcut($path).TargetPath -ne $exe) {
            throw "Shortcut name already in use: $path"
        }
    }
    $node = Join-Path $incoming 'node.exe'
    if ((Get-TinyScreenHash $node) -ne (Get-Content (Join-Path $incoming 'installed.json') -Raw | ConvertFrom-Json).nodeSha256) {
        throw 'Node runtime integrity check failed.'
    }
    Push-Location -LiteralPath $incoming
    try {
        & $node -e "require('./server');require('@napi-rs/canvas').createCanvas(1,1).toBuffer('image/png')"
        if ($LASTEXITCODE -ne 0) { throw 'Runtime self-test failed.' }
    } finally { Pop-Location }
    New-Item -ItemType Directory -Path $data,$target -Force | Out-Null
    Close-TinyScreenWindow
    $previous = if ($legacy) { $legacy } else { $engine }
    $backup = $engine + '.' + [guid]::NewGuid().ToString('N')
    $launcher = Join-Path $incoming 'tools\Start-TinyScreen.ps1'
    $running = [bool](Get-NetTCPConnection -LocalPort 8765 -State Listen -ErrorAction SilentlyContinue)
    if ($running) {
        if (!$existing) { throw 'Port 8765 is in use. Stop the existing service and retry.' }
        & $launcher -Stop -ServiceRoot $previous
    }
    $activated = $false
    $backedUp = $false
    try {
        if ($legacy) { Copy-TinyScreenData $legacy }
        foreach ($name in 'TinyScreen.exe','Install-Desktop.ps1') {
            $file = Join-Path $target $name
            if (Test-Path -LiteralPath $file) { [IO.File]::Copy($file,(Join-Path $PSScriptRoot ($name+'.old'))) }
        }
        if ($upgrade) { [IO.Directory]::Move($engine,$backup); $backedUp = $true }
        [IO.Directory]::Move($incoming,$engine)
        $activated = $true
        [IO.File]::Copy((Join-Path $PSScriptRoot 'TinyScreen.exe'),$exe,$true)
        [IO.File]::Copy($PSCommandPath,$uninstaller,$true)
        if ($legacy) { Move-TinyScreenStartup $legacy $engine }
        # Persist initial choices before starting any agent discovery.
        if (!$existing) {
            foreach ($agent in 'codex','antigravity') {
                $enabled = if ($agent -eq 'codex') { $Codex } else { $Antigravity }
                $marker = Join-Path $data ($agent + '.disabled')
                if (!$enabled) { [IO.File]::WriteAllText($marker, '') }
                elseif (Test-Path -LiteralPath $marker) { Remove-Item -LiteralPath $marker }
            }
        }
        if ($running -or !$existing) { & (Join-Path $engine 'tools\Start-TinyScreen.ps1') }
        Register-TinyScreenApp
    } catch {
        $failure = $_
        if ($activated) {
            if ($legacy) { Move-TinyScreenStartup $engine $legacy }
            & (Join-Path $engine 'tools\Start-TinyScreen.ps1') -Stop
            Remove-TinyScreenEngine $engine
        }
        if ($backedUp) { [IO.Directory]::Move($backup,$engine) }
        foreach ($name in 'TinyScreen.exe','Install-Desktop.ps1') {
            $old = Join-Path $PSScriptRoot ($name+'.old')
            if (Test-Path -LiteralPath $old) { [IO.File]::Copy($old,(Join-Path $target $name),$true) }
            elseif (!$existing) { [IO.File]::Delete((Join-Path $target $name)) }
        }
        if ($running -and (Test-Path -LiteralPath (Join-Path $previous 'tools\Start-TinyScreen.ps1'))) {
            & (Join-Path $previous 'tools\Start-TinyScreen.ps1')
        }
        throw $failure
    }
    if ($backedUp) { Remove-TinyScreenEngine $backup }
    $options = @('-')
    if ($legacy) { $options = @($legacy) }
    if ($Codex) { $options += '--codex' }
    if ($Antigravity) { $options += '--antigravity' }
    if ($legacy -or $Codex -or $Antigravity) {
        & (Join-Path $engine 'node.exe') (Join-Path $engine 'tools\agent-hooks.js') @options
        if ($LASTEXITCODE -ne 0) { throw 'Installed. Check the agent hook configuration and retry integration.' }
    }
    if ($legacy) { Remove-Item -LiteralPath $location }
}
try {
    $existing = Get-ItemProperty -LiteralPath $registration -ErrorAction SilentlyContinue
    if ($existing -and $existing.InstallLocation -ne $target) { throw 'App registration already in use.' }
    if ((Test-Path -LiteralPath $target) -and ((Get-Item -LiteralPath $target -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw 'Invalid install directory.'
    }
    if ($Remove) { Remove-TinyScreenApp } else { Install-TinyScreenApp }
} catch {
    if ($Install) { [IO.File]::WriteAllText((Join-Path $PSScriptRoot 'install-error.txt'),$_.Exception.Message) }
    else {
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'TinyScreen') | Out-Null
    }
    throw
}
