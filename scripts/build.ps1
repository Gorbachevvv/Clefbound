# Windows x64. Builds in the project only. Does not install Clefbound.
[CmdletBinding()]
param(
  [switch]$UseExistingNodeModules,
  [switch]$FetchRust,
  [switch]$CheckOnly
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"

function Invoke-BuildStep {
  param([string]$Tool, [string[]]$Arguments)
  Write-Host "`n> $Tool $Arguments"
  & $Tool @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Tool failed ($LASTEXITCODE)" }
}
Push-Location $Root
try {
  if (-not [Environment]::Is64BitOperatingSystem) { throw 'Windows x64 is required' }
  if ($FetchRust -and -not (Test-Path -LiteralPath "$ToolsDir\rust\bin\cargo.exe")) {
    Invoke-BuildStep py.exe @('-3','scripts/local-rust.py')
    . "$PSScriptRoot\env.ps1"
  }
  if (-not (Get-Command cargo.exe -ErrorAction SilentlyContinue)) {
    throw 'Install Rust MSVC x64 or pass -FetchRust for a project-local copy.'
  }
  if (-not ((& rustc.exe -vV) -match 'host: x86_64-pc-windows-msvc')) {
    throw 'Use an x86_64-pc-windows-msvc Rust host.'
  }
  $python = if ($env:GITHUB_ACTIONS) { 'python.exe' } else { 'py.exe' }
  Invoke-BuildStep $python @('scripts/package.py','--check-version')
  if (-not $UseExistingNodeModules) {
    Invoke-BuildStep npm.cmd @('ci','--no-fund','--no-audit')
  }
  Invoke-BuildStep npm.cmd @('run','check')
  Invoke-BuildStep npm.cmd @('test')
  $manifest = @('--manifest-path','src-tauri/Cargo.toml')
  Invoke-BuildStep cargo.exe (@('fmt') + $manifest + @('--check'))
  Invoke-BuildStep cargo.exe (@('test','--locked') + $manifest)
  Invoke-BuildStep cargo.exe (@('clippy','--locked','--all-targets') + $manifest + @('--','-D','warnings'))
  Invoke-BuildStep cargo.exe (@('clippy','--locked','--all-targets','--features','test-input') + $manifest + @('--','-D','warnings'))
  if (-not $CheckOnly) {
    Invoke-BuildStep node.exe @('scripts/notices.mjs')
    Invoke-BuildStep $python @('scripts/package.py','--guide')
    # Keep absolute build paths from the project-local Cargo registry out of the shipped EXE.
    $previousFlags = $env:CARGO_ENCODED_RUSTFLAGS
    try {
      $flags = if ($previousFlags) { $previousFlags -split [char]31 } else { $env:RUSTFLAGS -split ' ' }
      $env:CARGO_ENCODED_RUSTFLAGS = (@($flags | Where-Object { $_ }) + "--remap-path-prefix=$Root=.") -join [char]31
      Invoke-BuildStep npm.cmd @('run','tauri','--','build','--ci','--bundles','nsis','--','--locked')
    } finally { $env:CARGO_ENCODED_RUSTFLAGS = $previousFlags }
    Invoke-BuildStep $python @('scripts/package.py')
    Write-Host "Release files -> $Root\out"
  }
} finally { Pop-Location }
