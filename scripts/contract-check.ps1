$ErrorActionPreference = "Stop"

function Run-Step {
    param(
        [string]$Label,
        [scriptblock]$Command
    )
    Write-Host "==> $Label" -ForegroundColor Cyan
    & $Command
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[FAIL] $Label failed with exit code $LASTEXITCODE" -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

Run-Step "cargo fmt --all -- --check" { cargo fmt --all -- --check }
Run-Step "cargo test --workspace" { cargo test --workspace }
Run-Step "stellar contract build" { stellar contract build }

Write-Host "[OK] All contract checks passed." -ForegroundColor Green
exit 0
