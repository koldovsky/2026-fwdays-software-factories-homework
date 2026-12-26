# Структура Trust Factory і показові фрагменти коду

Репозиторій фабрики `eresemai/trust-factory` приватний, тому тут показано лише структуру й кілька коротких фрагментів, щоб було видно, що механізми існують і як вони працюють. Версія: `acfbfde` (18.12.2026).

## Структура

```
trust-factory/
├── core/
│   ├── loop.md, verification.md, environment-loop.md, loop-guards.md   цикл агента і правила перевірки
│   ├── policy/          human-gate.md, merge-policy.md, trust-levels.md (L0–L2)
│   ├── tf/              CLI `tf` (Bun + TypeScript): gate, land, ratchet, watch, doctor, build-id, init
│   │   ├── src/         gate.ts, land.ts, ratchet.ts, human-gate.ts, build-id.ts, watch.ts, tickets.ts, …
│   │   └── test/        tf.test.ts
│   ├── skills/          навички агента (verification skill, tf-verifier)
│   └── vendor/pstack/   дослівна копія pstack Lauren Tan (не редагується, адаптації окремо)
├── project-template/    що копіюється в проєкт: AGENTS.md, .trust-factory/env.json, .claude/ (агенти, hooks)
├── layers/              brownfield-ratchet, self-hosted (шари, які повторились у 2 проєктах)
└── docs/                decisions.md (D-001…D-066), sources.md (джерело кожної ідеї Lauren)
```

У проєкті (G-SR-Consulting) фабрика живе так:

```
.trust-factory/
├── bin/tf.js            зібраний CLI `tf` (з acfbfde)
├── env.json             setup, checks, protected_paths, human_gate_paths, trust (L1, ліміти), cost
├── ratchet.json         базові лінії порушень, які можуть лише знижуватись
├── run-task.sh          контролер: prepare / check / review / trace / cost
└── tasks/               DS-01.md (вимога), DS-01.approved (sha256), DS-01.allowed (права), active
tests/design/            run.sh, a11y.mjs (Playwright + axe), DS-01.json (публічна специфікація)
tests/factory/           stop.sh, scope.sh, structure.sh, sandbox.sh, ledger.mjs, dashboard.mjs
.claude/                 агент tf-verifier, skill verify-site, hooks
```

## Фрагмент 1. Gate бере перевірки з базової гілки, а не з PR (`core/tf/src/gate.ts`)

```ts
// Run it in a checkout of the PR head. It runs, in order:
//   1. env.json `setup` and every `checks` command, read from REF (a PR cannot weaken its own check);
//   2. the ratchet, with counters and policy read from REF (a PR cannot raise its own baseline);
//   3. protected paths, read from REF: a change to them fails (a PR cannot rewrite its own tests);
//   4. the human gate, with paths read from REF (a PR cannot shrink its own gate).
// It prints `tf-gate: PASS|FAIL|BLOCKED` and `human-gate: yes|no`, and exits 0, 1 or 2 (D-065)
...
  const guarded = policy.protected_paths ?? [];
  const protectedFiles = files.filter((f) => guarded.some((g) => fnmatch(f, g)));
  for (const f of protectedFiles) log(`FAIL  ${f}: protected; a change to the checks themselves goes in its own human-merged PR`);
...
  // A gate that ran nothing has not checked the change: an empty config is not a PASS (D-065).
  if (checks.ran + ratchet.ran === 0 && !blocked.length) blocked.push("nothing-checked");
  const status: GateStatus = reasons.length ? "FAIL" : blocked.length ? "BLOCKED" : "PASS";
```

## Фрагмент 2. Merge лише на SHA, який покриває вердикт (`core/tf/src/land.ts`)

```ts
/** A full git object name as the forge reports it. Short or partial SHAs are not evidence (D-065). */
const FULL_SHA = /^[0-9a-f]{40}$/;
...
  if (!FULL_SHA.test(s.headSha)) return { land: false, reason: `BLOCKED: the forge gave no full head SHA (...)` };
  if (s.verdict && !FULL_SHA.test(s.verdict.sha))
    return { land: false, reason: `BLOCKED: the verdict names no full 40-character SHA (...)` };
...
  if (s.verdict.sha !== s.headSha)
    return { land: false, reason: `STALE: the verdict covers ${s.verdict.sha.slice(0, 7)}, the head is ${s.headSha.slice(0, 7)}` };
```

`tf land` поки не вмикається (рівень L1, merge робить людина), але правило вже в коді й покрите тестами.

## Фрагмент 3. Контролер приймає лише звіт на той самий SHA (`.trust-factory/run-task.sh check`)

```bash
case "$code" in
  0)
    if [ ! -f "$report" ]; then reason="no design report for $sha: no evidence, no acceptance"
    elif [ "$(jq -r .sha "$report")" != "$sha" ]; then reason="design report is for $(jq -r .sha "$report"), not $sha"
    elif [ "$(jq -r .pass "$report")" != "true" ]; then reason="design report says pass=false"
    else verdict=ACCEPTED_BY_GATE; reason="$line"; fi ;;
  1) verdict=REJECTED ;;
  *) verdict=BLOCKED; reason="environment: $line (exit $code); not a rule failure" ;;
esac
```

## Фрагмент 4. Вхідні перевірки до запуску агента (`run-task.sh prepare`)

```bash
want="$(git show "$base:.trust-factory/tasks/$id.approved" | awk '{print $1}')"
have="$(git show "$base:.trust-factory/tasks/$id.md" | sha256sum | awk '{print $1}')"
[ "$want" = "$have" ] || refuse prepare "requirement $id changed after approval (approved ${want:0:12}, now ${have:0:12})"
...
[ "$open" -ge "$limit" ] && refuse prepare "review queue full ($open/$limit open agent PRs): wait for a review to close" "" 6
[ "$count" -ge "$max" ] && refuse prepare "attempt limit reached ($count/$max): a human decides" "" 4
```

Повні копії політики й скриптів сайту, на яких зроблено DS-01: [../ds-01/policy/](../ds-01/policy/).
