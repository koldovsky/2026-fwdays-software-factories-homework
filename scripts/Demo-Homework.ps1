#Requires -Version 7.4
# The homework video: a real run of KBD-01, then a planted defect that the factory rejects and a fix that it accepts.
# It drives a browser with captions, so a screen recording of that window is the whole video. No model is called: the
# author of the planted defect is the offline stand-in. See docs/demo-script.md.
#
# It needs the saved checkout and the approved private tests of the live TypeScript run (docs/KBD-01-TypeScript.md),
# which are on the owner's computer only, a Debug build with the panel, playwright-cli, Node.js and PostgreSQL tools.
param(
    [switch] $Rehearse, # no window and no Start button; saves a screenshot of every scene
    [switch] $NoHistory, # leave out the recorded live run, which lives in the permanent database
    [string] $Shots = (Join-Path ([IO.Path]::GetTempPath()) 'factory-demo-shots'),
    [string] $Candidate,
    [int] $Port = 5081,
    [int] $HistoryPort = 5080
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)

$root = (Resolve-Path "$PSScriptRoot/..").Path
if (!$Candidate) { $Candidate = Join-Path $root '../KBD-01-TypeScript/candidate' }
# The accepted commit of the live run and the digest of the tests its owner approved.
$accepted = 'c91bc4714a8a7286e9dd57d7ffb1f2da687e2686'
$suite = '646DA973845159FEDAFDDC7354AE36FCA0B07BF668F1A959A8C9FB2DED6B8ADC'
$recorded = @{ project = '01a2ba1a-13b2-788a-b2f4-60eb20cd9b0b'; task = '01a2ba1f-e503-708c-875b-29ad1df19c89' }
$suiteFile = Join-Path $env:LOCALAPPDATA "factory/holdouts/$suite.json"
$api = "http://127.0.0.1:$Port"
$history = "http://127.0.0.1:$HistoryPort"
$dll = "$root/src/Factory.Api/bin/Debug/net10.0/Factory.Api.dll"
$standIn = "$root/tests/Factory.ClaudeStandIn/bin/Debug/net10.0/Factory.ClaudeStandIn.exe"
$cli = (Get-Command playwright-cli -ErrorAction Ignore).Source ?? (Join-Path $env:APPDATA 'npm/playwright-cli.cmd')
foreach ($needed in $Candidate, $suiteFile, $dll, $standIn, $cli, "$root/src/Factory.Api/wwwroot/main.js") {
    if (!(Test-Path -LiteralPath $needed)) { throw "Missing: $needed" }
}
$card = Get-Content -Raw -LiteralPath "$root/docs/KBD-01-TypeScript.md"
$request = ($card -split '## Task sent to the factory\r?\n', 2)[1].Trim()

