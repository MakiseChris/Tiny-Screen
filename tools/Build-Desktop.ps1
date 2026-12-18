[CmdletBinding()]
param()
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$msbuild = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\MSBuild.exe'
if (!(Test-Path -LiteralPath $msbuild)) { $msbuild = Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\MSBuild.exe' }
& $msbuild (Join-Path $root 'desktop\TinyScreen.csproj') /nologo /verbosity:minimal /t:Build
if ($LASTEXITCODE -ne 0) { throw "Desktop build failed." }
$csc = Join-Path (Split-Path -Parent $msbuild) 'csc.exe'
$node = (Get-Command node.exe -CommandType Application | Select-Object -First 1).Source
$version = & $node -p 'process.version'
$build = Join-Path $root '.runtime\package'
New-Item -ItemType Directory -Path $build -Force | Out-Null
$license = Join-Path $build "Node-$version-LICENSE.txt"
if (!(Test-Path -LiteralPath $license)) {
    Invoke-WebRequest -UseBasicParsing -Uri "https://raw.githubusercontent.com/nodejs/node/$version/LICENSE" -OutFile $license
}
$stage = Join-Path $build ([guid]::NewGuid().ToString('N'))
$zip = Join-Path $build 'payload.zip'
$setup = Join-Path $root 'TinyScreen-Setup.exe'
$icon = Join-Path $root 'desktop\TinyScreen.ico'
Add-Type -AssemblyName System.IO.Compression.FileSystem
try {
    & $node (Join-Path $root 'tools\package-desktop.js') $stage $license
    if ($LASTEXITCODE -ne 0) { throw 'Packaging failed' }
    if (Test-Path -LiteralPath $zip) { [IO.File]::Delete($zip) }
    [IO.Compression.ZipFile]::CreateFromDirectory($stage, $zip)
    & $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 "/out:$setup" "/win32icon:$icon" "/resource:$zip,payload.zip" /r:System.IO.Compression.dll /r:System.IO.Compression.FileSystem.dll /r:System.Windows.Forms.dll /r:System.Drawing.dll (Join-Path $root 'desktop\Setup.cs')
    if ($LASTEXITCODE -ne 0) { throw 'Installer build failed' }
    Get-Item -LiteralPath $setup | Select-Object FullName,Length
} finally {
    if ((Test-Path -LiteralPath $stage) -and (Split-Path -Parent (Resolve-Path -LiteralPath $stage).Path) -eq $build) {
        [IO.Directory]::Delete($stage, $true)
    }
}
