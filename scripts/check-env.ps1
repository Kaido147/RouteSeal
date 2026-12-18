$ErrorActionPreference = "Stop"

$failed = $false

function Check-Tool {
    param(
        [string]$Name,
        [scriptblock]$Command
    )
    try {
        $output = & $Command 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Host "[FAIL] $Name exited with code $LASTEXITCODE" -ForegroundColor Red
            $script:failed = $true
            return
        }
        $firstLine = ($output | Select-Object -First 1)
        Write-Host "[OK]   $Name : $firstLine" -ForegroundColor Green
    }
    catch {
        Write-Host "[FAIL] $Name not found or failed: $_" -ForegroundColor Red
        $script:failed = $true
    }
}

Write-Host "RouteSeal Environment Check" -ForegroundColor Cyan
Write-Host "---------------------------" -ForegroundColor Cyan

Check-Tool "rustc" { rustc --version }
Check-Tool "cargo" { cargo --version }

try {
    $targets = rustup target list --installed 2>&1
    if ($LASTEXITCODE -eq 0 -and ($targets -contains "wasm32v1-none")) {
        Write-Host "[OK]   rustup target : wasm32v1-none installed" -ForegroundColor Green
    }
    else {
        Write-Host "[FAIL] rustup target : wasm32v1-none not installed (run: rustup target add wasm32v1-none)" -ForegroundColor Red
        $failed = $true
    }
}
catch {
    Write-Host "[FAIL] rustup not found or failed: $_" -ForegroundColor Red
    $failed = $true
}

Check-Tool "stellar" { stellar --version }
Check-Tool "node" { node --version }
Check-Tool "npm" { npm --version }

if ($failed) {
    exit 1
}

Write-Host "All required tools verified." -ForegroundColor Green
exit 0
