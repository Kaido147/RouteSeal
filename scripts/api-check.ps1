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

Run-Step "npm --prefix api run typecheck" { npm --prefix api run typecheck }
Run-Step "npm --prefix api test" { npm --prefix api test }

Write-Host "[OK] All API checks passed." -ForegroundColor Green
exit 0
