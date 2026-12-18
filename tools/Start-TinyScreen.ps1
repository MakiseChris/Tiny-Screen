[CmdletBinding()]
param([switch]$Recover, [switch]$Restart, [switch]$Stop, [string]$ServiceRoot)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
if ($ServiceRoot) { $root = [IO.Path]::GetFullPath($ServiceRoot) }
$entry = Join-Path $root 'server.js'
$runtime = Join-Path $root '.runtime'
$port = 8765
$node = Join-Path $root 'node.exe'
if (Test-Path -LiteralPath $node) {
    $runtime = Join-Path $env:LOCALAPPDATA 'TinyScreen'
    $env:NODE_PATH = ''
    $env:NODE_OPTIONS = ''
} else {
    if (Test-Path -LiteralPath (Join-Path $root 'installed.json')) { throw 'Missing bundled node.exe. Reinstall TinyScreen.' }
    $node = (Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
    if (!$node) { $node = Join-Path $env:ProgramFiles 'nodejs\node.exe' }
}

function Get-TinyScreenJson([string]$Path) {
    try {
        $request = [Net.HttpWebRequest]::Create("http://127.0.0.1:$port/$Path")
        $request.Proxy = $null
        $request.AllowAutoRedirect = $false
        $request.Timeout = 1500
        $request.ReadWriteTimeout = 1500
        $response = $request.GetResponse()
        try {
            $reader = [IO.StreamReader]::new($response.GetResponseStream())
            return ($reader.ReadToEnd() | ConvertFrom-Json)
        } finally { $response.Dispose() }
    } catch { return $null }
}
function Get-TinyScreenHealth {
    $result = Get-TinyScreenJson 'health'
    if ($result.ok -and $result.service -eq 'TinyScreen') { return $result }
}

$mutex = [Threading.Mutex]::new($false, 'Local\TinyScreen-Startup-8765')
$locked = $false
try {
    try { $locked = $mutex.WaitOne(15000) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Another TinyScreen start is still in progress.' }
    $existing = Get-TinyScreenHealth
    if ($existing -and !$Restart -and !$Stop) {
        Write-Output "TinyScreen is healthy on http://localhost:$port/ (PID $($existing.pid))."
        return
    }
    if (!$Stop -and (!(Test-Path -LiteralPath $node) -or !(Test-Path -LiteralPath (Join-Path $root 'node_modules\express')))) {
        throw "Missing TinyScreen runtime in $root."
    }
    $listener = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue |
        Select-Object -First 1
    if ($listener) {
        $owner = Get-CimInstance Win32_Process -Filter "ProcessId=$($listener.OwningProcess)"
        $command = '^(?:"[^"]*\\node\.exe"|[^\s]+\\node\.exe|node(?:\.exe)?)\s+"?'
        $expected = $command + [regex]::Escape($entry) + '"?\s*$'
        $state = if ($existing) { Get-TinyScreenJson 'manage/state' }
        if ($state.update -or $state.writingNetwork) { throw 'Device busy' }
        # npm start can pass a relative script path. Require the resolved entry
        # and PID from the local management endpoint in that case.
        $relative = $owner.CommandLine -match ($command + '(\.[\\/])?server\.js"?\s*$') -and
            $existing.pid -eq $owner.ProcessId -and $state.service.pid -eq $owner.ProcessId -and $state.service.entry -eq $entry
        if (!($Stop -or $Recover -or $Restart) -or $owner.Name -ne 'node.exe' -or
            (!$relative -and $owner.CommandLine.Trim() -notmatch $expected)) {
            throw "Port $port is occupied by PID $($listener.OwningProcess). No process was stopped."
        }
        if (!$Stop -and !$Restart -and (Get-TinyScreenHealth)) { return }
        $process = Get-Process -Id $owner.ProcessId
        if ([Math]::Abs(($process.StartTime - $owner.CreationDate).TotalSeconds) -gt 1) {
            throw 'Process identity changed. Try again.'
        }
        Stop-Process -InputObject $process -ErrorAction Stop
        if (!$process.WaitForExit(4000)) { throw 'Service did not exit.' }
    }
    if ($Stop) {
        if (!$listener -and $existing) { throw 'Could not verify the listening process.' }
        return
    }
    New-Item -ItemType Directory -Path $runtime -Force | Out-Null
    $env:PORT = "$port"
    $child = Start-Process -FilePath $node -ArgumentList ('"' + $entry + '"') -WorkingDirectory $root -WindowStyle Hidden -PassThru -RedirectStandardOutput (Join-Path $runtime 'server.log') -RedirectStandardError (Join-Path $runtime 'error.log')
    for ($i = 0; $i -lt 32; $i++) {
        Start-Sleep -Milliseconds 250
        $health = Get-TinyScreenHealth
        if ($health -and $health.pid -eq $child.Id) {
            Write-Output "TinyScreen started on http://localhost:$port/ (PID $($child.Id))."
            return
        }
        if ($child.HasExited) { break }
    }
    throw "Start failed. See $runtime\error.log"
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
