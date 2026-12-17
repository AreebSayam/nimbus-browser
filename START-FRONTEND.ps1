$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot 'frontend')

if (-not (Test-Path '.env')) {
  if (-not (Test-Path '.env.example')) { throw 'frontend\.env.example is missing.' }
  Copy-Item '.env.example' '.env'
}

if (-not (Test-Path 'node_modules')) {
  Write-Host 'Installing frontend dependencies...'
  npm.cmd ci
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host 'Starting Opera frontend...'
npm.cmd run dev
exit $LASTEXITCODE
