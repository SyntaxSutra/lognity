# Starts Lognity on http://localhost:8080, for this computer only. See README.md.
# With -Razorpay it uses your Razorpay test account instead of the simulator.
param([switch]$Razorpay)
$ErrorActionPreference = 'Stop'
function Test-Port($port) {
  $c = New-Object Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $port); $true } catch { $false } finally { $c.Dispose() }
}
foreach ($port in 8080, 7001, 7002) {
  if (Test-Port $port) { Write-Host "Port $port is already in use. Is Lognity open in another window? Close it first."; exit 1 }
}
$mode = 'demo'
if ($Razorpay) {
  $mode = 'razorpay'
  $settings = Join-Path $PSScriptRoot 'razorpay.env'
  if (-not (Test-Path $settings)) { Copy-Item (Join-Path $PSScriptRoot 'razorpay.env.example') $settings }
  $text = Get-Content $settings
  if (-not ($text -match '^\s*RAZORPAY_KEY_ID\s*=\s*\S') -or -not ($text -match '^\s*RAZORPAY_KEY_SECRET\s*=\s*\S')) {
    Write-Host "Put your Razorpay test keys into this file, save it, and start again:`n$settings"
    Start-Process notepad.exe $settings
    exit 1
  }
  # Webhook secrets are derived from this one, so it must stay the same.
  $secret = Join-Path $PSScriptRoot 'secret.txt'
  if (-not (Test-Path $secret)) {
    $bytes = New-Object byte[] 32
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    [IO.File]::WriteAllText($secret, (($bytes | ForEach-Object { $_.ToString('x2') }) -join ''))
  }
}

$info = New-Object Diagnostics.ProcessStartInfo 'wsl.exe'
$info.Arguments = '-d Ubuntu --cd "' + $PSScriptRoot + '" -- bash ./linux.sh ' + $mode
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$linux = [Diagnostics.Process]::Start($info)
try {
  foreach ($port in 55432, 7001, 7002) {
    for ($i = 0; -not (Test-Port $port); $i++) {
      if ($i -gt 60) { throw "Nothing answers on port $port." }
      Start-Sleep -Milliseconds 500
    }
  }
  $env:PORT = '8080'
  if ($Razorpay) {
    $env:DATABASE_URL = 'postgres://onceonly@127.0.0.1:55432/lognity_razorpay'
    $env:LOGNITY_DEMO = '0'
    $env:LOGNITY_SECRET = [IO.File]::ReadAllText($secret)
  } else {
    $env:DATABASE_URL = 'postgres://onceonly@127.0.0.1:55432/lognity_live'
    $env:LOGNITY_DEMO = '1'
  }
  $env:LOGNITY_LOCAL_WEBHOOKS = '1'
  # Logging in with Google or GitHub, if you filled that in. See docs/guides/sign-in.md.
  $signIn = Join-Path $PSScriptRoot 'sign-in.env'
  if (Test-Path $signIn) {
    foreach ($line in Get-Content $signIn) {
      if ($line -match '^\s*((?:GOOGLE|GITHUB)_CLIENT_(?:ID|SECRET))\s*=\s*(\S+)\s*$') { Set-Item "env:$($Matches[1])" $Matches[2] }
    }
  }
  Set-Location $PSScriptRoot
  $env:WEB_DIR = 'web'
  node --import ./local-only.mjs api/server.mjs
} finally {
  $linux.StandardInput.Close()
  [void]$linux.WaitForExit(10000)
}
