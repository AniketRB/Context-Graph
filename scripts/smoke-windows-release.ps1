$ErrorActionPreference = 'Stop'

$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$release = Join-Path $root 'release'
$setup = Get-ChildItem -LiteralPath $release -Filter 'ContextGraph-*-Setup-x64.exe' | Select-Object -First 1
$portable = Get-ChildItem -LiteralPath $release -Filter 'ContextGraph-*-Portable-x64.exe' | Select-Object -First 1
if (-not $setup -or -not $portable) { throw 'Expected the installer and portable executable in release/.' }

$installDir = Join-Path $env:TEMP ('contextgraph-release-smoke-' + [guid]::NewGuid().ToString('N'))
$installer = Start-Process -FilePath $setup.FullName -ArgumentList @('/S', "/D=$installDir") -PassThru -Wait -WindowStyle Hidden
if ($installer.ExitCode -ne 0) { throw "Silent installer exited with $($installer.ExitCode)." }

$smoke = Join-Path $root 'scripts/smoke-desktop.mjs'
$installedApp = Join-Path $installDir 'ContextGraph.exe'
if (-not (Test-Path -LiteralPath $installedApp)) { throw "Installer did not create $installedApp." }
& node $smoke $installedApp --launch-only --output=installer
if ($LASTEXITCODE -ne 0) { throw 'Installed application smoke check failed.' }

& node $smoke $portable.FullName --launch-only --output=portable
if ($LASTEXITCODE -ne 0) { throw 'Portable application smoke check failed.' }
