# Runs a second, separate Lognity that is made to be reached from the internet, through
# Tailscale Funnel. It shares no accounts, no jobs and no passwords with start.ps1. See README.md.
#   online.ps1 -Address name.something.ts.net   the first time
#   online.ps1                                  after that
#   online.ps1 -Backup                          saves its data into the folder "backups"
#   online.ps1 -OwnerLink                       a new password for the owner
param([string]$Address, [string]$Name = 'online', [switch]$Backup, [switch]$OwnerLink)
$ErrorActionPreference = 'Stop'
if ($Name -notmatch '^[a-z]+$') { throw 'The name can only have small letters.' }
function New-Secret {
  $bytes = New-Object byte[] 32
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  ($bytes | ForEach-Object { $_.ToString('x2') }) -join ''
}
function Test-Port($port) {
  $c = New-Object Net.Sockets.TcpClient
  try { $c.Connect('127.0.0.1', $port); $true } catch { $false } finally { $c.Dispose() }
}
$file = Join-Path $PSScriptRoot "$Name.env"
$first = Join-Path $PSScriptRoot "$Name-first-account.txt"
if (-not (Test-Path $file)) {
  if ($Address -notmatch '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$') { Write-Host 'The first time, give the address: online.ps1 -Address name.something.ts.net'; exit 1 }
  $code = New-Secret
  $lines = "ADDRESS=$Address", "POSTGRES_PASSWORD=$(New-Secret)", "LOGNITY_SECRET=$(New-Secret)", "LOGNITY_SETUP_CODE=$code", ''
  [IO.File]::WriteAllText($file, ($lines -join "`n"))
  [IO.File]::WriteAllText($first, "Open this link to make the first account, which owns the site. Show it to nobody.`r`nDelete this file afterwards.`r`n`r`nhttps://$Address/login#$code`r`n")
}
$set = @{}
foreach ($line in [IO.File]::ReadAllLines($file)) { if ($line -match '^([A-Z_]+)=(.+)$') { $set[$Matches[1]] = $Matches[2] } }

if ($Backup) {
  $folder = Join-Path (Split-Path $PSScriptRoot) 'backups'
  $linux = wsl.exe -d Ubuntu -- wslpath -a ($folder -replace '\\', '/')
  wsl.exe -d Ubuntu --cd $PSScriptRoot -- bash ./online.sh save $Name "$linux/$Name"
  exit $LASTEXITCODE
}
$env:PORT = '8081'
$env:PUBLIC_URL = "https://$($set.ADDRESS)"
$env:DATABASE_URL = "postgres://lognity:$($set.POSTGRES_PASSWORD)@127.0.0.1:55433/lognity"
$env:LOGNITY_SECRET = $set.LOGNITY_SECRET
$env:LOGNITY_SETUP_CODE = $set.LOGNITY_SETUP_CODE
$env:LOGNITY_DEMO = '0'            # no crash buttons, no sample data
$env:LOGNITY_LOCAL_WEBHOOKS = '0'  # nobody can use it to reach your home network
$env:LOGNITY_SIGNUP = '0'          # new people need an invitation
$env:TRUST_PROXY = '1'             # Tailscale on this computer passes on the visitor's address
$env:ENGINE_URL = 'http://127.0.0.1:7011'
$env:PROVIDER_URL = 'http://127.0.0.1:7012'
$env:WEB_DIR = 'web'
Set-Location $PSScriptRoot
if ($OwnerLink) { node api/server.mjs owner-link; exit $LASTEXITCODE }

foreach ($port in 8081, 7011, 7012, 55433) {
  if (Test-Port $port) { Write-Host "Port $port is already in use. Is the online copy open in another window?"; exit 1 }
}
$info = New-Object Diagnostics.ProcessStartInfo 'wsl.exe'
$info.Arguments = '-d Ubuntu --cd "' + $PSScriptRoot + '" -- bash ./online.sh run ' + $Name
$info.UseShellExecute = $false
$info.RedirectStandardInput = $true
$linux = [Diagnostics.Process]::Start($info)
try {
  foreach ($port in 55433, 7011, 7012) {
    for ($i = 0; -not (Test-Port $port); $i++) {
      if ($i -gt 90) { throw "Nothing answers on port $port." }
      Start-Sleep -Milliseconds 500
    }
  }
  if (Test-Path $first) { Write-Host "To make the first account, open the link in this file:`n$first" }
  node --import ./local-only.mjs api/server.mjs
} finally {
  $linux.StandardInput.Close()
  [void]$linux.WaitForExit(10000)
}
