[CmdletBinding()]
param([switch]$Remove, [switch]$Status)
$ErrorActionPreference = 'Stop'
$name = 'TinyScreen Agent Monitor'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$scriptPath = Join-Path $PSScriptRoot 'Start-TinyScreen.ps1'
$exe = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = '-NoProfile -NonInteractive -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File "' + $scriptPath + '"'
$folder = [Environment]::GetFolderPath('Startup')
$link = Join-Path $folder 'TinyScreen Agent Monitor.lnk'
$shell = New-Object -ComObject WScript.Shell
$old = Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue
if ($old -and (@($old.Actions).Count -ne 1 -or $old.Actions.Execute -ne $exe -or $old.Actions.Arguments -ne $arguments)) {
    throw 'Task name in use by a different command.'
}
$hasLink = Test-Path -LiteralPath $link
if ($hasLink) {
    $existing = $shell.CreateShortcut($link)
    if ($existing.TargetPath -ne $exe -or $existing.Arguments -ne $arguments) { throw 'Startup shortcut name in use.' }
}
if ($Status) {
    if ($hasLink -or ($old -and $old.State -ne 'Disabled')) { 'on' } else { 'off' }
    return
}
if ($Remove) {
    if ($old) { Unregister-ScheduledTask -TaskName $name -TaskPath '\' -Confirm:$false }
    if ($hasLink) { Remove-Item -LiteralPath $link }
    return
}
if ($hasLink) { return }
if ($old) { Enable-ScheduledTask -TaskName $name -TaskPath '\'; return }
$action = New-ScheduledTaskAction -Execute $exe -Argument $arguments -WorkingDirectory (Split-Path -Parent $PSScriptRoot)
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $identity
$principal = New-ScheduledTaskPrincipal -UserId $identity -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
try {
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Principal $principal -Description 'Start TinyScreen for the signed-in user'
} catch {
    if (Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue) { throw }
    Write-Warning "Task registration failed: $_"
    $shortcut = $shell.CreateShortcut($link)
    $shortcut.TargetPath = $exe
    $shortcut.Arguments = $arguments
    $shortcut.WorkingDirectory = Split-Path -Parent $PSScriptRoot
    $shortcut.WindowStyle = 7
    $shortcut.Save()
    Write-Output "Installed startup shortcut: $link"
}
