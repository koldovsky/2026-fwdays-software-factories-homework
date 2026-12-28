#Requires -Version 7.4
# Build the KBD-01 etalon from an empty project in one of three languages. The default replays a recorded
# answer offline. Only -Live contacts a running factory, and it calls paid models.
param(
    [switch] $Panel,
    [switch] $Live,
    [switch] $Review,
    [ValidateSet('claude-code','codex','both')][string] $Agent = 'claude-code',
    [ValidateSet('python','csharp','typescript')][string] $Language = 'python',
    [string] $Candidate,
    [int] $Port = 5080,
    [string] $Report = (Join-Path ([IO.Path]::GetTempPath()) "kbd-$([guid]::NewGuid()).json")
)
$ErrorActionPreference = 'Stop'
if ($Panel -and $Live) { throw 'The panel rehearsal only runs offline.' }
$PSNativeCommandUseErrorActionPreference = $true
$root = (Resolve-Path "$PSScriptRoot/..").Path
$Language = $Language.ToLowerInvariant()
# The empty project of each language is under kbd-01/. None of them contains conversion code.
$etalon = @{
    python = @{
        card = 'KBD-01-Python'; setup = $null
        checks = @('python -m compileall -q kbd tests', 'python -m unittest discover -s tests')
        recording = '65ec71dabcdca309588144a4748dff9ac29a9996'; answer = @('kbd', 'tests')
        cli = "[sys.executable, '-m', 'kbd']"
    }
    csharp = @{
        card = 'KBD-01-CSharp'; setup = $null
        checks = @('dotnet build Kbd.slnx -c Release', 'dotnet test Kbd.slnx -c Release --no-build')
        recording = '4ced0cdb35898f19be0a61bfbcf8a9854c052275'; answer = @('src', 'tests', 'Kbd.slnx')
        cli = "['dotnet', 'run', '--project', 'src/Kbd.Cli', '-c', 'Release', '--no-build']"
    }
    typescript = @{
        card = 'KBD-01-TypeScript'; setup = 'npm ci'
        checks = @('npm run typecheck', 'npm test')
        recording = $null
    }
}[$Language]
if (!$Live -and !$etalon.recording) { throw "$Language has no recorded answer to replay. Use -Live, which calls paid models." }
if (!$Candidate) { $Candidate = Join-Path $PSScriptRoot "../../$($etalon.card)/candidate" }
$card = Get-Content -Raw -LiteralPath "$root/docs/$($etalon.card).md"
$request = ($card -split '## Task sent to the factory\r?\n', 2)[1].Trim()
if (Test-Path -LiteralPath $Report) { throw 'Choose a new report file.' }
# Time the factory spends waiting for the owner is not the factory's.
$waiting = [Diagnostics.Stopwatch]::new()

function Send-FactoryRequest($path, $body) {
    Invoke-RestMethod -Method Post -Uri "$api/$path" -ContentType 'application/json; charset=utf-8' -Body ($body | ConvertTo-Json -Depth 6)
}

# A live question is the owner's to answer, in the panel or over HTTP. A replay returns it to the script.
function Wait-FactoryTask($id) {
    $asked = $null
    while ($true) {
        Start-Sleep -Seconds 1
        $task = Invoke-RestMethod "$api/tasks/$id"
        if ($task.state -eq 'WaitingForHuman' -and $Live) {
            $waiting.Start()
            if ($task.question.questionId -ne $asked) {
                $asked = $task.question.questionId
                Write-Host "`n$($task.question.kind) · task $id`n$($task.question.prompt)"
                Write-Host "Answer in the panel at $api/ ($($task.question.answers -join ', '))"
            }
            continue
        }
        $waiting.Stop()
        if ($task.stage -eq 'Done' -or $task.state -notin 'Active', 'WaitingForReset') { return $task }
    }
}

function Get-Reviewer($author) {
    if (!$Review) { return $null }
    if ($author -eq 'codex') { return @{ agent = 'claude-code'; model = 'haiku' } }
    # Another model of the author's provider reviews, in a fresh context, if Codex cannot.
    return @{ agent = 'codex'; fallbackModel = 'sonnet' }
}

function Get-RunSummary($runs) {
    $runs | Where-Object runState | Select-Object runId, agent, model, runState, commitSha, verdict,
        verdictReason, inputTokens, outputTokens, @{ n = 'estimatedUsd'; e = { if ($Live) { $_.costUsd } else { 0 } } }
}

