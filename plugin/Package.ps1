# Arranges the built plugin in the OBS 33 layout:
#   <out>\danmaku\danmaku.dll
#   <out>\danmaku\data\locale\*.ini
#   <out>\danmaku\data\overlay\...   (copied from ..\overlay, the same HTML/JS as the browser-source version)
# -Install copies the result to C:\ProgramData\obs-studio\plugins\danmaku (OBS must be restarted to load it).
param(
    [string]$Config = 'RelWithDebInfo',
    [switch]$Install,
    [switch]$Installer,
    [switch]$RequireYouTube
)
$ErrorActionPreference = 'Stop'
$root = $PSScriptRoot
if ($RequireYouTube -and -not $env:YOUTUBE_CLIENT_SECRET) {
    throw 'YOUTUBE_CLIENT_SECRET must be registered in Actions secrets before packaging a YouTube release.'
}
$dll = Join-Path $root "build_x64\$Config\danmaku.dll"
if (-not (Test-Path -LiteralPath $dll)) { throw "Build first: $dll not found" }

$out = Join-Path $root 'release\danmaku'
if (Test-Path -LiteralPath $out) { Remove-Item -LiteralPath $out -Recurse -Force }
New-Item -ItemType Directory -Path (Join-Path $out 'data') -Force | Out-Null
Copy-Item -LiteralPath $dll -Destination $out
Copy-Item -LiteralPath (Join-Path $root 'data\locale') -Destination (Join-Path $out 'data') -Recurse
Copy-Item -LiteralPath (Join-Path (Split-Path $root -Parent) 'overlay') -Destination (Join-Path $out 'data') -Recurse
if ($env:YOUTUBE_CLIENT_SECRET) {
    $youtubeConfigJson = @{
        clientId = '624891943021-nsdvrql4tj6itouu5op0uqukqo3p90b5.apps.googleusercontent.com'
        clientSecret = $env:YOUTUBE_CLIENT_SECRET
    } | ConvertTo-Json -Compress
    $configPath = Join-Path $out 'data\overlay\js\youtube-config.js'
    [IO.File]::WriteAllText($configPath, "globalThis.DanmakuYouTubeConfig = Object.freeze($youtubeConfigJson);", [Text.UTF8Encoding]::new($false))
    $youtubeConfigJson = $null
}
Copy-Item -LiteralPath (Join-Path (Split-Path $root -Parent) 'LICENSE') -Destination $out -ErrorAction SilentlyContinue
Write-Output "Packaged: $out"

if ($Install) {
    $dest = 'C:\ProgramData\obs-studio\plugins\danmaku'
    if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
    Copy-Item -LiteralPath $out -Destination 'C:\ProgramData\obs-studio\plugins' -Recurse
    Write-Output "Installed: $dest (restart OBS to load it)"
}

if ($Installer) {
    $iscc = @(
        (Join-Path ${env:ProgramFiles(x86)} 'Inno Setup 6\ISCC.exe'),
        (Join-Path $env:ProgramFiles 'Inno Setup 6\ISCC.exe'),
        (Join-Path $env:LOCALAPPDATA 'Programs\Inno Setup 6\ISCC.exe')
    ) | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | Select-Object -First 1
    if (-not $iscc) { throw 'Inno Setup 6 (ISCC.exe) not found' }
    $version = (Get-Content -LiteralPath (Join-Path $root 'buildspec.json') -Raw | ConvertFrom-Json).version
    & $iscc /Qp "/DAppVersion=$version" "/DSourceDir=$out" "/DOutputDir=$(Join-Path $root 'release')" (Join-Path $root 'installer\danmaku.iss')
    if ($LASTEXITCODE -ne 0) { throw "ISCC failed ($LASTEXITCODE)" }
    Write-Output "Installer: $(Join-Path $root "release\danmaku-$version-windows-x64-setup.exe")"
}
