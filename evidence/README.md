# Evidence · sec-factory

Копія фабрики й доказів із приватного репозиторію `PLeS207/sec-factory` (стан на тег `v0.1.0`, коміт `788512e`). Код продукту (`product/`), приховані еталони (`control/holdouts/`) і звіти з реальними даними сюди не входять.

## Що тут

| Шлях | Що це |
|---|---|
| `factory/run.py` | Контролер: `approve-intent`, `check --task <id>`, `status`, `stop`/`resume` (kill switch) |
| `factory/hook.py` | Хук Claude Code: що агенту заборонено читати, шукати й писати |
| `factory/gates/trace.py`, `factory/gates/holdouts.py` | Гейт трасування вимог; живий holdout-скан (тільки read-only роль, тільки власник) |
| `factory/tests/` | 58 тестів фабрики, у т. ч. тести «вимкнений механізм» |
| `control/policy.json` | Гейти, заморожені файли, ліміти, захищене дерево |
| `control/intake/PROJECT.md` | 36 вимог із критеріями приймання |
| `control/approvals/intent.json` | Підпис власника (хеші intake, політики, захищеного дерева) |
| `control/gitleaks.toml` | Конфігурація секрет-сканера |
| `docs/tasks/` | Задачі: вимоги, критерії, приймальні тести |
| `runs/` | Записи прогонів контролера (див. нижче) |
| `git-log.txt` | Хронологія комітів із SHA |

## Ключові записи прогонів

| Запис | Вердикт | Що показує |
|---|---|---|
| `runs/P1-05/20261219T141355Z-001bfeee6137.json` | REJECTED | Дефект: `product-tests` FAIL, дорожчий `holdouts` не запускався |
| `runs/P1-05/20261219T142510Z-48b8e6cdcf1c.json` | ACCEPTED | Виправлення за тими самими правилами |
| `runs/P2-01/20261220T184544Z-659e9098b001.json` | ACCEPTED (хибно) | Дефект фабрики: задача без коду прийнята; закрито гейтом `task-acceptance` |
| `runs/P1-16/20261221T121148Z-eddda0b36f18.json` | NOT_EARNED | Немає живого скану для цього кандидата |
| `runs/P1-16/20261221T123639Z-eddda0b36f18.json` | ACCEPTED | Той самий кандидат після скану read-only роллю: holdouts 3/3, negative clean, canaries 0 |

## Як повторити перевірку

Потрібен доступ до приватного репозиторію (запрошення).

```bash
git clone git@github.com:PLeS207/sec-factory.git && cd sec-factory
python3 -m venv .venv && .venv/bin/pip install -e 'product[test]' pytest-xdist && .venv/bin/playwright install chromium
python3 -m unittest discover -s factory/tests            # тести фабрики (58)
python3 factory/run.py check --task P1-05                 # усі гейти; ACCEPTED на поточному кандидаті
python3 factory/run.py status                             # історія прогонів і вердиктів
```

Дефект P1-05 відтворюється так: заморожені регресійні тести `product/tests/acceptance/test_p1_05_regressions.py` (коміти `8eb63df`, `77446be`) проти коду до виправлення дають `product-tests` FAIL → REJECTED; запис — `runs/P1-05/20261219T141355Z-001bfeee6137.json`.

Живий holdout-скан потребує AWS-акаунта лабораторії та ролі `sec-audit-readonly`, тому його повторює лише власник: `python3 factory/gates/holdouts.py scan --profile sec-audit-ro`, потім `python3 factory/run.py check --task <id>`.

## Обмеження, механізм, відповідальний

| Обмеження | Механізм | Відповідальний |
|---|---|---|
| Вимоги затверджує людина | `approve-intent` (TTY, y/N), гейт `intent-approved` | Власник |
| Агент не змінює еталон і контроль | `hook.py`, `frozen_globs`, гейт `integrity` | Контролер; зміни — власник через `owner/*` |
| Агент не бачить holdout | `hook.py` (read/grep заборонені), еталон поза доступом агента | Контролер |
| Кожна задача доводиться власними тестами | гейт `task-acceptance` | Контролер |
| Ліміт спроб | `max_attempts 2`, скидає лише `approve-intent` | Контролер / власник |
| Ручна зупинка | `factory/run.py stop` (файл STOP, хук блокує всі дії) | Власник |
| Живий доступ до AWS тільки на читання | `holdouts.py` перевіряє роль; в агента немає ключів | Власник |
| Немає секретів у коді | гейт `secrets` (gitleaks) | Контролер |
| Реліз | `release: WAIT_FOR_HUMAN`, тег ставить власник | Власник |
