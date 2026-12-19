param(
    [switch]$DryRun,
    [switch]$CheckOnly,
    [switch]$ConfirmTestnet,
    [string]$BuyerAmount,
    [string]$RpcUrl,
    [string]$HorizonUrl
)

$ErrorActionPreference = "Stop"

$scriptPath = Join-Path $PSScriptRoot "testnet-seed.mjs"
$nodeArgs = @($scriptPath)

if ($DryRun) {
    $nodeArgs += "--dry-run"
}
if ($CheckOnly) {
    $nodeArgs += "--check-only"
}
if ($ConfirmTestnet) {
    $nodeArgs += "--confirm-testnet"
}
if ($BuyerAmount) {
    $nodeArgs += @("--buyer-amount", $BuyerAmount)
}
if ($RpcUrl) {
    $nodeArgs += @("--rpc-url", $RpcUrl)
}
if ($HorizonUrl) {
    $nodeArgs += @("--horizon-url", $HorizonUrl)
}

& node @nodeArgs
exit $LASTEXITCODE