function Invoke-ConverterTask($api, $source) {
    # A committed empty project lets the baseline pass before there is an implementation.
    git init --quiet -b main $source
    Copy-Item -Path "$PSScriptRoot/kbd-01/$Language/*" -Destination $source -Recurse -Force
    git -C $source add .
    git -C $source -c user.name=Factory -c user.email=agent@factory.invalid -c commit.gpgsign=false commit --quiet -m "Empty $Language package"
    if ($Panel) {
        Write-Host "Offline control room: $api/"
        Write-Host "Repository: $source"
        Write-Host "Base: main"
        if ($etalon.setup) { Write-Host "Setup: $($etalon.setup)" }
        $etalon.checks | Write-Host
        Write-Host "Public request: docs/$($etalon.card).md, under 'Task sent to the factory'."
        $null = Read-Host 'Press Enter to stop the controller and discard this rehearsal'
        return
    }
    $authors = if ($Agent -eq 'both') { 'claude-code','codex' } else { $Agent.ToLowerInvariant() }
    $first = @($authors)[0]
    $project = Send-FactoryRequest projects @{
        name = "kbd-$Language-$([guid]::NewGuid())"; repository = $source; base = (git -C $source rev-parse HEAD)
        agent = $first; model = if ($first -eq 'claude-code') { 'haiku' }
        review = Get-Reviewer $first
        setup = $etalon.setup; checks = $etalon.checks
    }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $draftId = (Send-FactoryRequest tasks @{ projectId = $project.projectId; kind = 'Holdout'; text = $request }).taskId
    $draft = Wait-FactoryTask $draftId
    $clock.Stop()
    $results = @()
    # A replay approves its own synthetic fixture. A live draft has been answered by the owner by now.
    if (!$Live -and $draft.question.kind -eq 'Approval') {
        $null = Send-FactoryRequest "tasks/$draftId/answers" @{ questionId = $draft.question.questionId; answer = 'Approve' }
        $draft = Wait-FactoryTask $draftId
    }
    if ($draft.stage -eq 'Done' -and $draft.holdoutVersion) {
        foreach ($author in $authors) {
            if ($author -ne $first) {
                $project = Send-FactoryRequest "projects/$($project.projectId)/agent" @{
                    versionId = $project.versionId; agent = $author; review = Get-Reviewer $author
                }
            }
            $clock.Start()
            $timer = [Diagnostics.Stopwatch]::StartNew()
            $waited = $waiting.Elapsed
            $id = (Send-FactoryRequest tasks @{ projectId = $project.projectId; holdoutTaskId = $draftId }).taskId
            $code = Wait-FactoryTask $id
            # A recorded answer that changes project files asks the owner to approve its merge.
            if (!$Live -and $code.question.kind -eq 'Approval') {
                Write-Host "Approving the recorded answer: $($code.attempts[-1].reviewReasons -join ' ')"
                $null = Send-FactoryRequest "tasks/$id/answers" @{ questionId = $code.question.questionId; answer = 'Approve' }
                $code = Wait-FactoryTask $id
            }
            $timer.Stop()
            $clock.Stop()
            $passed = $code.stage -eq 'Done' -and $code.holdoutVersion -eq $draft.holdoutVersion -and
                $code.baseSha -eq $draft.baseSha -and $code.attempts.Count -gt 0 -and
                !($code.attempts | Where-Object agent -ne $author)
            $reviews = @($code.attempts.reviews | Where-Object runId | Select-Object runId, agent, model, round,
                commitSha, fallback, outcome, inputTokens, outputTokens,
                @{ n = 'estimatedUsd'; e = { if ($Live) { $_.costUsd } else { 0 } } })
            if ($Review) {
                $passed = $passed -and $reviews.Count -gt 0 -and $reviews[-1].outcome -eq 'Accepted' -and
                    $reviews[-1].commitSha -eq $code.commitSha -and
                    ($reviews[-1].agent -ne $author -or $reviews[-1].fallback)
            }
            $results += [ordered]@{
                agent = $author; codeTask = $id; commit = $code.commitSha; question = $code.question.kind
                verdict = if ($passed) { 'Passed' } else { 'Incomplete' }
                seconds = [math]::Round(($timer.Elapsed - ($waiting.Elapsed - $waited)).TotalSeconds, 2)
                attempts = @(Get-RunSummary $code.attempts)
                reviews = $reviews
            }
            Write-Host "$author $($results[-1].verdict) $($code.commitSha)"
            # The next author starts from the same empty package, not from this one's accepted work.
            if ($code.mergedInto -and $author -ne @($authors)[-1]) {
                git -C $code.candidateRepository update-ref -d "refs/heads/$($code.mergedInto)"
            }
        }
    }
    $attempts = @(Get-RunSummary $draft.attempts)
    foreach ($result in $results) { $attempts += $result.attempts }
    $allRuns = $attempts + @($results | ForEach-Object { $_.reviews })
    $result = [ordered]@{
        mode = if ($Live) { 'live' } else { 'offline' }
        language = $Language
        recordedAnswer = if (!$Live) { $etalon.recording }
        draftTask = $draftId
        baseSha = $draft.baseSha
        holdoutVersion = $draft.holdoutVersion
        verdict = if ($results.Count -and !($results | Where-Object verdict -ne 'Passed')) { 'Passed' } else { 'Incomplete' }
        question = if (!$results.Count) { $draft.question.kind } else { $results[-1].question }
        codeTask = $results[0].codeTask
        commit = $results[0].commit
        authors = $results
        attempts = $attempts
        seconds = [math]::Round(($clock.Elapsed - $waiting.Elapsed).TotalSeconds, 2)
        ownerSeconds = [math]::Round($waiting.Elapsed.TotalSeconds, 2)
        estimatedUsd = if (!$Live) { 0 } elseif ($allRuns.Count -and !($allRuns | Where-Object { $null -eq $_.estimatedUsd })) {
            ($allRuns | Measure-Object estimatedUsd -Sum).Sum
        }
    }
    $result | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $Report
    Write-Host "KBD-01 $($result.verdict) in $($result.seconds)s. Report saved to $Report"
    if ($result.verdict -ne 'Passed') { throw 'KBD-01 stopped before acceptance. See the report.' }
}

