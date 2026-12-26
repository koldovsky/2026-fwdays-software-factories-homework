# Trust Factory · домашнє завдання Serhii Rozum

**Фабрика:** Trust Factory, власний фреймворк за принципами Lauren Tan (pstack): агенту довіряють через середовище (типи, лінти, ratchet, verification skill, окремий верифікатор), а з курсу додано межі довіри: перевірки з базової гілки, вердикт на конкретний SHA, ліміти й облік. Репозиторій `eresemai/trust-factory` (приватний), версія `acfbfde`.

**Проєкт:** реальний brownfield-проєкт: робочий сайт serhiirozum.com (G-SR Consulting; React 19, Vite, Tailwind, Vercel; UA/DE/EN), що існував до фабрики і має живих відвідувачів. Фабрику вбудовано в наявний код без переписування. Репозиторій `eresemai/G-SR-Consulting` (приватний). Сценарій **DS-01**: форма `/contact` доступна за WCAG 2.2 AA на ширинах 360, 768 і 1280 px.

Репозиторії приватні, тому тут зібрано копії політики, логи, записи спроб, скриншоти й відео. Доступ до репозиторіїв для викладача надається за запитом.

## Головне

| Що | SHA | Результат | Доказ |
| --- | --- | --- | --- |
| Відомий дефект (main до виправлення) | `7d80414` | `DS-01: FAIL 0/3`, `tf-gate: FAIL check:design`, holdout 0/15 | [ds-01/evidence/run1-7d80414-gate.log](ds-01/evidence/run1-7d80414-gate.log) |
| Виправлення агента, спроба 1 з 2 | `1e38ca0` | `DS-01: PASS 3/3`, `tf-gate: PASS`, holdout 15/15 | [ds-01/evidence/run2-1e38ca0-gate.log](ds-01/evidence/run2-1e38ca0-gate.log) |
| Незалежний верифікатор | `1e38ca0` | `tf-verify: PASS`, 26/26 кроків сайту | [ds-01/verifier/tf-verify-comment.md](ds-01/verifier/tf-verify-comment.md) |
| Повтор на свіжому клоні: дефект повернуто відкатом | `67ae8e8` | `REJECTED … DS-01: FAIL 0/3` | [experiments/logs/02-defect-rejected-fix-accepted.txt](experiments/logs/02-defect-rejected-fix-accepted.txt) |
| Ті самі правила, виправлення повернуто | `a92fcb7` | `ACCEPTED_BY_GATE … DS-01: PASS 3/3` | там само, [experiments/records/](experiments/records/) |
| Прихований дефект (підписи поміняно місцями) | `cbb6b4f` | gate PASS, holdout 15/15, **верифікатор FAIL** | [experiments/verifier-swap/report.md](experiments/verifier-swap/report.md) |

## Матеріали

| Файл | Що в ньому |
| --- | --- |
| [EVIDENCE.md](EVIDENCE.md) | Усі ключові результати одним екраном: SHA, статус, код виходу |
| [ds-01/task-card.md](ds-01/task-card.md) | Картка задачі DS-01 за шаблоном курсу (`task-template.md`), включно з тим, як рахується одна прийнята зміна |
| [ds-01/proof-pack.md](ds-01/proof-pack.md) | Пакет доказів за шаблоном курсу (`proof-pack.md`) з висновком незалежного рев'юера |
| [ds-01/review/review-clean-context.md](ds-01/review/review-clean-context.md) | Повний звіт рев'юера в чистому контексті, скриншоти К1–К4 |
| [docs/holdout.md](docs/holdout.md) | Що таке holdout у фабриці: паспорт (sha256, 15 кейсів, де лежить, хто має доступ), результати 0/15 і 15/15, перевірка доступу. Без вмісту кейсів |
| [docs/factory-structure.md](docs/factory-structure.md) | Структура фреймворку і сайту, фрагменти коду gate, land і контролера |
| [docs/csv-01-experiments.md](docs/csv-01-experiments.md) | Експерименти з README стенду CSV-01: STOP, `broken.mjs` проти `fixed.mjs`, власний кейс у новій серії |
| [docs/pfn-vs-lauren.md](docs/pfn-vs-lauren.md) | Порівняння Project Factory Next і підходу Lauren Tan: що сходиться, у чому розбіжності, що взяли з курсу, що від Lauren, що відкладаємо |
| [docs/experiments.md](docs/experiments.md) | 25 практичних перевірок з курсу: команда, очікування, результат, лог, таймкод у відео |
| [docs/cost-accounting.md](docs/cost-accounting.md) | Облік вартості: що збирається на кожну спробу і як порівняти фабрику з ручною роботою |
| [ds-01/](ds-01/README.md) | Сценарій DS-01: картка задачі, політика, логи, патч агента, вердикт верифікатора, негативні контрольні |
| [experiments/](experiments/) | Логи терміналу, записи спроб, журнал подій, звіт верифікатора про прихований дефект |
| [media/](media/) | Відео й скриншоти |
| [docs/after-submission.md](docs/after-submission.md) | **Додано 26.12:** що з'явилося після здачі, шість піднятих оцінок, обмеження |
| [docs/verifier-exam.md](docs/verifier-exam.md) | **Додано 26.12:** іспит для верифікатора на 8 минулих PR |
| [docs/rollback-drill.md](docs/rollback-drill.md) | **Додано 26.12:** репетиція відкату на сайті з хронологією |
| [evidence-2026-12-26/](evidence-2026-12-26/) | **Додано 26.12:** логи перезапуску тестів, моделі TLA+, пісочниці, ratchet і метрик |

