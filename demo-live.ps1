# Sniffy LIVE demo: sends simulated sensor readings to the DEPLOYED backend on Railway.
# The deployed backend runs the deployed ML model and saves everything to MongoDB Atlas.
# Usage: double-click demo-live.bat   (or: demo-live.bat -Scenario gas -TickMs 1000)
param(
  [ValidateSet("quick", "fire", "gas")][string]$Scenario = "quick",
  [int]$TickMs = 1000
)
$ErrorActionPreference = "Continue"
$API = "https://sniffy-production-712a75f3.up.railway.app"
$be = Join-Path $PSScriptRoot "backend"

function Say($m) { Write-Host "`n=== $m" -ForegroundColor Cyan }

Say "Waking up the deployed backend: $API"
$health = $null
for ($i = 0; $i -lt 30 -and -not $health; $i++) {
  try { $health = Invoke-RestMethod -Uri "$API/health" -TimeoutSec 10 } catch { Start-Sleep -Seconds 2 }
}
if (-not $health) { Write-Host "The deployed backend did not answer. Check Railway." -ForegroundColor Red; exit 1 }
Write-Host "Deployed backend is up. Database OK: $($health.ok)   ML model reachable: $($health.model)" -ForegroundColor Green

$dev = Get-Content (Join-Path $be ".device.json") -Raw | ConvertFrom-Json
Say "Device code: $($dev.code)"
Write-Host "Live history (refresh it during the demo): $API/api/devices/$($dev.code)/history?limit=5"
Start-Process "$API/health"
Start-Process "$API/api/devices/$($dev.code)/history?limit=5"

Say "Sending '$Scenario' readings to the deployed system, one every $TickMs ms (Ctrl+C to stop)"
$env:API = $API
$env:DEVICE_CODE = $dev.code
$env:INGEST_KEY = $dev.ingestKey
$env:SCENARIO = $Scenario
$env:TICK_MS = "$TickMs"
$env:QUIET = "1"
Push-Location $be; node sniffy-simulator.js; Pop-Location
