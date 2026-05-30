# Verifies the currency tracking API end-to-end.
#
#   1. Seeds the database and starts the server in the background.
#   2. Hits each of the seven endpoints with curl, printing each response.
#   3. Exits 0 only if every endpoint returned a 2xx status.
#   4. Stops the server cleanly on the way out.

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

$BaseUrl = "http://localhost:3000"
$server = $null
$failures = 0

# Runs curl against an endpoint, prints the response, records non-2xx as a
# failure, and returns the response body (so callers can extract ids).
function Invoke-Endpoint {
    param(
        [string]$Label,
        [string]$Method,
        [string]$Url,
        [string]$Body
    )
    $tmp = New-TemporaryFile
    try {
        $curlArgs = @("-s", "-o", $tmp.FullName, "-w", "%{http_code}", "-X", $Method, $Url)
        if ($PSBoundParameters.ContainsKey("Body")) {
            $curlArgs += @("-H", "Content-Type: application/json", "-d", $Body)
        }
        $code = & curl.exe @curlArgs
        $responseBody = Get-Content -Raw -Path $tmp.FullName -ErrorAction SilentlyContinue

        Write-Host ""
        Write-Host "==> $Label" -ForegroundColor Cyan
        Write-Host "    $Method $Url -> HTTP $code"
        Write-Host "    $responseBody"

        if ([int]$code -lt 200 -or [int]$code -ge 300) {
            $script:failures++
            Write-Host "    FAILED (expected 2xx)" -ForegroundColor Red
        }
        return $responseBody
    }
    finally {
        Remove-Item -Force -Path $tmp.FullName -ErrorAction SilentlyContinue
    }
}

try {
    Write-Host "Seeding database..." -ForegroundColor Yellow
    & npm run seed | Out-Host

    Write-Host "Starting server..." -ForegroundColor Yellow
    $server = Start-Process -FilePath "node" `
        -ArgumentList "--import", "tsx", "src/server.ts" `
        -PassThru -WindowStyle Hidden

    # Wait for the server to accept connections.
    $ready = $false
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 500
        $probe = & curl.exe -s -o NUL -w "%{http_code}" "$BaseUrl/persons"
        if ($probe -eq "200") { $ready = $true; break }
    }
    if (-not $ready) { throw "Server did not become ready on $BaseUrl" }

    $asOf = [DateTime]::UtcNow.ToString("yyyy-MM-ddTHH:mm:ss.fffZ")

    # 1. POST /persons
    Invoke-Endpoint -Label "Create person" -Method "POST" -Url "$BaseUrl/persons" `
        -Body '{"name":"Verify Test Pilot"}' | Out-Null

    # 2. GET /persons  (extract an id for later calls)
    $personsJson = Invoke-Endpoint -Label "List persons" -Method "GET" -Url "$BaseUrl/persons"
    $personId = ($personsJson | ConvertFrom-Json)[0].id

    # 3. POST /requirements
    Invoke-Endpoint -Label "Create requirement" -Method "POST" -Url "$BaseUrl/requirements" `
        -Body '{"name":"Verify Currency","eventTypes":["check-flight"],"requiredCount":2,"windowDays":60}' | Out-Null

    # 4. GET /requirements  (extract an id for later calls)
    $requirementsJson = Invoke-Endpoint -Label "List requirements" -Method "GET" -Url "$BaseUrl/requirements"
    $requirementId = ($requirementsJson | ConvertFrom-Json)[0].id

    # 5. POST /events
    Invoke-Endpoint -Label "Log event" -Method "POST" -Url "$BaseUrl/events" `
        -Body "{`"personId`":`"$personId`",`"eventType`":`"night-landing`",`"timestamp`":`"$asOf`"}" | Out-Null

    # 6. GET /persons/:id/status/:requirementId
    Invoke-Endpoint -Label "Person status" -Method "GET" `
        -Url "$BaseUrl/persons/$personId/status/$requirementId`?asOf=$asOf" | Out-Null

    # 7. GET /requirements/:id/roster
    Invoke-Endpoint -Label "Requirement roster" -Method "GET" `
        -Url "$BaseUrl/requirements/$requirementId/roster`?asOf=$asOf" | Out-Null
}
finally {
    if ($server) {
        Write-Host ""
        Write-Host "Stopping server (PID $($server.Id))..." -ForegroundColor Yellow
        Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
    }
}

Write-Host ""
if ($failures -eq 0) {
    Write-Host "All endpoints returned 2xx. VERIFY PASSED." -ForegroundColor Green
    exit 0
}
else {
    Write-Host "$failures endpoint(s) did not return 2xx. VERIFY FAILED." -ForegroundColor Red
    exit 1
}
