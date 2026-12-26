#Requires -Version 7.4
# Default to an offline replay of the recorded Python answer. Only -Live contacts a running factory.
param(
    [switch] $Panel,
    [switch] $Live,
    [switch] $Review,
    [ValidateSet('claude-code','codex','both')][string] $Agent = 'claude-code',
    [string] $Candidate = (Join-Path $PSScriptRoot '../../KBD-01-Python/candidate'),
    [int] $Port = 5080,
    [string] $Report = (Join-Path ([IO.Path]::GetTempPath()) "kbd-$([guid]::NewGuid()).json")
)
$ErrorActionPreference = 'Stop'
if ($Panel -and $Live) { throw 'The panel rehearsal only runs offline.' }
$PSNativeCommandUseErrorActionPreference = $true
$root = (Resolve-Path "$PSScriptRoot/..").Path
$card = Get-Content -Raw -LiteralPath "$root/docs/KBD-01-Python.md"
$request = ($card -split '## Task sent to the factory\r?\n', 2)[1].Trim()
$recording = '65ec71dabcdca309588144a4748dff9ac29a9996'
if (Test-Path -LiteralPath $Report) { throw 'Choose a new report file.' }

function Send-FactoryRequest($path, $body) {
    Invoke-RestMethod -Method Post -Uri "$api/$path" -ContentType 'application/json; charset=utf-8' -Body ($body | ConvertTo-Json -Depth 6)
}

function Wait-FactoryTask($id) {
    do {
        Start-Sleep -Seconds 1
        $task = Invoke-RestMethod "$api/tasks/$id"
    } while ($task.state -eq 'Active' -and $task.stage -ne 'Done')
    return $task
}

function Get-Reviewer($author) {
    if (!$Review) { return $null }
    if ($author -eq 'codex') { return @{ agent = 'claude-code'; model = 'haiku' } }
    return @{ agent = 'codex' }
}

function Get-RunSummary($runs) {
    $runs | Where-Object runState | Select-Object runId, agent, model, runState, commitSha, verdict,
        verdictReason, inputTokens, outputTokens, @{ n = 'estimatedUsd'; e = { if ($Live) { $_.costUsd } else { 0 } } }
}

