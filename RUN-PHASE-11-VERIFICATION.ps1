$ErrorActionPreference = 'Stop'
$ProjectRoot = $PSScriptRoot
$NodeVersion = node --version
Write-Host "Node runtime: $NodeVersion" -ForegroundColor Cyan

function Invoke-CheckedCommand([string]$Label, [scriptblock]$Command) {
  Write-Host "`n=== $Label ===" -ForegroundColor Cyan
  & $Command
  if ($LASTEXITCODE -ne 0) { throw "$Label failed with exit code $LASTEXITCODE" }
}

Push-Location (Join-Path $ProjectRoot 'backend')
try {
  Invoke-CheckedCommand 'Install backend dependencies' { npm.cmd ci }
  Invoke-CheckedCommand 'Install Playwright Chromium' { npx.cmd playwright install chromium }
  Invoke-CheckedCommand 'Backend unit tests' { npm.cmd test }
  Invoke-CheckedCommand 'Static source verification' { npm.cmd run verify:static }
  Invoke-CheckedCommand 'Real Chromium and profile isolation diagnostic' { npm.cmd run browser:check }
} finally { Pop-Location }

Push-Location (Join-Path $ProjectRoot 'frontend')
try {
  Invoke-CheckedCommand 'Install frontend dependencies' { npm.cmd ci }
  Invoke-CheckedCommand 'Frontend production build and TypeScript check' { npm.cmd run build }
  Invoke-CheckedCommand 'Frontend lint' { npm.cmd run lint }
} finally { Pop-Location }

Write-Host "`nPHASE 11 LOCAL VERIFICATION PASSED. Complete the manual live-recovery and deployment checklist in PHASE-11-FINAL-REPORT.md." -ForegroundColor Green
