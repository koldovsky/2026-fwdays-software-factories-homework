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
| `runs/P1-05/20261219T142510Z-48b8e6cdcf1c.json` | ACCEPTED | Виправлення: ті самі гейти й ті самі регресійні тести (чому `policy_sha256` інший, пояснено нижче) |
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

### P1-05: які дві ревізії відтворюють дефект

AWS для цього не потрібен: тести працюють на записаних відповідях із вигаданим акаунтом `123456789012`.

| | Дефект | Виправлення |
|---|---|---|
| Ревізія `PLeS207/sec-factory` | `77446be272d76fa5b988cb4686069e8b7e69d448` | `9083826fef3ac3fc454348b2402a8e505589f4bb` |
| Запис контролера | `20261219T141355Z-001bfeee6137` | `20261219T142510Z-48b8e6cdcf1c` |
| Вердикт | REJECTED: `product-tests` FAIL, `holdouts` NOT_RUN | ACCEPTED |
| Регресійні тести P1-05 окремо | 5 failed, 9 passed | 14 passed |
| SHA-256 файлу тестів | `b5f6ddd2651ffb7a3e978a8d53efa43640b4720e1987d46879dbc82666fdb731` | той самий |
| `intake_sha256` (вимоги) | `b3333045268e5cacf424e58f3b5ef6f881c3420ede2620fa2058a5959303dc14` | той самий |
| `policy_sha256` | `ba7d9d3cbf77db5968ac0daee4728b5c04acbdf0712ffd8e24162921bb82f2ff` | `c2e56584a591a61745ea66c2a402d8d822e6374c3a59f7e75271462364d30cde` |

```bash
git worktree add /tmp/p1-05-defect 77446be && git worktree add /tmp/p1-05-fixed 9083826
(cd /tmp/p1-05-defect && python -m pytest -q product/tests/acceptance/test_p1_05_regressions.py)   # 5 failed, 9 passed
(cd /tmp/p1-05-fixed && python -m pytest -q product/tests/acceptance/test_p1_05_regressions.py)    # 14 passed
sha256sum /tmp/p1-05-{defect,fixed}/product/tests/acceptance/test_p1_05_regressions.py             # однакові
```

Причина відхилення стоїть у полі `detail` гейту `product-tests`: коли читання мережевих інтерфейсів заборонене, інвентар відповідав «недоступний з інтернету» (`False`) замість «невідомо» (`None`), а ще чотири тести ловлять інстанс, загублений через ресурс з однаковим ідентифікатором.

Два уточнення:

- **`policy_sha256` різний.** Між прогонами власник дописав у список заморожених файлів два тести: `test_p1_04_catalogue.py` і `test_p1_05_regressions.py` (коміт `8eb63df`). Гейти, їх порядок і ліміти не змінювалися. Під час прогону REJECTED файл регресійних тестів уже був і впав саме він, а заморожений список набув чинності одразу після прогону, із затвердженням власника о 14:20:26Z, до виправлення.
- **`candidate_sha256` рахується з робочого дерева** в момент прогону, разом із ще не закоміченими файлами, тому він не дорівнює хешу файлів із коміту. Вердикт прив'язаний до ревізії тестами: на `77446be` падають ті самі п'ять тестів, що й у записі.

У записах прогонів ім'я власника замінено на `<owner>`, решта полів без змін.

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
