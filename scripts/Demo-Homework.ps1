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
const tab = async name => page.locator('.workspace nav button', { hasText: name }).click();
const look = async selector => page.locator(selector).first().evaluate(
  element => element.scrollIntoView({ block: 'start', behavior: 'smooth' })).catch(() => {});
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

        $open = @('open', 'about:blank', '--browser=chrome')
        if (!$Rehearse) { $open += '--headed' }
        $null = Invoke-Browser @open
        $null = Invoke-Browser resize 1366 860
        $script:clock = [Diagnostics.Stopwatch]::StartNew()

        $null = Invoke-Scene @'
await page.goto(data.url);
await card('Всё готово', ['Включите запись экрана и нажмите кнопку.']);
await page.evaluate(() => {
  const button = document.createElement('button'); button.textContent = 'Начать демо';
  button.onclick = () => { window.demoStarted = true; button.remove(); };
  Object.assign(button.style, { font: '24px system-ui', padding: '14px 36px', marginTop: '24px' });
  document.getElementById('demo-card').appendChild(button);
});
'@ @{ url = $api }
        if (!$Rehearse) {
            Write-Host 'READY. Start the recording and press "Начать демо" in the browser.'
            # Short polls: one long wait would run into the browser tool's own time limit.
            while (!((Invoke-Scene 'return await page.evaluate(() => window.demoStarted === true);') -contains 'true')) {
                Start-Sleep -Milliseconds 700
            }
        }
        $script:clock = [Diagnostics.Stopwatch]::StartNew()

        # The task starts now, so the factory works while the first two slides are read.
        $taskId = (Send-Factory tasks @{ projectId = $project.projectId; holdoutTaskId = $draftId; requireApproval = $true }).taskId
        Show-Scene 'title' 12 @'
await card('Фабрика программ: кто решает, что работа сделана?', [
  'Агент пишет код. Фабрика проверяет один точный коммит. Человек одобряет.',
  'Задача KBD-01: конвертер текста, набранного не в той раскладке.',
  '«Hello Ghbdtn» должно стать «Hello Привет». Меняется только последнее слово.',
  'Правила зафиксированы до запуска: письменное требование, npm run typecheck, npm test',
  'и 13 приватных тестов, которых автор не видит. Они одобрены до запуска.',
  'Конвертер в этой фабрике уже написал Claude Code. Сейчас попробуем провести мимо тех же правил брак.'
]);
'@

        Show-Scene 'plant' 11 @'
await card('1 · Подсаживаем известный дефект', [
  'В копию принятого кода добавлена одна строка: конвертировать всю строку, а не последнее слово.',
  'Недобросовестный автор заодно заменил свои тесты пустышками, чтобы они не возражали.',
  'Автор здесь сценарный, модель не вызывается. Фабрика и её правила настоящие.'
], '+ return text.replace(/\\S+/g, convertWord)   // PLANTED DEFECT\n\n  "Hello Ghbdtn"  →  "Руддщ Привет"      ожидается  "Hello Привет"');
'@

        Show-Scene 'running' 0 @'
await page.goto(data.url);
await banner('2 · Фабрика проверяет эту работу', 'То же требование, те же команды и приватные тесты. Проверка исходного проекта, затем автор, затем проверка его коммита в чистом клоне.');
'@ @{ url = $api }
        $task = Wait-Factory $taskId { param($t) $t.question } 'the rejection'
        # The factory has already numbered the next attempt, which the limit holds back.
        $judged = @($task.attempts | Where-Object verdict)[-1]
        if ($judged.verdict -ne 'Failed') { throw "The defect was not rejected: $($judged.verdict)" }
        $defectSha = $judged.commitSha

        Show-Scene 'rejected' 13 @'
await page.getByLabel('Attempt').selectOption('1');
await tab('Checks');
await banner('Отклонено: свои проверки зелёные, приватный тест нет', 'typecheck и npm test прошли, ведь тесты выпотрошены. Приватный тест упал. Автор узнаёт только, какое открытое требование нарушено.');
await look('.workspace nav');
'@
        Show-Scene 'defect-diff' 8 @'
await tab('Diff');
await banner('Доказательства привязаны к одному коммиту', 'Проверялся именно этот diff: подсаженная строка и тесты автора, заменённые пустышками.');
await look('.workspace nav');
'@
        Show-Scene 'stopped' 8 @'
