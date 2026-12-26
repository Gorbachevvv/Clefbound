$Root = Split-Path -Parent $PSScriptRoot
$ToolsDir = Join-Path $Root '.tools'
if (Test-Path -LiteralPath "$ToolsDir\rust\bin\cargo.exe") {
  $env:PATH = "$ToolsDir\rust\bin;$env:PATH"
  $env:CARGO_HOME = "$ToolsDir\cargo"
  $env:RUSTUP_HOME = "$ToolsDir\rustup"
}
$env:CARGO_TERM_COLOR = "never"
$env:CARGO_PROFILE_DEV_DEBUG = "0"
$env:CARGO_PROFILE_TEST_DEBUG = "0"
$env:CARGO_BUILD_JOBS = "8"
$env:CARGO_NET_RETRY = "5"
$env:PATH = "$Root\node_modules\.bin;$env:PATH"