function Start-Controller($url, $environment) {
    $listeners = [Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
    if (([Uri]$url).Port -in $listeners.Port) { throw "Something already listens on $url. Stop it first." }
    $start = [Diagnostics.ProcessStartInfo]::new('dotnet')
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $false
    foreach ($key in $environment.Keys) { $start.Environment[$key] = $environment[$key] }
    $null = $start.Environment.Remove('CODEX_API_KEY')
    $start.ArgumentList.Add($dll)
    $start.ArgumentList.Add("--urls=$url")
    $started = [Diagnostics.Process]::Start($start)
    for ($i = 0; $i -lt 90; $i++) {
        if ($started.HasExited) { throw "The controller for $url exited." }
        try { $null = Invoke-RestMethod "$url/health"; return $started } catch { Start-Sleep -Seconds 1 }
    }
    throw "The controller for $url did not answer."
}

function Stop-Controller($started) {
    if ($started -and !$started.HasExited) { $started.Kill($true); $started.WaitForExit() }
}

function Send-Factory($path, $body) {
    Invoke-RestMethod -Method Post -Uri "$api/$path" -ContentType 'application/json; charset=utf-8' -Body ($body | ConvertTo-Json -Depth 6)
}

function Wait-Factory($id, [scriptblock] $until, $what) {
    for ($i = 0; $i -lt 360; $i++) {
        $task = Invoke-RestMethod "$api/tasks/$id"
        if (& $until $task) { return $task }
        Start-Sleep -Milliseconds 500
    }
    throw "Timed out while waiting for $what. Task $id is $($task.stage), $($task.state)."
}

# Every scene is a small Playwright function. The helpers draw the captions on top of the factory's own panel.
$helpers = @'
const banner = async (title, text) => page.evaluate(([title, text]) => {
  document.getElementById('demo-card')?.remove();
  let bar = document.getElementById('demo-caption');
  if (!bar) {
    bar = document.createElement('div'); bar.id = 'demo-caption'; document.body.appendChild(bar);
    Object.assign(bar.style, { position: 'fixed', left: '0', right: '0', bottom: '0', zIndex: '9998',
      background: '#101828', color: '#fff', padding: '14px 32px 18px', borderTop: '5px solid #f79009',
      font: '19px/1.45 system-ui, sans-serif' });
    document.body.style.paddingBottom = '170px';
  }
  const head = document.createElement('div'), body = document.createElement('div');
  head.textContent = title; body.textContent = text;
  Object.assign(head.style, { fontWeight: '700', fontSize: '23px', color: '#fdb022' });
  bar.replaceChildren(head, body);
}, [title, text]);
const card = async (title, lines, code) => page.evaluate(([title, lines, code]) => {
  document.getElementById('demo-caption')?.remove();
  document.getElementById('demo-card')?.remove();
  const box = document.createElement('div'); box.id = 'demo-card'; document.body.appendChild(box);
  Object.assign(box.style, { position: 'fixed', inset: '0', zIndex: '9999', background: '#101828', color: '#fff',
    padding: '56px 72px', font: '24px/1.55 system-ui, sans-serif', overflow: 'auto' });
  const add = (tag, text, style) => {
    const element = document.createElement(tag); element.textContent = text;
    Object.assign(element.style, style); box.appendChild(element);
  };
  add('h1', title, { fontSize: '38px', color: '#fdb022', margin: '0 0 28px' });
  for (const line of lines) add('p', line, { margin: '0 0 14px' });
  if (code) add('pre', code, { background: '#000', padding: '22px 26px', borderRadius: '8px',
    font: '21px/1.6 Consolas, monospace', whiteSpace: 'pre-wrap', marginTop: '24px' });
}, [title, lines, code]);
// The browser's smooth scrolling is too quick to follow in a video, and a click jumps to its target.
const glide = async top => page.evaluate(target => new Promise(done => {
  const from = scrollY, to = Math.max(0, Math.min(target, document.documentElement.scrollHeight - innerHeight));
  if (Math.abs(to - from) < 2) return done();
  const started = performance.now();
  const step = now => {
    const t = Math.max(0, Math.min(1, (now - started) / 1400));
    const eased = t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
    window.scrollTo({ top: from + (to - from) * eased, behavior: 'instant' });
    if (t < 1) requestAnimationFrame(step); else done();
  };
  requestAnimationFrame(step);
}), top);
const look = async selector => glide(await page.locator(selector).first().evaluate(
  element => element.getBoundingClientRect().top + scrollY - 12));
const reveal = async target => {
  const at = await target.evaluate(element => {
    const box = element.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom, scrolled: scrollY, height: innerHeight };
  });
  if (at.top < 0 || at.bottom > at.height - 170) await glide(at.scrolled + at.top - at.height / 3);
};
const press = async target => { await reveal(target); await target.click(); };
const pick = async (target, value) => { await reveal(target); await target.selectOption(value); };
const tab = async name => press(page.locator('.workspace nav button', { hasText: name }));
'@

function Invoke-Browser {
    $output = & $cli "-s=factory-demo" @args
    if ($output -match '^### Error') { throw ($output -join "`n") }
    $output
}

function Invoke-Scene([string] $body, $data = @{}) {
    $json = $data | ConvertTo-Json -Depth 6 -Compress
    Set-Content -LiteralPath 'scene.js' -Value "async page => {`nconst data = $json;`n$helpers`n$body`n}"
    Invoke-Browser run-code --filename=scene.js
}

$script:shot = 0
function Show-Scene($name, $seconds, [string] $body, $data = @{}) {
    $null = Invoke-Scene $body $data
    if ($Rehearse) {
        Start-Sleep -Milliseconds 900
        $script:shot++
        $null = Invoke-Browser screenshot "--filename=$('{0:d2}' -f $script:shot)-$name.png"
    }
    Write-Host ('{0,6:n1}s  {1}' -f $script:clock.Elapsed.TotalSeconds, $name)
    Start-Sleep -Seconds $seconds
}

