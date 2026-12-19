[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$CheckOnly,
    [switch]$ConfirmTestnet,
    [switch]$SkipBuild,
    [string]$RpcUrl = "https://soroban-testnet.stellar.org",
    [string]$HorizonUrl = "https://horizon-testnet.stellar.org",
    [string]$NetworkPassphrase = "Test SDF Network ; September 2015",
    [string]$IdentitiesFile = "",
    [string]$DeploymentFile = "",
    [string]$Salt = ""
)

$ErrorActionPreference = "Stop"

$scriptPath = Join-Path $PSScriptRoot "testnet-deploy.mjs"
$nodeArgs = @($scriptPath)

if ($DryRun) { $nodeArgs += "--dry-run" }
if ($CheckOnly) { $nodeArgs += "--check-only" }
if ($ConfirmTestnet) { $nodeArgs += "--confirm-testnet" }
if ($SkipBuild) { $nodeArgs += "--skip-build" }

if (-not [string]::IsNullOrWhiteSpace($RpcUrl)) {
    $nodeArgs += @("--rpc-url", $RpcUrl)
}
if (-not [string]::IsNullOrWhiteSpace($HorizonUrl)) {
    $nodeArgs += @("--horizon-url", $HorizonUrl)
}
if (-not [string]::IsNullOrWhiteSpace($NetworkPassphrase)) {
    $nodeArgs += @("--network-passphrase", $NetworkPassphrase)
}
if (-not [string]::IsNullOrWhiteSpace($IdentitiesFile)) {
    $nodeArgs += @("--identities-file", $IdentitiesFile)
}
if (-not [string]::IsNullOrWhiteSpace($DeploymentFile)) {
    $nodeArgs += @("--deployment-file", $DeploymentFile)
}
if (-not [string]::IsNullOrWhiteSpace($Salt)) {
    $nodeArgs += @("--salt", $Salt)
}

& node @nodeArgs
exit $LASTEXITCODE
