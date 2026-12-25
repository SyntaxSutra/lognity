# Forgot your password? Shows a link for a new one. Lognity has to be running.
# With -Razorpay it is for the accounts of the Razorpay mode.
param([switch]$Razorpay)
$name = if ($Razorpay) { 'lognity_razorpay' } else { 'lognity_live' }
$env:DATABASE_URL = "postgres://onceonly@127.0.0.1:55432/$name"
$env:PORT = '8080'
$env:LOGNITY_DEMO = '1'
node (Join-Path $PSScriptRoot 'api\server.mjs') owner-link
exit $LASTEXITCODE