## Відео

Термінальні фрагменти — справжні сесії bash на свіжому клоні сайту (`main` = `128d5c2`): команди набираються посимвольно, після кожної видно код виходу. Сесії записано `script -T`, відтворено в терміналі xterm.js і знято з екрана.

- [media/trust-factory-demo.mp4](media/trust-factory-demo.mp4) (2:47, «В1», головне відео ДЗ): 0:00 проєкт (brownfield) · 0:07 картка задачі · 0:18 відомий дефект · 0:25 термінал: відмова `67ae8e8`, приймання `a92fcb7` · 1:22 робочий результат `1e38ca0` · 1:30 прихований дефект і верифікатор · 1:39 термінал: `tf-verify: FAIL` на `cbb6b4f` · 2:00 термінал: перевірки входу (1.1–1.3, 8.1, STOP) · 2:37 підсумок.
- [media/trust-factory-terminal-runs.mp4](media/trust-factory-terminal-runs.mp4) (10:50, «В2», усі серії): 0:00 перевірки входу · 1:10 дефект відхилено, виправлення прийнято · 2:17 захищений тест, змішаний diff, цикл імпортів · 3:50 прихований дефект · 4:50 вердикт верифікатора · 5:11 трасування SHA, ціна, секрети, дашборд · 6:51 пісочниця, holdout, нестабільність · 8:16 облік вартості · 9:33 стенд CSV-01.
- Кадри терміналу: [media/](media/) (`01-…png` … `09-…png`, `dashboard.png`).

## Як повторити

Потрібні доступ до `eresemai/G-SR-Consulting`, Node.js 22, Bun, Chromium (Playwright).

```bash
git clone https://github.com/eresemai/G-SR-Consulting.git site && cd site
# відмова на відомому дефекті і приймання виправлення за тими самими правилами
bash .trust-factory/run-task.sh prepare DS-01          # worktree ../site-DS-01-a1-*, гілка agent/DS-01-a1-*
cd ../site-DS-01-a1-*
git revert --no-edit -m 1 eb723c1                       # повертає дефект
bash ../site/.trust-factory/run-task.sh check DS-01 .   # REJECTED, DS-01: FAIL 0/3, exit 1
git revert --no-edit HEAD                               # повертає виправлення
bash ../site/.trust-factory/run-task.sh check DS-01 .   # ACCEPTED_BY_GATE, DS-01: PASS 3/3, exit 0
bash ../site/.trust-factory/run-task.sh trace DS-01     # LINKED: вимога -> спроба -> звіт (вердикт не перевірено)
TF_PR=<номер PR> bash ../site/.trust-factory/run-task.sh trace DS-01   # плюс SHA вердикту верифікатора з PR
```

Записи спроб з'являються в `../tf-runs/DS-01/`. Інші команди наведено в [docs/experiments.md](docs/experiments.md) і логах.

## Межі

- Злиття, зміни політики й перевірок, деплой (Vercel Promote) робить людина. Самозлиття (рівень L2) вмикається лише після 59 перевірок поспіль без хибного PASS.
- Автор DS-01 працював без ізоляції ОС; пісочницю показано окремо. Верифікатор поки працює без пісочниці.
- Фактичну вартість моделі для DS-01 не виміряно (`null`). Збір вартості на спробу додано в PR 72 сайту (злито); демонстрація: `experiments/logs/08-cost-per-attempt.txt`.
- Вміст прихованого holdout не публікується, лише кількість пройдених кейсів.
- Код Project Factory Next і дашборда не копіювався, узято лише ідеї з посиланням на джерело.
- Оновлення 26.12: пісочницю для коду PR увімкнено в обох репозиторіях; актуальні обмеження в [docs/after-submission.md](docs/after-submission.md).
