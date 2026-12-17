$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot 'backend')

if (-not (Test-Path '.env')) {
  if (-not (Test-Path '.env.example')) { throw 'backend\.env.example is missing.' }
  Copy-Item '.env.example' '.env'
  Write-Host 'Created backend\.env. Review FRONTEND_ORIGIN before starting.' -ForegroundColor Yellow
}

if (-not (Test-Path 'node_modules')) {
  Write-Host 'Installing backend dependencies...'
  npm.cmd ci
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}

Write-Host 'Checking Playwright Chromium...'
npx.cmd playwright install chromium
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

Write-Host 'Starting Opera backend...'
npm.cmd start
exit $LASTEXITCODE