if ($Live) {
    Invoke-ConverterTask "http://127.0.0.1:$Port" ([IO.Directory]::CreateTempSubdirectory('kbd-source-').FullName)
    return
}

# Replay uses the stand-in and a disposable database. No user-configured API or provider.
if (!(Test-Path -LiteralPath $Candidate)) { throw "Pass -Candidate pointing to the saved Step 3 $Language checkout." }
$suffix = [IO.Path]::GetExtension((Get-Command dotnet -CommandType Application | Select-Object -First 1).Source)
$standIn = (Resolve-Path "$root/tests/Factory.ClaudeStandIn/bin/Debug/net10.0/Factory.ClaudeStandIn$suffix").Path
& "$root/tests/Test-Migrations.ps1" -Scenario {
    param($connection, $cluster)
    $storage = "$cluster/factory"
    $replay = "$storage/replay"
    New-Item -ItemType Directory -Path $replay -Force | Out-Null
    git -C $Candidate archive --format=zip "--output=$cluster/answer.zip" $etalon.recording -- @($etalon.answer)
    [IO.Compression.ZipFile]::ExtractToDirectory("$cluster/answer.zip", "$replay/answer")
    # Synthetic drafting response. Generate a fresh unseen prefix outside Git and the coding request.
    $prefix = [guid]::NewGuid().ToString('N')
    $reply = @{ checks = @(@{
        requirement = 'Preserve the prefix, trailing whitespace, tabs and line endings exactly.'
        extension = 'py'
        command = 'python {script}'
        script = @"
import subprocess, sys
actual = subprocess.check_output($($etalon.cli), input='$prefix\tGhbdtn \r\n'.encode())
sys.exit(actual != '$prefix\tПривет \r\n'.encode())
"@
    }) }
    $reply | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath "$replay/draft.json"
    $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, 0)
    $listener.Start()
    $url = "http://127.0.0.1:$($listener.LocalEndpoint.Port)"
    $listener.Stop()
    $start = [Diagnostics.ProcessStartInfo]::new('dotnet')
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.Environment['ConnectionStrings__Factory'] = $connection
    $start.Environment['Factory__DataDirectory'] = $storage
    $start.Environment['Factory__ClaudeCodeExecutable'] = $standIn
    $start.Environment['Factory__CodexExecutable'] = $standIn
    $null = $start.Environment.Remove('CODEX_API_KEY')
    $start.Environment['Logging__LogLevel__Default'] = 'Warning'
    $start.ArgumentList.Add("$root/src/Factory.Api/bin/Debug/net10.0/Factory.Api.dll")
    $start.ArgumentList.Add("--urls=$url")
    $hostProcess = [Diagnostics.Process]::Start($start)
    try {
        for ($i = 0; $i -lt 60; $i++) {
            if ($hostProcess.HasExited) { throw 'Replay controller exited.' }
            try { $null = Invoke-RestMethod "$url/health"; break } catch { Start-Sleep -Seconds 1 }
        }
        Invoke-ConverterTask $url "$cluster/source"
    } finally {
        if (!$hostProcess.HasExited) { $hostProcess.Kill($true); $hostProcess.WaitForExit() }
        $hostProcess.Dispose()
    }
}