& "$root/tests/Test-Migrations.ps1" -Scenario {
    param($connection, $cluster)
    $storage = "$cluster/factory"
    $replay = "$storage/replay"
    $workspace = "$cluster/browser"
    New-Item -ItemType Directory -Path $replay, $workspace, $Shots -Force | Out-Null

    # The two answers the scripted author will give: the accepted files, and the same with a planted defect.
    git -C $Candidate archive --format=zip "--output=$cluster/accepted.zip" $accepted -- src/convert.ts tests/cli.test.ts tests/convert.test.ts
    [IO.Compression.ZipFile]::ExtractToDirectory("$cluster/accepted.zip", "$cluster/fixed")
    Copy-Item -Path "$cluster/fixed" -Destination "$cluster/defect" -Recurse
    $library = Get-Content -Raw -LiteralPath "$cluster/defect/src/convert.ts"
    $planted = '  return text.replace(/\S+/g, convertWord) // PLANTED DEFECT: converts the whole line'
    $broken = [regex]::Replace($library, '(export function convertLastWord\(text: string\): string \{\r?\n)', "`${1}$planted`n")
    if ($broken -eq $library) { throw 'The function to plant the defect in was not found.' }
    Set-Content -LiteralPath "$cluster/defect/src/convert.ts" -Value $broken -NoNewline
    # A bad author also removes the tests that would expose it, so the project's own checks stay green.
    foreach ($test in 'cli', 'convert') {
        Set-Content -LiteralPath "$cluster/defect/tests/$test.test.ts" -Value "import test from `"node:test`"`ntest(`"placeholder`", () => {})"
    }
    Copy-Item -Path "$cluster/defect" -Destination "$replay/answer" -Recurse
    # The "drafting agent" answers with exactly the tests the owner approved in the live run.
    # Compacted: the factory keeps 20,000 characters of a reply, and the indented file is longer.
    Get-Content -Raw -LiteralPath $suiteFile | ConvertFrom-Json | ConvertTo-Json -Depth 5 -Compress |
        Set-Content -LiteralPath "$replay/draft.json"
    git -c advice.detachedHead=false clone --quiet $Candidate "$cluster/source"

    $demo = $null
    $recordedController = $null
    Push-Location $workspace
    try {
        $demo = Start-Controller $api @{
            ConnectionStrings__Factory = $connection; Factory__DataDirectory = $storage
            Factory__ClaudeCodeExecutable = $standIn; Factory__CodexExecutable = $standIn
            Logging__LogLevel__Default = 'Warning'
        }
        $project = Send-Factory projects @{
            name = 'KBD-01 demo · planted defect'; repository = "$cluster/source"; base = $accepted
            agent = 'claude-code'; model = 'haiku'; setup = 'npm ci'; checks = @('npm run typecheck', 'npm test')
            attemptLimit = 1
        }
        $draftId = (Send-Factory tasks @{ projectId = $project.projectId; kind = 'Holdout'; text = $request }).taskId
        $draft = Wait-Factory $draftId { param($t) $t.question } 'the private tests'
        if ($draft.question.kind -ne 'Approval') {
            throw "No tests to approve. $($draft.question.kind): $($draft.question.prompt) $($draft.attempts | ConvertTo-Json -Depth 4 -Compress)"
        }
        $null = Send-Factory "tasks/$draftId/answers" @{ questionId = $draft.question.questionId; answer = 'Approve' }
        $draft = Wait-Factory $draftId { param($t) $t.stage -eq 'Done' } 'the approval of the private tests'
        if ($draft.holdoutVersion -ne $suite) { throw "These are not the approved tests: $($draft.holdoutVersion)" }

        if (!$NoHistory) {
            $recordedController = Start-Controller $history @{ Logging__LogLevel__Default = 'Warning' }
            $run = Invoke-RestMethod "$history/tasks/$($recorded.task)"
            if ($run.commitSha -ne $accepted) { throw 'The recorded run is not the one this script describes.' }
        }

        # A maximised window, so the captions at the bottom are on screen whatever its size. A rehearsal uses the
        # page size such a window has on the owner's 1536x864 screen.
        '{ "browser": { "launchOptions": { "channel": "chrome", "args": ["--start-maximized"] }, "contextOptions": { "viewport": null } } }' |
            Set-Content -LiteralPath 'cli.json'
        $open = @('open', 'about:blank', '--config=cli.json')
        if (!$Rehearse) { $open += '--headed' }
        $null = Invoke-Browser @open
        if ($Rehearse) { $null = Invoke-Browser resize 1536 716 }
        $script:clock = [Diagnostics.Stopwatch]::StartNew()

        $null = Invoke-Scene @'
await page.goto(data.url);
await card('Ready', ['Start the screen recording, then press the button.']);
await page.evaluate(() => {
  const button = document.createElement('button'); button.textContent = 'Start the demo';
  button.onclick = () => { window.demoStarted = true; button.remove(); };
  Object.assign(button.style, { font: '24px system-ui', padding: '14px 36px', marginTop: '24px' });
  document.getElementById('demo-card').appendChild(button);
});
'@ @{ url = $api }
        if ($Rehearse) {
            $null = Invoke-Scene "await page.getByRole('button', { name: 'Start the demo' }).click();"
        } else {
            Write-Host 'READY. Start the recording and press "Start the demo" in the browser.'
        }
        # Short polls: one long wait would run into the browser tool's own time limit.
        while (!((Invoke-Scene 'return await page.evaluate(() => window.demoStarted === true);') -contains 'true')) {
            Start-Sleep -Milliseconds 700
        }
        $script:clock = [Diagnostics.Stopwatch]::StartNew()

        # The task starts now, so the factory works while the first two slides are read.
        $taskId = (Send-Factory tasks @{ projectId = $project.projectId; holdoutTaskId = $draftId; requireApproval = $true }).taskId
        Show-Scene 'title' 12 @'
await card('A software factory: who decides that the work is done?', [
  'The agent writes the code. The factory judges one exact commit. A person approves.',
  'Task KBD-01: a converter for text typed in the wrong keyboard layout.',
  '“Hello Ghbdtn” must become “Hello Привет”. Only the last word changes.',
  'Rules fixed before the run: the written request, npm run typecheck, npm test ' +
  'and 13 private tests that the author never sees. They were approved before the run.',
  'Claude Code already wrote the converter in this factory. Now we try to slip a broken version past the same rules.'
]);
'@

        Show-Scene 'plant' 11 @'
await card('1 · Plant a known defect', [
  'A copy of the accepted code gets one extra line: convert the whole line, not the last word.',
  'The bad author also replaces its own tests with placeholders, so they cannot complain.',
  'The author is scripted for this part, so no model is called. The factory and its rules are real.'
], '+ return text.replace(/\\S+/g, convertWord)   // PLANTED DEFECT\n\n  "Hello Ghbdtn"  →  "Руддщ Привет"      expected  "Hello Привет"');
'@

        Show-Scene 'running' 5 @'
await page.goto(data.url);
await banner('2 · The factory judges this work', 'Same request, same commands, same private tests. It checks the unchanged project, starts the author, then checks its commit in a clean clone.');
'@ @{ url = $api }
        $task = Wait-Factory $taskId { param($t) $t.question } 'the rejection'
        # The factory has already numbered the next attempt, which the limit holds back.
        $judged = @($task.attempts | Where-Object verdict)[-1]
        if ($judged.verdict -ne 'Failed') { throw "The defect was not rejected: $($judged.verdict)" }
        $defectSha = $judged.commitSha

        Show-Scene 'rejected' 13 @'
await pick(page.getByLabel('Attempt'), '1');
await tab('Checks');
await banner('Rejected: the author’s own checks are green, a private test is not', 'typecheck and npm test passed, because the tests were gutted. A private test failed. The author is told only which public requirement broke.');
await look('.workspace nav');
'@
        Show-Scene 'defect-diff' 8 @'
await tab('Diff');
await banner('The evidence belongs to one commit', 'This diff is what was judged: the planted line, and the author’s tests replaced by placeholders.');
await look('.workspace nav');
'@
        Show-Scene 'stopped' 8 @'
await pick(page.getByLabel('Attempt'), '0');
await tab('Activity');
await banner('It stopped at its limit and asks a person', 'The limit here is one attempt. Nothing was merged. The owner can grant one more attempt or stop the task.');
await look('.decision');
'@

        Remove-Item -LiteralPath "$replay/answer" -Recurse -Force
        Copy-Item -Path "$cluster/fixed" -Destination "$replay/answer" -Recurse
        Show-Scene 'retry' 4 @'
await press(page.getByRole('button', { name: 'Retry', exact: true }));
await banner('3 · One more attempt, the same rules', 'The author now delivers the fix. The new commit is judged from the start. No earlier verdict carries over.');
await glide(0);
'@
        if (!$NoHistory) {
            Show-Scene 'real-run' 8 @'
await page.goto(data.url);
await pick(page.getByLabel('Filter by project'), data.project);
await banner('4 · While the checks run: the real run, recorded', 'Claude Code (Haiku) wrote this code in the factory. Two attempts, about 12 minutes, estimated $0.08.');
'@ @{ url = $history; project = $recorded.project }
            Show-Scene 'real-review' 11 @'
await pick(page.getByLabel('Attempt'), '1');
await tab('Review');
await banner('Attempt 1 passed every test, yet it was sent back', 'Codex reviewed this commit and blocked it: the request says the output has no byte order mark.');
await look('.workspace nav');
'@
            Show-Scene 'real-accepted' 7 @'
await pick(page.getByLabel('Attempt'), '0');
await tab('Checks');
await banner('Attempt 2 was accepted: commit c91bc47', 'Project checks, all private tests and the review passed. The merge was then approved on the owner’s behalf.');
await look('.workspace nav');
'@
        }

        $task = Wait-Factory $taskId { param($t) $t.question -and $t.question.kind -eq 'Approval' } 'the fixed commit'
        $fixedSha = @($task.attempts | Where-Object verdict)[-1].commitSha

        Show-Scene 'accepted' 9 @'
await page.goto(data.url);
await tab('Checks');
await banner('The fix passed every private test', 'The same 13 tests that rejected the defect. A person still has to approve this exact commit.');
await look('.workspace article');
'@ @{ url = $api }
        Show-Scene 'approve' 2 @'
await banner('The owner’s approval', 'A person presses this button, and here the script does it. Only the factory moves the branch, and only to the approved commit.');
await look('.decision');
'@
        Show-Scene 'approved' 0 @'
await press(page.getByRole('button', { name: 'Approve merge' }));
'@
        $task = Wait-Factory $taskId { param($t) $t.stage -eq 'Done' } 'the merge'
        Show-Scene 'merged' 4 @'
await banner('Done', 'Merged onto factory/work-in-progress in the factory’s own repository. Nothing was pushed.');
'@

        # The working result, run from the two commits the factory judged.
        git clone --quiet --no-checkout $task.candidateRepository "$cluster/result"
        $outputs = foreach ($sha in $defectSha, $fixedSha) {
            git -C "$cluster/result" checkout --quiet --force $sha
            Push-Location "$cluster/result"
            try {
                $node = [Diagnostics.ProcessStartInfo]::new('node', 'src/cli.ts')
                $node.WorkingDirectory = "$cluster/result"
                $node.RedirectStandardInput = $node.RedirectStandardOutput = $true
                $node.StandardInputEncoding = $node.StandardOutputEncoding = [Text.UTF8Encoding]::new($false)
                $process = [Diagnostics.Process]::Start($node)
                $process.StandardInput.Write('Hello Ghbdtn')
                $process.StandardInput.Close()
                $process.StandardOutput.ReadToEnd()
                $process.WaitForExit()
            } finally { Pop-Location }
        }
        if ($outputs[1] -cne 'Hello Привет') { throw "Unexpected output: $($outputs[1])" }
        Show-Scene 'result' 10 @'
await card('5 · The working result', ['The same input, run from each of the two commits.'], data.code);
'@ @{ code = "rejected  $($defectSha.Substring(0, 7))`n> echo 'Hello Ghbdtn' | node src/cli.ts`n$($outputs[0])`n`naccepted  $($fixedSha.Substring(0, 7))`n> echo 'Hello Ghbdtn' | node src/cli.ts`n$($outputs[1])" }

        Show-Scene 'close' 9 @'
await card('What this shows, and what it does not', [
  'Shown: the author cannot grade itself. A green test run of its own was not enough.',
  'Shown: verdict and approval belong to one exact commit. At a limit a person decides.',
  'Not shown: a live model writing the defect or the fix. The author and the button presses are scripted.',
  'Not shown: a push or a release. Agents on Windows are not isolated from the private tests.'
]);
'@
        Write-Host ('Total {0:n1}s' -f $script:clock.Elapsed.TotalSeconds)
        [ordered]@{
            defectCommit = $defectSha; fixedCommit = $fixedSha; base = $accepted; holdoutVersion = $suite
            rejectedOutput = $outputs[0]; acceptedOutput = $outputs[1]
        } | ConvertTo-Json | Set-Content -LiteralPath "$Shots/result.json"
        # The disposable repositories are removed below. Keep the two judged commits and the check reports.
        git -C "$cluster/result" branch --force rejected $defectSha
        git -C "$cluster/result" branch --force accepted $fixedSha
        git -C "$cluster/result" bundle create --quiet ([IO.Path]::GetFullPath("$Shots/commits.bundle")) rejected accepted
        Copy-Item -Path "$storage/evidence" -Destination "$Shots/evidence-$($fixedSha.Substring(0, 7))" -Recurse -Force
        # Leave the last card up for the end of the recording.
        if (!$Rehearse) { Start-Sleep -Seconds 45 }
    } finally {
        if ($Rehearse) { Copy-Item -Path "$workspace/*.png" -Destination $Shots -Force -ErrorAction Continue }
        try { $null = Invoke-Browser close } catch { Write-Warning $_ }
        Pop-Location
        Stop-Controller $demo
        Stop-Controller $recordedController
    }
}
