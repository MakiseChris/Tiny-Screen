[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$temp = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
$test = Join-Path $temp ('TinyScreen Offline ' + [guid]::NewGuid().ToString('N'))
$setup = Join-Path $test 'Installer.exe'
$dest = Join-Path $test 'New PC'
$original = @{}
foreach ($key in 'PATH','USERPROFILE','LOCALAPPDATA','NODE_PATH','NODE_OPTIONS','TINYSCREEN_LOGS') {
    $original[$key] = [Environment]::GetEnvironmentVariable($key,'Process')
}
try {
    New-Item -Path $test -ItemType Directory | Out-Null
    Copy-Item -LiteralPath (Join-Path $root 'TinyScreen-Setup.exe') -Destination $setup
    Copy-Item -LiteralPath (Join-Path $root 'test\package-smoke.js') -Destination $test
    $env:LOCALAPPDATA = Join-Path $test 'Local data'
    $env:USERPROFILE = Join-Path $test 'Profile'
    $env:PATH = "$env:SystemRoot\System32;$env:SystemRoot"
    $env:NODE_PATH = ''
    $env:NODE_OPTIONS = ''
    $env:TINYSCREEN_LOGS = '0'
    Push-Location -LiteralPath $test
    try {
        & $setup --extract $dest | Out-Null
        if ($LASTEXITCODE -ne 0) { throw 'Cannot extract installer' }
        $engine = Join-Path $dest 'engine'
        $node = Join-Path $engine 'node.exe'
        if (Get-Command node.exe -ErrorAction SilentlyContinue) { throw 'Unexpected global Node' }
        if ((& $node -p "require('node:os').homedir()") -ne $env:USERPROFILE) { throw 'Unexpected profile' }
        & $node (Join-Path $test 'package-smoke.js')
        if ($LASTEXITCODE -ne 0) { throw 'Service smoke test failed' }
        Add-Type -AssemblyName PresentationFramework,PresentationCore,WindowsBase
        [Windows.Application]::ResourceAssembly = [Reflection.Assembly]::Load([IO.File]::ReadAllBytes((Join-Path $dest 'TinyScreen.exe')))
        $service = [TinyScreen.Service]::new($engine)
        $agents = $service.Agents('inspect',$null).GetAwaiter().GetResult()
        if (!$agents.codex.paused -or !$agents.antigravity.paused) { throw 'Missing disconnect state' }
        foreach ($id in 'codex','antigravity') {
            $connected = $service.Agents('connect',$id).GetAwaiter().GetResult()
            if ($connected.$id.hook -ne 'ready' -or $connected.$id.paused) { throw 'Connect failed' }
            $off = $service.Agents('disconnect',$id).GetAwaiter().GetResult()
            if (!$off.$id.paused -or $off.$id.owned) { throw 'Disconnect failed' }
        }
        Write-Output 'Bundled Codex and Antigravity integrations passed.'
        $state = $service.Offline('state',$null,$null).GetAwaiter().GetResult()
        $png = $service.Preview($state.config, 'clock', $false).GetAwaiter().GetResult()
        if ($state.config.brightness -ne 43 -or $png.Length -lt 100) { throw 'Desktop offline preview failed' }
        Write-Output 'Bundled desktop offline state and preview passed.'
    } finally { Pop-Location }
} finally {
    foreach ($key in $original.Keys) { [Environment]::SetEnvironmentVariable($key,$original[$key],'Process') }
    if ((Test-Path -LiteralPath $test) -and (Split-Path -Parent (Resolve-Path -LiteralPath $test).Path) -eq $temp -and (Split-Path -Leaf $test) -match '^TinyScreen Offline [a-f0-9]{32}$') {
        [IO.Directory]::Delete($test,$true)
    }
}
