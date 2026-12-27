# Run after build.ps1. Secrets are only needed by the signer.
[CmdletBinding()]
param([switch]$LocalKey)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
Push-Location $Root
try {
  $version = (Get-Content -Raw -LiteralPath package.json | ConvertFrom-Json).version
  $setup = "out\Clefbound_$($version)_x64-setup.exe"
  $oldKey = $env:TAURI_SIGNING_PRIVATE_KEY
  $oldPassword = $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
  try {
    if ($LocalKey) {
      $file = Join-Path $HOME '.tauri\clefbound.key'
      $protected = Import-Clixml -LiteralPath "$file.password.xml"
      $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = [Net.NetworkCredential]::new('', $protected).Password
      $env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content -Raw -LiteralPath $file).Trim()
    }
    if (!$env:TAURI_SIGNING_PRIVATE_KEY) { throw 'Missing TAURI_SIGNING_PRIVATE_KEY' }
    & "$Root\node_modules\.bin\tauri.cmd" signer sign --app-version $version $setup | Out-Null
    if ($LASTEXITCODE) { throw 'Signing failed' }
  } finally {
    $env:TAURI_SIGNING_PRIVATE_KEY = $null
    $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $null
  }
  & cargo.exe test --locked --manifest-path src-tauri/Cargo.toml --test release -- --ignored
  if ($LASTEXITCODE) { throw 'Signature verification failed' }
  $python = if ($env:GITHUB_ACTIONS) { 'python.exe' } else { 'py.exe' }
  & $python scripts/package.py --manifest
  if ($LASTEXITCODE) { throw 'Manifest generation failed' }
} finally {
  $env:TAURI_SIGNING_PRIVATE_KEY = $oldKey
  $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = $oldPassword
  Pop-Location
}
