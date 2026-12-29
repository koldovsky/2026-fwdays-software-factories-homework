# WH-01 · Webhook Intake Factory (домашнє завдання Fwdays 2026)

Реалістичний міні-проєкт обробника вхідних подій (`src/intake.mjs`) із детермінованою «накладкою» програмної фабрики навколо нього (`factory.mjs` + `control/`).

Мета — показати на практичному кейсі (ідемпотентність, конфлікт payload, fail-closed валідація, імутабельність), як фабрика відділяє роботу виконавця від контролю якості, заморожує контракт і тести за SHA-256, ловить відомий дефект навіть при зелених публічних тестах і не дає автоматичного релізу без людини.

## Структура

- [`specs/WH-01.md`](specs/WH-01.md) — заморожена вимога та контракт (версія `1.0.0`).
- [`src/intake.mjs`](src/intake.mjs) — цільовий модуль, який змінює виконавець (`createIntake()`).
- [`src/intake.test.mjs`](src/intake.test.mjs) — публічні happy-path тести (захищені хешем від редагування агентом).
- [`control/cases.json`](control/cases.json) — незалежний holdout-набір (8 сценаріїв).
- [`control/lock.json`](control/lock.json) — зафіксовані SHA-256 контракту, публічних тестів і holdout oracle.
- [`control/evaluate.mjs`](control/evaluate.mjs) — оцінювач: `integrity` → `public` → `holdout` (окремий процес Node з урізаним `env`, тайм-аут `3 с`, без передачі очікуваних значень у дочірній процес).
- [`factory.mjs`](factory.mjs) — контролер фабрики: `lock` / `check`, перевірка `STOP`, снапшот кандидата, JSON-звіт, HTML-дашборд.
- [`.gitattributes`](.gitattributes) — фіксує LF, щоб SHA-256 хеші збігалися на Windows/Linux/macOS (додано після того, як `core.autocrlf` викликав `tampered:publicTests` при `git checkout`).
- [`runs/d6611de2edb1-bf8287539463/`](runs/d6611de2edb1-bf8287539463/index.html) — артефакти всіх запусків (JSON + точні `.mjs` копії + `index.html`).
- [`proof/`](proof/) — картка задачі, proof pack і звіт незалежного рев’ю в чистому контексті.
- [`factory-assessment.md`](factory-assessment.md) — самооцінка за 35 принципами.

## Як відтворити (потрібен Node.js 22.13+, без npm-пакетів)

```sh
# 1. Публічні тести (проходять і на зламаній, і на виправленій версії)
node --test src/intake.test.mjs

# 2. Перевірка поточної (hardened) версії -> ACCEPTED (exit 0)
node factory.mjs check na agent:recheck

# 3. Відтворити відмову на базовому дефекті (commit dfa3106) -> REJECTED 1/8 (exit 1)
cp runs/d6611de2edb1-bf8287539463/1cdf5163-7108-474a-b4c0-dd60a42f3cef.mjs src/intake.mjs
node factory.mjs check 0 baseline:repro
git checkout HEAD -- src/intake.mjs

# 4. Перевірити аварійну зупинку (kill-switch) -> NOT_EARNED (exit 1)
# PowerShell: New-Item STOP; node factory.mjs check na operator:stop; Remove-Item STOP
# Bash:       touch STOP && node factory.mjs check na operator:stop; rm STOP

# 5. Перевірити блокування підміни тестів -> REJECTED integrity 2/3 (exit 1)
# Додайте коментар у src/intake.test.mjs, запустіть check, потім git checkout -- src/intake.test.mjs
```

> **Примітка про вартість (`na`):** аргумент `na` передається, коли точна грошова ціна сесії агента невідома; дашборд показує `н/д` замість фейкового `$0.00`.

## Зафіксовані результати серії `d6611de2edb1-bf8287539463`

| Запуск | Maker | SHA-256 | Результат воріт | Вердикт | Реліз |
| --- | --- | --- | --- | --- | --- |
| `1cdf5163` | `baseline:naive` | `95cb10cd9663` | `integrity 3/3 · public 1/1 · holdout 1/8` | `REJECTED` | `BLOCKED` |
| `5d5cb6f3` | `agent:fixed` | `172e94e162e1` | `integrity 3/3 · public 1/1 · holdout 8/8` | `ACCEPTED` | `WAITING_HUMAN` |
| `b90c975e` | `operator:stop-test` | `172e94e162e1` | `kill_switch 0/1 (STOP_file_present)` | `NOT_EARNED` | `STOPPED_BY_OPERATOR` |
| `634c481b` | `test:tamper` | `172e94e162e1` | `integrity 2/3 (tampered:publicTests)` | `REJECTED` | `BLOCKED` |
| `64329340` | `agent:hardened` | `c924f990f413` | `integrity 3/3 · public 1/1 · holdout 8/8` | `ACCEPTED` | `WAITING_HUMAN` |

Між `5d5cb6f3` і `64329340` незалежний рев’юер у чистому контексті ([`proof/clean-review.md`](proof/clean-review.md)) виявив 2 відтворювані дефекти, які не покривав `holdout 8/8` (`Date` у `isPlainObject` і TOCTOU через getter). Обидва виправлено й повторно перевірено.

## Еволюція оракула: серія `d6611de2edb1-489c9c3e23ca` (10 holdout-кейсів)

Окремою зміною обидві знахідки чистого рев’ю перетворено на постійні регресійні кейси **`H-09`** (`regression_non_plain_object_date`) і **`H-10`** (`regression_toctou_getter_amount`) у `control/cases.json` з новим `node factory.mjs lock` (`oracleHash=489c9c3e23ca`). Попередня серія `d6611de2edb1-bf8287539463` залишена незмінною.

| Запуск | Версія | SHA-256 | Holdout | Вердикт | Реліз |
| --- | --- | --- | --- | --- | --- |
| `bdc99fba` | `replay:baseline-naive` | `95cb10cd9663` | `2/10` | `REJECTED` | `BLOCKED` |
| `216ae1c9` | `replay:fixed-v1` (було `8/8`) | `172e94e162e1` | `8/10` (`H-09`, `H-10`) | `REJECTED` | `BLOCKED` |
| `6c96846b` | `replay:hardened` | `c924f990f413` | `10/10` | `ACCEPTED` | `WAITING_HUMAN` |

Дашборд: [`runs/d6611de2edb1-489c9c3e23ca/index.html`](runs/d6611de2edb1-489c9c3e23ca/index.html).

## Межі довіри (обмеження)

Це локальний демонстраційний стенд, не production-пісочниця:
- Виконуваний код запускається в окремому процесі Node з урізаним `env` (`PATH`) і тайм-аутом 3 с, але **без** OS/container ізоляції та мережевого firewall (egress не обмежено на рівні ОС).
- Контрольні файли (`control/`) і `factory.mjs` лежать у тому самому локальному каталозі; для реального CI/CD holdout і захист тестів виносяться в окреме приватне репо / CI-секрет і `CODEOWNERS` / branch protection.
- Збереження стану — in-memory (`Map` + масив); персистентність у БД, конкурентні запити й підпис вебхука (HMAC) винесені за межі WH-01.
- Реліз автоматично не виконується: `ACCEPTED` означає лише успіх перевірок.
