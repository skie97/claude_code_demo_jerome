# Verifies the currency tracking API end-to-end.
#
#   1. Seeds the database and starts the server in the background.
#   2. Hits each of the seven endpoints with curl, printing each response.
#   3. Exercises the grace / partial-credit scenarios against engineered
#      seed persons, asserting the exact status each should report:
#        - a person currently in grace                 (Grace Gibson)
#        - a person restored during grace, partial now (Rusty Restored)
#        - a restoration event that has aged to full   (Aged Ace)
#        - a historical query crossing current -> in_grace (Rusty Restored)
#   4. Exits 0 only if every endpoint returned 2xx AND every asserted status
#      matched; non-zero otherwise.
#   5. Stops the server cleanly on the way out.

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

# Queries a person's status and fails if the call is non-2xx or the returned
# status does not match what the engineered scenario should report.
function Assert-Status {
    param(
        [string]$Label,
        [string]$PersonId,
        [string]$RequirementId,
        [string]$AsOf,
        [string]$Expected
    )
    $url = "$BaseUrl/persons/$PersonId/status/$RequirementId`?asOf=$AsOf"
    $tmp = New-TemporaryFile
    try {
        $code = & curl.exe -s -o $tmp.FullName -w "%{http_code}" $url
        $responseBody = Get-Content -Raw -Path $tmp.FullName -ErrorAction SilentlyContinue
        $status = ($responseBody | ConvertFrom-Json).status

        Write-Host ""
        Write-Host "==> $Label" -ForegroundColor Cyan
        Write-Host "    asOf=$AsOf -> HTTP $code  status=$status (expected $Expected)"
        Write-Host "    $responseBody"

        if ([int]$code -lt 200 -or [int]$code -ge 300) {
            $script:failures++
            Write-Host "    FAILED (expected 2xx)" -ForegroundColor Red
        }
        elseif ($status -ne $Expected) {
            $script:failures++
            Write-Host "    FAILED (expected status '$Expected')" -ForegroundColor Red
        }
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

    $fmt = "yyyy-MM-ddTHH:mm:ss.fffZ"
    $nowDt = [DateTime]::UtcNow
    $asOf = $nowDt.ToString($fmt)
    $asOf15DaysAgo = $nowDt.AddDays(-15).ToString($fmt)
    $asOf8DaysAgo = $nowDt.AddDays(-8).ToString($fmt)

    # 1. POST /persons
    Invoke-Endpoint -Label "Create person" -Method "POST" -Url "$BaseUrl/persons" `
        -Body '{"name":"Verify Test Pilot"}' | Out-Null

    # 2. GET /persons  (extract an id for later calls)
    $personsJson = Invoke-Endpoint -Label "List persons" -Method "GET" -Url "$BaseUrl/persons"
    $personId = ($personsJson | ConvertFrom-Json)[0].id

    # 3. POST /requirements
    Invoke-Endpoint -Label "Create requirement" -Method "POST" -Url "$BaseUrl/requirements" `
        -Body '{"name":"Verify Currency","eventTypes":["check-flight"],"requiredCount":2,"windowDays":60}' | Out-Null

    # 4. GET /requirements  (use Night Landing so status/roster show the
    #    current / in_grace / lapsed mix produced by the engineered persons)
    $requirementsJson = Invoke-Endpoint -Label "List requirements" -Method "GET" -Url "$BaseUrl/requirements"
    $requirements = $requirementsJson | ConvertFrom-Json
    $nightReq = ($requirements | Where-Object { $_.name -eq "Night Landing Currency" })[0].id

    # 5. POST /events
    Invoke-Endpoint -Label "Log event" -Method "POST" -Url "$BaseUrl/events" `
        -Body "{`"personId`":`"$personId`",`"eventType`":`"night-landing`",`"timestamp`":`"$asOf`"}" | Out-Null

    # 6. GET /persons/:id/status/:requirementId
    Invoke-Endpoint -Label "Person status" -Method "GET" `
        -Url "$BaseUrl/persons/$personId/status/$nightReq`?asOf=$asOf" | Out-Null

    # 7. GET /requirements/:id/roster
    Invoke-Endpoint -Label "Requirement roster" -Method "GET" `
        -Url "$BaseUrl/requirements/$nightReq/roster`?asOf=$asOf" | Out-Null

    # --- Grace / partial-credit scenarios against engineered seed persons ---
    Write-Host ""
    Write-Host "=== Grace and partial-credit scenarios ===" -ForegroundColor Magenta

    $persons = $personsJson | ConvertFrom-Json
    $grace = ($persons | Where-Object { $_.name -like "Grace Gibson*" })[0].id
    $rusty = ($persons | Where-Object { $_.name -like "Rusty Restored*" })[0].id
    $aged = ($persons | Where-Object { $_.name -like "Aged Ace*" })[0].id

    # Scenario 1: currently in grace.
    Assert-Status -Label "Scenario 1: in grace (Grace Gibson)" `
        -PersonId $grace -RequirementId $nightReq -AsOf $asOf -Expected "in_grace"

    # Scenario 2: restored during grace, carrying a partial-credit event.
    Assert-Status -Label "Scenario 2: restored, partial credit (Rusty Restored)" `
        -PersonId $rusty -RequirementId $nightReq -AsOf $asOf -Expected "current"

    # Scenario 3: a partial-credit event that has aged out and now counts full.
    Assert-Status -Label "Scenario 3: partial aged to full (Aged Ace)" `
        -PersonId $aged -RequirementId $nightReq -AsOf $asOf -Expected "current"

    # Scenario 4: historical query crossing a grace transition (Rusty, who was
    # current 15 days ago and in grace 8 days ago, before being restored).
    Assert-Status -Label "Scenario 4a: historical, current 15 days ago (Rusty)" `
        -PersonId $rusty -RequirementId $nightReq -AsOf $asOf15DaysAgo -Expected "current"
    Assert-Status -Label "Scenario 4b: historical, in grace 8 days ago (Rusty)" `
        -PersonId $rusty -RequirementId $nightReq -AsOf $asOf8DaysAgo -Expected "in_grace"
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
