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

Run-Step "npm --prefix web run typecheck" { npm --prefix web run typecheck }
Run-Step "npm --prefix web run build" { npm --prefix web run build }
Run-Step "npm --prefix web test" { npm --prefix web test }

Write-Host "[OK] All web checks passed." -ForegroundColor Green
exit 0