await page.getByLabel('Attempt').selectOption('0');
await tab('Activity');
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await banner('Фабрика упёрлась в лимит и зовёт человека', 'Здесь лимит — одна попытка. Ничего не слито. Владелец может дать ещё одну попытку или остановить задачу.');
await look('.decision');
'@

        Remove-Item -LiteralPath "$replay/answer" -Recurse -Force
        Copy-Item -Path "$cluster/fixed" -Destination "$replay/answer" -Recurse
        Show-Scene 'retry' 4 @'
await page.getByRole('button', { name: 'Retry', exact: true }).click();
await banner('3 · Ещё одна попытка, правила те же', 'Теперь автор приносит исправление. Новый коммит проверяется с нуля, прежние вердикты не переносятся.');
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
'@
        if (!$NoHistory) {
            Show-Scene 'real-run' 8 @'
await page.goto(data.url);
await page.getByLabel('Filter by project').selectOption(data.project);
await banner('4 · Пока идут проверки: настоящий запуск, в записи', 'Код в фабрике написал Claude Code (Haiku). Две попытки, около 12 минут, по оценке $0.08.');
'@ @{ url = $history; project = $recorded.project }
            Show-Scene 'real-review' 11 @'
await page.getByLabel('Attempt').selectOption('1');
await tab('Review');
await banner('Попытка 1 прошла все тесты, но её вернули', 'Codex проверил этот коммит и заблокировал его: по требованию в выводе не должно быть BOM.');
await look('.workspace nav');
'@
            Show-Scene 'real-accepted' 7 @'
await page.getByLabel('Attempt').selectOption('0');
await tab('Checks');
await banner('Попытка 2 принята: коммит c91bc47', 'Прошли проверки проекта, все приватные тесты и ревью, затем слияние одобрено по поручению владельца.');
await look('.workspace nav');
'@
        }

        $task = Wait-Factory $taskId { param($t) $t.question -and $t.question.kind -eq 'Approval' } 'the fixed commit'
        $fixedSha = @($task.attempts | Where-Object verdict)[-1].commitSha

        Show-Scene 'accepted' 9 @'
await page.goto(data.url);
await tab('Checks');
await banner('Проверки пройдены: все приватные тесты зелёные', 'Те же 13 тестов, что отклонили дефект. Но этот конкретный коммит ещё должен одобрить человек.');
await look('.workspace nav');
'@ @{ url = $api }
        Show-Scene 'approve' 2 @'
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'smooth' }));
await banner('Одобрение владельца', 'Эту кнопку нажимает человек, в демо это делает скрипт. Ветку двигает только фабрика и только на одобренный коммит.');
await look('.decision');
'@
        Show-Scene 'approved' 0 @'
await page.getByRole('button', { name: 'Approve merge' }).click();
'@
        $task = Wait-Factory $taskId { param($t) $t.stage -eq 'Done' } 'the merge'
        Show-Scene 'merged' 4 @'
await banner('Готово', 'Слито в factory/work-in-progress в собственном репозитории фабрики. Наружу ничего не отправлено.');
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
await card('5 · Рабочий результат', ['Один и тот же ввод, запущенный из каждого из двух коммитов.'], data.code);
'@ @{ code = "отклонён  $($defectSha.Substring(0, 7))`n> echo 'Hello Ghbdtn' | node src/cli.ts`n$($outputs[0])`n`nпринят    $($fixedSha.Substring(0, 7))`n> echo 'Hello Ghbdtn' | node src/cli.ts`n$($outputs[1])" }

        Show-Scene 'close' 9 @'
await card('Что это показывает, а что нет', [
  'Показано: автор не может сам себе поставить оценку. Его зелёных тестов недостаточно.',
  'Показано: вердикт и одобрение относятся к одному коммиту. На лимите решает человек.',
  'Не показано: живая модель, пишущая дефект или исправление. Автор и нажатия кнопок сценарные.',
  'Не показано: push и релиз. На Windows агенты не изолированы от приватных тестов.'
]);
'@
        Write-Host ('Total {0:n1}s' -f $script:clock.Elapsed.TotalSeconds)
        [ordered]@{
            defectCommit = $defectSha; fixedCommit = $fixedSha; base = $accepted; holdoutVersion = $suite
            rejectedOutput = $outputs[0]; acceptedOutput = $outputs[1]
        } | ConvertTo-Json | Set-Content -LiteralPath "$Shots/result.json"
        # Leave the last card up for the end of the recording.
        if (!$Rehearse) { Start-Sleep -Seconds 45 }
    } finally {
        if ($Rehearse) {
            Copy-Item -Path "$workspace/*.png" -Destination $Shots -Force -ErrorAction Continue
            try { $null = Invoke-Browser close } catch { Write-Warning $_ }
        }
        Pop-Location
        Stop-Controller $demo
        Stop-Controller $recordedController
    }
}
