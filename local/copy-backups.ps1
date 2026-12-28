# Copies the backups that this computer does not have yet from your server, and checks them.
#   .\local\copy-backups.ps1                 from the SSH name "lognity" into <your home>\lognity-backups
#   .\local\copy-backups.ps1 -From me@server -To D:\backups
# They hold emails, password hashes and orders. Keep them private. Your .env is not among them.
param([string]$From = 'lognity', [string]$To = (Join-Path $HOME 'lognity-backups'))
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force $To | Out-Null
$names = @(ssh -o ConnectTimeout=15 $From 'ls lognity/backups' | Where-Object { $_ -match '^\d{4}-\d\d-\d\dT[\d-]+Z$' })
if ($LASTEXITCODE -or -not $names) { throw "No backups were found on $From. Is it running, and may this computer log in?" }
$new = 0
foreach ($name in $names) {
  $done = Join-Path $To $name
  if (Test-Path $done) { continue }
  $part = "$done.part" # a copy that was cut short never looks finished
  if (Test-Path $part) { Remove-Item -Recurse -Force $part }
  scp -q -r "${From}:lognity/backups/$name" $part
  if ($LASTEXITCODE) { throw "Copying $name failed" }
  foreach ($line in Get-Content (Join-Path $part 'SHA256SUMS')) {
    $sum, $file = $line -split '\s+\*?', 2
    if ((Get-FileHash (Join-Path $part $file) -Algorithm SHA256).Hash -ne $sum) { throw "$name is damaged: $file" }
  }
  Move-Item $part $done
  $new++
}
"$new new, $($names.Count) on the server. They are in $To"
