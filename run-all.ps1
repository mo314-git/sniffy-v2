# Sniffy: starts the whole pipeline in separate windows.
# Put this file next to the "backend" and "ml-service" folders, then
# right-click it -> Run with PowerShell  (or: powershell -ExecutionPolicy Bypass -File .\run-all.ps1)

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$be   = Join-Path $root 'backend'
$ml   = Join-Path $root 'ml-service'

if (-not (Test-Path $be)) { Write-Host "Could not find $be" -ForegroundColor Red; pause; exit 1 }
if (-not (Test-Path $ml)) { Write-Host "Could not find $ml" -ForegroundColor Red; pause; exit 1 }

# --- small helper that loads a .env file into the current process ---
$loaderPath = Join-Path $root '_load-env.ps1'
$loader = @'
param([string]$File)
if (Test-Path $File) {
  Get-Content $File | ForEach-Object {
    if ($_ -match '^\s*([^#=]+)=(.*)$') {
      [Environment]::SetEnvironmentVariable($matches[1].Trim(), $matches[2].Trim(), 'Process')
    }
  }
}
'@
Set-Content -Path $loaderPath -Value $loader -Encoding UTF8

function Start-Window($name, $body) {
  $path = Join-Path $root ("_win_" + $name + ".ps1")
  Set-Content -Path $path -Value $body -Encoding UTF8
  Start-Process powershell -ArgumentList '-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $path
}

# --- 1) the ML service (FastAPI on port 8000) ---
$mlBody = @"
& '$loaderPath' '$ml\.env'
Set-Location '$ml'
Write-Host 'ML service on http://127.0.0.1:8000' -ForegroundColor Cyan
python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
"@
Start-Window 'ml' $mlBody
Write-Host 'Starting the ML service...' -ForegroundColor Cyan
Start-Sleep -Seconds 5

# --- 2) the backend (Node on port 3000) ---
$apiBody = @"
& '$loaderPath' '$be\.env'
Set-Location '$be'
Write-Host 'Backend on http://localhost:3000' -ForegroundColor Cyan
node sniffy-mongo.js
"@
Start-Window 'api' $apiBody
Write-Host 'Starting the backend...' -ForegroundColor Cyan
Start-Sleep -Seconds 5

# --- 3) the simulator (feeds readings into the backend) ---
$simBody = @"
& '$loaderPath' '$be\.env'
Set-Location '$be'
`$env:API = 'http://localhost:3000'
if (-not `$env:SCENARIO) { `$env:SCENARIO = 'quick' }
Write-Host 'Simulator. Copy the device code it prints into the dashboard.' -ForegroundColor Cyan
node sniffy-simulator.js
"@
Start-Window 'sim' $simBody
Write-Host 'Starting the simulator...' -ForegroundColor Cyan
Start-Sleep -Seconds 3

# --- 4) the dashboard ---
$dash = Join-Path $root 'dashboard.html'
if (Test-Path $dash) {
  Start-Process $dash
  Write-Host 'Dashboard opened. Paste the device code and press Connect.' -ForegroundColor Green
} else {
  Write-Host "dashboard.html is not next to this script. Open it yourself." -ForegroundColor Yellow
}

Write-Host ''
Write-Host 'Three windows should be open: ML service, backend, simulator.' -ForegroundColor Green
Write-Host 'If the backend window closes, read the error there first.' -ForegroundColor Green
