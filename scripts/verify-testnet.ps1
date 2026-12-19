[CmdletBinding()]
param(
    [switch]$DryRun,
    [switch]$CheckOnly,
    [switch]$ConfirmTestnet,
    [string]$RpcUrl = "https://soroban-testnet.stellar.org",
    [string]$HorizonUrl = "https://horizon-testnet.stellar.org",
    [string]$NetworkPassphrase = "Test SDF Network ; September 2015",
    [string]$IdentitiesFile = "",
    [string]$DeploymentFile = "",
    [string]$EvidenceFile = ""
)

$ErrorActionPreference = "Stop"

$scriptPath = Join-Path $PSScriptRoot "testnet-verify.mjs"
$nodeArgs = @($scriptPath)

if ($DryRun) { $nodeArgs += "--dry-run" }
if ($CheckOnly) { $nodeArgs += "--check-only" }
if ($ConfirmTestnet) { $nodeArgs += "--confirm-testnet" }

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
if (-not [string]::IsNullOrWhiteSpace($EvidenceFile)) {
    $nodeArgs += @("--evidence-file", $EvidenceFile)
}

& node @nodeArgs
exit $LASTEXITCODE
