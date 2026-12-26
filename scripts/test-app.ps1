# Build the isolated native UI test binary. Never use this for packaging.
[CmdletBinding()]
param([switch]$Optimized)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
Push-Location $Root
try {
  New-Item -ItemType Directory -Force -Path .local | Out-Null
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { throw 'Vite build failed' }
  $params = @('build','--locked','--manifest-path','src-tauri/Cargo.toml','--features','custom-protocol,test-input')
  if ($Optimized) {
    $params += @('--profile', 'ui-test')
    $source = 'src-tauri/target/ui-test/clefbound.exe'
    $dest = '.local/optimized-input.exe'
  } else {
    $source = 'src-tauri/target/debug/clefbound.exe'
    $dest = '.local/test-input.exe'
  }
  & cargo @params
  if ($LASTEXITCODE -ne 0) { throw 'Rust test binary build failed' }
  Copy-Item -LiteralPath $source -Destination $dest -Force
  Write-Host "UI test binary -> $dest"
} finally { Pop-Location }
