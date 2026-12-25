# Saves your Lognity data into the folder "backups" next to this one. It may keep running.
# With -Restore <backup> it puts one back. Close the Lognity window first.
param([string]$Restore)
$folder = Join-Path (Split-Path $PSScriptRoot) 'backups'
if ($Restore) {
  if (-not (Test-Path (Join-Path $Restore 'SHA256SUMS'))) { Write-Host "'$Restore' is not a backup. Give the folder of one, such as:`n$folder\2026-12-25T10-30-00Z"; exit 1 }
  $action = 'restore'; $path = (Resolve-Path $Restore).Path
} else { $action = 'save'; $path = $folder }
$linux = wsl.exe -d Ubuntu -- wslpath -a ($path -replace '\\', '/')
wsl.exe -d Ubuntu --cd $PSScriptRoot -- bash ./backup.sh $action $linux
exit $LASTEXITCODE
