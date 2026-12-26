# Windows integration tests. Run after build.ps1, with the desktop unlocked.
# The ASIO driver / VST3 tests are optional and only run on explicit selection.
[CmdletBinding()]
param(
  [string]$Instrument = '',
  [string]$Driver = '',
  [switch]$Benchmark,
  [switch]$ReuseTestBuild
)
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\env.ps1"
function Invoke-LessonCheck {
  param([string]$Tool, [string[]]$Arguments)
  Write-Host "`n> $Tool $Arguments"
  & $Tool @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Tool failed ($LASTEXITCODE)" }
}
$previousBin = $env:CLEFBOUND_TEST_BIN
$previousQuiet = $env:CLEFBOUND_QUIET
$previousDriver = $env:CLEFBOUND_OUTPUT
$previousPlug = $env:CLEFBOUND_VST
Push-Location $Root
try {
  $env:CLEFBOUND_TEST_BIN = $null
  $env:CLEFBOUND_OUTPUT = $null
  $env:CLEFBOUND_VST = $null
  $env:CLEFBOUND_QUIET = '1'
  if (-not (Test-Path -LiteralPath 'src-tauri/target/release/clefbound.exe')) {
    throw 'Build the normal Windows release with scripts/build.ps1 first.'
  }
  if (-not $ReuseTestBuild) { & "$PSScriptRoot\test-app.ps1" -Optimized }
  Invoke-LessonCheck cargo.exe @('run','--locked','--manifest-path','src-tauri/Cargo.toml','--example','scene_export')
  Invoke-LessonCheck node.exe @('scripts/anatomy.mjs')
  Invoke-LessonCheck node.exe @('scripts/poses.mjs','--capture')
  $env:CLEFBOUND_TEST_BIN = '.local/optimized-input.exe'
  foreach ($test in @('lesson-check','edge-check','ui-check','lesson-view','sheet-check')) {
    Invoke-LessonCheck node.exe @("scripts/$test.mjs")
  }
  Invoke-LessonCheck node.exe @('scripts/interrupt.mjs','after')
  if ($Benchmark) {
    Invoke-LessonCheck node.exe @('scripts/bench.mjs','input','30','1920','1080','feedback')
    Invoke-LessonCheck node.exe @('scripts/bench.mjs','pause','24','1920','1080','feedback-paused')
    $env:CLEFBOUND_TEST_BIN = $null
    Invoke-LessonCheck node.exe @('scripts/bench.mjs','frames','60','1920','1080','release-fhd')
  }
  if ($Instrument) {
    $env:CLEFBOUND_VST = $Instrument
    $env:CLEFBOUND_OUTPUT = $Driver
    $env:CLEFBOUND_TEST_BIN = '.local/optimized-input.exe'
    Invoke-LessonCheck node.exe @('scripts/instrument-check.mjs',$Instrument)
    $env:CLEFBOUND_TEST_BIN = $null
    Invoke-LessonCheck node.exe @('scripts/instrument-check.mjs',$Instrument,'--release')
    if ($Benchmark) {
      Invoke-LessonCheck node.exe @('scripts/bench.mjs','frames','60','1920','1080','release-external')
    }
  }
  if ($Benchmark) {
    $env:CLEFBOUND_TEST_BIN = '.local/optimized-input.exe'
    Invoke-LessonCheck node.exe @('scripts/bench.mjs','pixel','20','1920','1080','pixels')
  }
  $env:CLEFBOUND_TEST_BIN = $null
  Invoke-LessonCheck node.exe @('scripts/delivery-check.mjs')
} finally {
  $env:CLEFBOUND_TEST_BIN = $previousBin
  $env:CLEFBOUND_QUIET = $previousQuiet
  $env:CLEFBOUND_OUTPUT = $previousDriver
  $env:CLEFBOUND_VST = $previousPlug
  Pop-Location
}
