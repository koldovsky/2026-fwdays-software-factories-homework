# Облік вартості: чи вигідна фабрика (принцип 6.3)

Реалізація: G-SR-Consulting PR 72 (`.trust-factory/run-task.sh`, `tests/factory/ledger.mjs`, `.trust-factory/env.json`). PR змінює `.trust-factory/`, тому мав мітку `human-gate`; його злила людина 18.12.2026 (`main` = `128d5c2`).

## Що збирається

Кожна спроба агента має запис `attempt-N.json`. Поле зі значенням `null` означає «невідомо» і ніколи не рахується як 0.

| Поле | Звідки | Джерело |
| --- | --- | --- |
| `gate_seconds` | `run-task.sh check` вимірює сам | measured |
| `model_cost_usd` | `TF_MODEL_COST_USD` під час `check` (наприклад, `total_cost_usd` з `claude -p --output-format json`) або пізніше `run-task.sh cost` | `reported` або `estimated` |
| `review_cost_usd` | `run-task.sh cost <ID> <N> review_cost_usd <usd> <source>` | `reported` або `estimated` |
| `human_minutes` | `run-task.sh cost <ID> <N> human_minutes <min> <source>`: погодження вимоги, рев'ю diff, merge | `reported` або `estimated` |

Кожен запис витрат також потрапляє в `events.jsonl`. Від'ємне або нечислове значення відхиляється (exit 5).

## Як рахується

```
ціна прийнятої зміни = (модель + верифікатор + хвилини людини ÷ 60 × ставка за годину) за всі спроби, включно з невдалими
                       ÷ кількість прийнятих змін (унікальний SHA з ACCEPTED_BY_GATE)
ручна ціна           = cost.manual_change_minutes × cost.human_rate_usd_per_hour / 60
```

`node tests/factory/ledger.mjs --env .trust-factory/env.json <attempt-*.json>` друкує обидві ціни і висновок: `cheaper` або `not cheaper`, у відсотках від ручної ціни. Якщо бракує хоч одного значення, ціна залишається `unknown` з переліком відсутніх полів. Якщо прийнятих змін 0, ціна `undefined`.

## Перевірено

| Перевірка | Результат | Доказ |
| --- | --- | --- |
| Відома сума: 2 + 3 + 5 за 3 спроби, 2 прийняті | `5 per accepted change` | `experiments/logs/06-trace-ledger-secrets-dashboard.txt` |
| 0 прийнятих | `undefined (0 accepted)` | там само |
| Реальна спроба: gate 33 с, модель 0.18 (reported), верифікатор 0.35 (estimated), людина 6 хв | без ставки: `unknown (human_rate_usd_per_hour)` | `experiments/logs/08-cost-per-attempt.txt`, `experiments/records/cost-demo-attempt-1.json` |
| Те саме зі ставкою 50 USD/год і ручною зміною 60 хв | `5.53 per accepted change`, ручна `50`, `cheaper (11.06% of manual)` | там само |

Суми 0.18 і 0.35 у демонстрації введено вручну, щоб показати механізм. Фактичну вартість DS-01 не виміряно: автор працював як субагент Claude Code, і ціну цього виклику окремо не отримано, тому в записах DS-01 вона `null`, а не 0.

## Що порівнювати

1. Задачі одного класу (правка UI-компонента за карткою) за той самий період: з фабрикою і без неї (людина й агент у чаті).
2. Ціну прийнятої зміни, час до злиття, частку відкатів після merge.
3. Ставку й ручну тривалість задає власник у `env.json` → `cost`. Поки вони `null`, висновок «baseline unknown».
