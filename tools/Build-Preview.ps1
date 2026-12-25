[CmdletBinding()]
param([string]$Zig)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force -Path (Join-Path $root '.runtime') | Out-Null
if (!$Zig) { $Zig = Join-Path $root '.runtime\preview-toolchain\ziglang\zig.exe' }
$env:ZIG_GLOBAL_CACHE_DIR = Join-Path $root '.runtime\zig-preview-cache'
$env:ZIG_LOCAL_CACHE_DIR = Join-Path $root '.runtime\zig-preview-local'
$env:TEMP = Join-Path $root '.runtime'
$env:TMP = $env:TEMP
Push-Location $root
try {
    foreach ($file in 'firmware/tools/settings_preview.cpp','firmware/src/display.cpp') {
        $obj = Join-Path $root ('.runtime/' + [IO.Path]::GetFileNameWithoutExtension($file) + '.o')
        & $Zig c++ -target wasm32-wasi -std=c++17 -O2 -fno-exceptions -fno-rtti -c `
            -I "$root\firmware\.pio\libdeps\mg01\ArduinoJson\src" `
            $file -o $obj
        if ($LASTEXITCODE) { throw "Cannot compile $file" }
    }
    & $Zig cc -target wasm32-wasi -mexec-model=reactor -O2 -s `
        '-Wl,--export=loadAtlas' '-Wl,--export=input' '-Wl,--export=snapshot' `
        .runtime/settings_preview.o .runtime/display.o -o lib/settings-preview.wasm
    if ($LASTEXITCODE) { throw 'Cannot build the settings preview.' }
} finally { Pop-Location }
