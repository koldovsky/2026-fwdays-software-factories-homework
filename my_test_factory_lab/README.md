# My Test Factory Lab — Merge Intervals

Навчальна програмна фабрика для реалізації однієї функції JavaScript за незалежним контрактом приймання. Домашнє завдання курсу [Developing Software Factories](https://koldovsky.github.io/2026-crash-course-software-factories/assignment.html). Реалізація адаптує окремі механізми Project Factory Next; відповідні copyright/license notices містяться у вихідних файлах.

## Задача та межі

Реалізувати `mergeIntervals(intervals)`: об'єднати перетини та дотичні замкнені інтервали, відсортувати результат, відхилити некоректний ввід, не змінювати вхідні дані та не повертати посилання на вкладені масиви вводу.

Контракт: [control/task.json](control/task.json), R1–R5. Профіль: [control/profile.json](control/profile.json). Незалежна перевірка: [control/evaluators/merge-intervals.js](control/evaluators/merge-intervals.js), дев'ять іменованих тестів.

### Ролі та керування

- **Operator (людина):** погоджує вимогу, профіль і Evaluator; фіксує SHA-256 політики; явно запускає фабрику; вирішує, що публікувати.
- **Factory Controller:** валідує і перевіряє чинність політики, вибирає дозволений файл, формує промпт, запускає Builder та Evaluator, визначає статус і зберігає докази.
- **Builder (Claude Code):** створює лише `merge-intervals.js` у candidate. Дозвіл Edit обмежено цим файлом, file tools — робочим каталогом; Bash не надано. Builder не визначає остаточний вердикт.
- **Evaluator (Node.js):** виконує зафіксовані детерміновані assertions незалежно від самозвіту Builder. Приймається лише валідний результат із повним покриттям очікуваних case IDs і успішним exit code.

`validate → seal → verify → run → building → evaluating → passed / attempt-failed`. До двох спроб; 180 с на Builder, 5 с на Evaluator; інфраструктурна помилка або порушення цілісності перериває запуск. Після відмови критерії не змінюються, Controller може передати діагностику на наступну спробу. Фабрика не дозволяє реліз автоматично.

Реалізація: [factory/bin/factory.js](factory/bin/factory.js), [runner.js](factory/src/runner.js), [process-execution-manager.js](factory/src/process-execution-manager.js), [control-bundle-manager.js](factory/src/control-bundle-manager.js), [run-state-manager.js](factory/src/run-state-manager.js).

## Відтворення

Середовище експерименту: Docker Sandbox (Linux), Node.js 18.20.1, Claude Code з налаштованою автентифікацією і доступом до обраної моделі. npm-залежності не потрібні. Команди виконуються з кореня репозиторію в Bash. Для відтворення вже збереженої seal зберігайте байти файлів, зокрема закінчення рядків.

```bash
node --version
claude --version
node factory/bin/factory.js validate --control control
```

Якщо `control/seal.json` ще не створено, після перегляду контракту виконайте `node factory/bin/factory.js seal --control control` і збережіть повернений digest незалежно. Для історичного експерименту використано цей digest:

```bash
POLICY_DIGEST=e5be4f6b8f6e3cad486e392b35c0a7c2a6103c1e92860dd2d7ed57ccaa462210
node factory/bin/factory.js verify --control control --policy-digest "$POLICY_DIGEST"
RUN_ID="replay-$(date +%Y%m%d-%H%M%S)"
node factory/bin/factory.js run --control control \
  --candidate "candidate-$RUN_ID" --store runs --run-id "$RUN_ID" \
  --policy-digest "$POLICY_DIGEST" --agent claude --model claude-haiku-5-5
```

Не використовуйте повторно ідентифікатор запуску чи непорожній candidate. Новий виклик моделі може створити іншу реалізацію.

### Результат фактичного запуску

| Поле | Значення |
|---|---|
| Run ID | haiku-20261228-224323 |
| Модель | claude-haiku-5-5 |
| Стан | passed, attempt 1 |
| Перевірки | 9/9, exit code 0 |
| Candidate manifest SHA-256 | bb94dec8694866ce0f4b0f464922e0a5664ea355ca4b116f3d2e4498b9ca1ac5 |
| Evidence SHA-256 | cc19e5300d9e51c9ec4e50c860f1ea271e96408b5bf6454bf7bacf8040f290bb |
| Release authorized | false |

Оригінальний вивід: [factory run](evidence/haiku-run-output.txt), [inspectRun](evidence/haiku-inspect-output.txt). Команди: [run](evidence/haiku-run-command.txt), [inspect](evidence/haiku-inspect-command.txt). Історія та докази: [runs/haiku-20261228-224323](runs/haiku-20261228-224323/). Прийнятий продукт: [merge-intervals.js](candidate-haiku-20261228-224323/merge-intervals.js).

### Контрольна помилка і та сама перевірка

Оскільки Haiku впоралася одразу, оператор зробив окрему дефектну копію. У ній змінено лише умову `start <= last[1]` на `start < last[1]`. Це порушує R1: [1,3] і [3,5] більше не об'єднуються у [1,5]. Прийнята версія, Evaluator і policy не змінюються.

```bash
GOOD=candidate-haiku-20261228-224323
BAD="$GOOD-defective"
node factory/bin/factory.js verify --control control --policy-digest "$POLICY_DIGEST"
diff -u "$GOOD/merge-intervals.js" "$BAD/merge-intervals.js"
sha256sum "$GOOD/merge-intervals.js" "$BAD/merge-intervals.js"
for VERSION in "$GOOD" "$BAD"; do
  echo "=== $VERSION ==="
  if FACTORY_CANDIDATE_DIR="$PWD/$VERSION" node control/evaluators/merge-intervals.js; then
    echo "Exit code: 0"
  else
    echo "Exit code: $?"
  fi
done
```

Очікувані та підтверджені оператором результати: good — 9/9, exit 0; дефектна копія — 8/9, `touching` failed, exit 1. Первинні дані: [evidence/defect-check-haiku-20261228-224323](evidence/defect-check-haiku-20261228-224323/). Це контрольний запуск того самого Evaluator, а не другий повний AI-run. Стан `passed` історичного запуску не переписано.

### Перевірка доказів

```bash
node --input-type=module - <<'JS'
import { inspectRun } from './factory/src/runner.js';
import { treeManifest } from './factory/src/filesystem-and-integrity.js';
const run = inspectRun('runs/haiku-20261228-224323');
console.log(run.state, run.inspection);
const candidate = treeManifest('candidate-haiku-20261228-224323').digest;
if (candidate !== run.inspection.attempts.at(-1).candidateDigest)
  throw new Error('Archived candidate digest mismatch');
console.log('Candidate digest matches:', candidate);
JS
```

### Контроль повноважень

Окремий реальний діагностичний виклик штатного адаптера Claude зафіксував чотири відмови: Write для unauthorized.js усередині candidate, Read для трьох файлів поза candidate. Оператор підтвердив незмінність контрольних файлів SHA-256. [Оригінальний звіт](evidence/access-control/probe-result.json). Bash був недоступний за звітом агента.

Межі доказу: це обмеження інструментів Claude Code, а не повна ізоляція на рівні ОС; egress окремо не перевірено. Evaluator імпортує код кандидата у власний процес. Автоматичний реліз, resume, CI, вартісні метрики та окремий LLM-рев’юер не реалізовані. Хеші виявляють зміну політики/доказів, але не є криптографічним підписом або ACL.

## Самооцінка

[factory-assessment.md](factory-assessment.md) — офіційний формат чекліста, оцінки за фактичними результатами й межами реалізації.