function Invoke-ConverterTask($api, $source) {
    # A committed skeleton lets the baseline pass before there is an implementation.
    git init --quiet -b main $source
    New-Item -ItemType Directory -Path "$source/kbd","$source/tests" | Out-Null
    Set-Content "$source/.gitignore" "__pycache__/"
    Set-Content "$source/kbd/.gitkeep" ''
    Set-Content "$source/pyproject.toml" "[project]`nname = 'kbd-01'`nversion = '0.1.0'"
    Set-Content "$source/tests/test_metadata.py" @'
import pathlib, tomllib, unittest
class Metadata(unittest.TestCase):
    def test_project(self):
        self.assertEqual(tomllib.loads(pathlib.Path("pyproject.toml").read_text())["project"]["name"], "kbd-01")
'@
    git -C $source add .
    git -C $source -c user.name=Factory -c user.email=agent@factory.invalid -c commit.gpgsign=false commit --quiet -m 'Empty Python package'
    if ($Panel) {
        Write-Host "Offline control room: $api/"
        Write-Host "Repository: $source"
        Write-Host "Base: main"
        Write-Host "python -m compileall -q kbd tests"
        Write-Host "python -m unittest discover -s tests"
        Write-Host "Public request: docs/KBD-01-Python.md, under 'Task sent to the factory'."
        $null = Read-Host 'Press Enter to stop the controller and discard this rehearsal'
        return
    }
    $authors = if ($Agent -eq 'both') { 'claude-code','codex' } else { $Agent.ToLowerInvariant() }
    $first = @($authors)[0]
    $project = Send-FactoryRequest projects @{
        name = "kbd-$([guid]::NewGuid())"; repository = $source; base = (git -C $source rev-parse HEAD)
        agent = $first; model = if ($first -eq 'claude-code') { 'haiku' }
        review = Get-Reviewer $first
        checks = @('python -m compileall -q kbd tests', 'python -m unittest discover -s tests')
    }
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $draftId = (Send-FactoryRequest tasks @{ projectId = $project.projectId; kind = 'Holdout'; text = $request }).taskId
    $draft = Wait-FactoryTask $draftId
    $clock.Stop()
    $results = @()
    if ($draft.question.kind -eq 'Approval') {
        $decision = 'Approve'
        if ($Live) {
            Write-Host $draft.question.prompt
            if ((Read-Host 'Read the file and type Approve to run these checks, or anything else to stop') -cne 'Approve') {
                $decision = 'Stop'
            }
        }
        $null = Send-FactoryRequest "tasks/$draftId/answers" @{ questionId = $draft.question.questionId; answer = $decision }
        if ($decision -eq 'Approve') {
            foreach ($author in $authors) {
                if ($author -ne $first) {
                    $project = Send-FactoryRequest "projects/$($project.projectId)/agent" @{
                        versionId = $project.versionId; agent = $author; review = Get-Reviewer $author
                    }
                }
                $clock.Start()
                $timer = [Diagnostics.Stopwatch]::StartNew()
                $id = (Send-FactoryRequest tasks @{ projectId = $project.projectId; holdoutTaskId = $draftId }).taskId
                $code = Wait-FactoryTask $id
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
                        $reviews[-1].commitSha -eq $code.commitSha -and $reviews[-1].agent -ne $author
                }
                $results += [ordered]@{
                    agent = $author; codeTask = $id; commit = $code.commitSha; question = $code.question.kind
                    verdict = if ($passed) { 'Passed' } else { 'Incomplete' }
                    seconds = [math]::Round($timer.Elapsed.TotalSeconds, 2)
                    attempts = @(Get-RunSummary $code.attempts)
                    reviews = $reviews
                }
                Write-Host "$author $($results[-1].verdict) $($code.commitSha)"
                # The next author starts from the same empty package, not from this one's accepted work.
                if ($code.mergedInto) {
                    git -C $code.candidateRepository update-ref -d "refs/heads/$($code.mergedInto)"
                }
            }
        }
    }
    $attempts = @(Get-RunSummary $draft.attempts)
    foreach ($result in $results) { $attempts += $result.attempts }
    $allRuns = $attempts + @($results | ForEach-Object { $_.reviews })
    $result = [ordered]@{
        mode = if ($Live) { 'live' } else { 'offline' }
        recordedAnswer = if (!$Live) { $recording }
        draftTask = $draftId
        baseSha = $draft.baseSha
        holdoutVersion = $draft.holdoutVersion
        verdict = if ($results.Count -and !($results | Where-Object verdict -ne 'Passed')) { 'Passed' } else { 'Incomplete' }
        question = if (!$results.Count) { $draft.question.kind } else { $results[-1].question }
        codeTask = $results[0].codeTask
        commit = $results[0].commit
        authors = $results
        attempts = $attempts
        seconds = [math]::Round($clock.Elapsed.TotalSeconds, 2)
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
if (!(Test-Path -LiteralPath $Candidate)) { throw 'Pass -Candidate pointing to the saved Step 3 Python checkout.' }
$suffix = [IO.Path]::GetExtension((Get-Command dotnet -CommandType Application | Select-Object -First 1).Source)
$standIn = (Resolve-Path "$root/tests/Factory.ClaudeStandIn/bin/Debug/net10.0/Factory.ClaudeStandIn$suffix").Path
& "$root/tests/Test-Migrations.ps1" -Scenario {
    param($connection, $cluster)
    $storage = "$cluster/factory"
    $replay = "$storage/replay"
    New-Item -ItemType Directory -Path $replay -Force | Out-Null
    git -C $Candidate archive --format=zip "--output=$cluster/answer.zip" $recording -- kbd tests
    [IO.Compression.ZipFile]::ExtractToDirectory("$cluster/answer.zip", "$replay/answer")
    # Synthetic drafting response. Generate a fresh unseen prefix outside Git and the coding request.
    $prefix = [guid]::NewGuid().ToString('N')
    $reply = @{ checks = @(@{
        requirement = 'Preserve the prefix, trailing whitespace, tabs and line endings exactly.'
        extension = 'py'
        command = 'python {script}'
        script = @"
import subprocess, sys
actual = subprocess.check_output([sys.executable, '-m', 'kbd'], input='$prefix\tGhbdtn \r\n'.encode())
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
