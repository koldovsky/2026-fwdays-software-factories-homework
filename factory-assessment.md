# Самооцінка фабрики · KBD-01

**Клас змін** — зміни логіки консольного конвертера розкладки на синтетичних даних. За [вимогою KBD-01](docs/KBD-01.md) змінюється лише останнє слово. Префікс, пробіли й закінчення рядків мають зберегтися байт у байт.

[Чекліст курсу](https://koldovsky.github.io/2026-crash-course-software-factories/checklist.html) · [Формулювання 35 принципів](checklist.md) · Версія коду фабрики `53ac2ad`. Оцінка **2** означає відмову на контрольній помилці, **1** — часткове покриття, **0** — механізму або підтвердження бракує. Обрані критичні кроки для першого запуску — 1.1, 3.1, 4.1 і 5.3.

## Що саме відхилила фабрика

**Відтворюваний контрольний дефект.** [Тест KBD-01](tests/Factory.WorkflowTests/Kbd01CheckTests.cs#L15-L40) подає фіксовані відповіді [тестової програми](tests/Factory.WorkflowTests/Kbd01Responses.cs) на той самий [перевіряльник](src/Factory.Module.Verification/Features/Kbd01Check.cs). Версії — `kbd-01-public/v1` і `kbd-01-utf8/v1`.

| Вхід | Зміна всього рядка | Зміна останнього слова |
| --- | --- | --- |
| `Ghbdtn` | `Привет` — пройдено | `Привет` — пройдено |
| `Hello Ghbdtn` | `Руддщ Привет` — відмова `PreservePrefix / OutputMismatch` | `Hello Привет` — пройдено |
| Підсумок | Зупинка на другому прикладі | Усі 26 іменованих перевірок пройдено |

**Реальна задача на TypeScript.** У [записі запуску](docs/KBD-01-TypeScript.md#L20-L45) для задачі `01a2ba1f-e503-708c-875b-29ad1df19c89` база — `a2e7679`. Кандидат `bb16467` пройшов команди проєкту й 13 приватних перевірок. Codex повернув його на доопрацювання через початковий BOM у виводі. Вимога неоднозначна для BOM у вхідному префіксі. Виправлений `c91bc47` пройшов перевірки й рев’ю. Окремо в чистій копії пройшли 23 тести та побайтове порівняння 24 різних пар вводу й виводу.

Ці SHA належать окремому репозиторію продукту. Тут є [сценарій запуску](scripts/Invoke-Kbd01.ps1) і запис результатів. Офлайн-тест вище перевіряє реакцію фабрики на відомий дефект. Він не відтворює роботу моделі чи збірку TypeScript. Рішення в панелі під час того запуску прийняла сесія за дорученням власника. Зовнішньої публікації не було.

## 1. Намір

- 1.1 | 2 | Затверджений набір перевірок не можна застосувати до зміненої вимоги — HTTP 400. [Тест заміни тексту й проєкту](tests/Factory.WorkflowTests/FactoryTaskTests.Holdouts.cs#L63-L78). У режимі планування [кожна редакція](tests/Factory.WorkflowTests/FactoryTaskTests.Planning.cs#L60-L106) проходить погодження окремо.
- 1.2 | 1 | Вимогу без критерію відхилено до рев’ю. Без приватного тесту потрібна людина. [Перевірка плану](src/Factory.Module.Verification/Features/PlanCheck.cs#L67-L109) і [приклад C2](tests/Factory.WorkflowTests/FactoryTaskTests.BuildPlan.cs#L46-L64). Наявність критерію ще не гарантує виконуваного тесту.
- 1.3 | 1 | Міграція потребує погодження, а для малої правки можливий низький рівень складності. [Правила ризику](src/Factory.Module.Workflow/Features/Tasks/ClassificationRules.cs#L13-L64). Автоматичної зміни глибини плану залежно від ризику не продемонстровано.

## 2. Контекст

- 2.1 | 1 | Контракт і тести збережено в Git. Перевірку дефекту можна повторити з чистої копії. [Інструкція](README.md#check-the-kbd-01-contract) і [команди запуску](scripts/Invoke-Kbd01.ps1). Для повтору продуктового запуску TypeScript бракує збереженого кандидата в цьому репозиторії.
- 2.2 | 1 | Коротка карта веде до рішень і поточного стану. [AGENTS.md](AGENTS.md) та [передача роботи](docs/handoff.md). [Завдання рев’юеру](src/Factory.Module.Workflow/Features/Tasks/ReviewFlow.cs#L25-L39) обмежує предмет перевірки. Жорсткої межі обсягу прочитаного контексту немає.
- 2.3 | 2 | Після збою між створенням PR і записом у БД відновлено той самий PR і SHA. [Тест перезапуску](tests/Factory.WorkflowTests/FactoryTaskTests.Publishing.cs#L123-L145) вимагає один PR і один звіт. GitHub у тесті замінено локальним стендом.
- 2.4 | 2 | У запиті рев’юера немає «Done.» чи історії спроб автора. Зайву зміну заблоковано. [Тест вмісту stdin і SHA](tests/Factory.WorkflowTests/FactoryTaskTests.Review.cs#L35-L67) та [формування запиту](src/Factory.Module.Workflow/Features/Tasks/ReviewFlow.cs#L25-L39).

## 3. Керування

- 3.1 | 2 | Обидві спроби мають Finished, але контролер прийняв лише другий SHA після Passed. [Тест переходів Failed → Passed](tests/Factory.WorkflowTests/FactoryTaskTests.cs#L59-L91). Перший коміт повернуто на виправлення разом із причиною відмови.
- 3.2 | 2 | Після провалу локальної перевірки список рев’ю порожній. Рев’ю стартує на виправленні. [Тест черговості](tests/Factory.WorkflowTests/FactoryTaskTests.Review.cs#L91-L106) і [відмова до рев’ю для порожніх критеріїв](tests/Factory.WorkflowTests/FactoryTaskTests.Planning.cs#L135-L156). Моделі замінені тестовими процесами.
- 3.3 | 1 | Після ліміту спроб потрібна відповідь, Retry додає одну спробу. Грошової межі немає. [Ескалація й скасування](tests/Factory.WorkflowTests/FactoryTaskTests.cs#L134-L175) та [ручна зупинка й тайм-аут](tests/Factory.WorkflowTests/AgentRunTests.cs#L185-L215).

## 4. Перевірка

- 4.1 | 2 | Зайвий BOM, новий рядок і зміна пробілів дають OutputMismatch при порівнянні байтів. [Перевіряльник KBD-01](src/Factory.Module.Verification/Features/Kbd01Check.cs) та [контрольні зміни](tests/Factory.WorkflowTests/Kbd01CheckTests.cs#L15-L55). Це окремий тест контракту. У запуску TypeScript 24 пари звірили після вердикту.
- 4.2 | 1 | Зміна набору зупиняє перевірку. Приватні дані відсутні в запиті повтору й доказах. [Тест витоку](tests/Factory.WorkflowTests/FactoryTaskTests.Holdouts.cs#L78-L108), [підміна](tests/Factory.WorkflowTests/FactoryTaskTests.Holdouts.cs#L173-L198), [відмова читання в Docker](tests/container-proof.mjs#L108-L125). На Windows процеси працюють під одним користувачем.
- 4.3 | 2 | Дописування у файл доказу після Passed переводить задачу в NeedsReview. [Тест пошкодження](tests/Factory.WorkflowTests/CandidateReviewTests.cs#L206-L234) і [перевірка SHA-256](src/Factory.Module.Verification/Features/CandidateVerifier.cs#L230-L242). [Обробник](src/Factory.Module.Workflow/Features/CandidateCheckedHandler.cs#L19-L42) не приймає недостовірний доказ. Тест моделює пошкодження файлу. Видалення окремо не перевіряли.
- 4.4 | 1 | Рев’ю заблокувало зайвий файл після успішних тестів. Відтворення не обов’язкове. [Стенд із unrequested.txt](tests/Factory.WorkflowTests/FactoryTaskTests.Review.cs#L35-L67). [Інструкція рев’юеру](src/Factory.Module.Workflow/Features/Tasks/ReviewFlow.cs#L25-L39) вимагає файл, проблему й виправлення та забороняє виконувати код.
- 4.5 | 2 | Реалізація з готовими відповідями проходить публічні приклади й провалює holdout. [Тест двох спроб](tests/Factory.WorkflowTests/FactoryTaskTests.Holdouts.cs#L37-L108) фіксує HoldoutFailed → HoldoutsPassed. У [запуску TypeScript](docs/KBD-01-TypeScript.md#L37-L43) додатковим шаром спрацювало рев’ю.
- 4.6 | 1 | Виконавець може запустити CLI на публічних прикладах і бачить причину відмови. [Команди й приклади](docs/KBD-01-TypeScript.md#L59-L78), [зворотний зв’язок після holdout](tests/Factory.WorkflowTests/FactoryTaskTests.Holdouts.cs#L85-L108). На Windows захист приватних файлів на рівні ОС не доведено.
- 4.7 | 1 | ArchUnitNET виявив публічний внутрішній обробник у фабриці. Для CLI окремого правила немає. [Правило видимості](tests/Factory.ArchitectureTests/ModuleVisibilityTests.cs#L10-L32) та [результат контрольної зміни](docs/memory.md#L223).

## 5. Довіра

- 5.1 | 1 | У контейнері агент не отримує GH_TOKEN і не читає сховище приватних тестів. [Перевірка доступу](tests/container-proof.mjs#L108-L125) і [перевірка оточення](tests/container-proof.mjs#L143-L150). Для обробки недовірених даних бракує доведеного обмеження вихідних з’єднань.
- 5.2 | 1 | Linux відмовляє в читанні чужого клону, звітів і налаштувань контролера. [Контрольні звернення](tests/container-proof.mjs#L108-L125) перевіряють також локальний API. Це не підтверджує заборону довільного доступу до інтернету.
- 5.3 | 2 | Після зміни SHA відповідь на старий запит дає HTTP 409. main чекає нового рішення. [Тест публікації](tests/Factory.WorkflowTests/FactoryTaskTests.Publishing.cs#L18-L57) перевіряє точний SHA на локальній заміні GitHub. Розмежування облікових записів автора та власника в реальному GitHub не перевіряли.
- 5.4 | 1 | Зміни CI, залежностей і файлів збірки додають причину для ручного рев’ю. [Перелік шляхів](src/Factory.Module.Workflow/Features/Tasks/ClassificationRules.cs#L24-L31) і [перевірка diff](src/Factory.Module.Workflow/Features/Tasks/ClassificationRules.cs#L96-L115). Окремого правила для Git hooks не виявлено.

## 6. Прозорість

- 6.1 | 1 | Є ID задачі й запуску, час створення, агент, модель, стан, SHA та результат рев’ю. [Поля звіту](src/Factory.Module.Workflow/Contracts/IFactoryTasks.cs#L79-L102). [Тест приватності](tests/Factory.WorkflowTests/FactoryTaskTests.Holdouts.cs#L85-L108) охоплює запит і докази. Повноту часу всіх етапів і очищення всіх логів не доведено.
- 6.2 | 1 | За TaskId можна звірити diff, команду, рев’ю та SHA. Окремого пошуку за ID вимоги бракує. [Тест API панелі](tests/Factory.WorkflowTests/FactoryTaskTests.Panel.cs#L21-L61) і [зв’язок задачі KBD-01 з обома кандидатами](docs/KBD-01-TypeScript.md#L24-L35).
- 6.3 | 1 | Враховано чернетки, невдалі спроби й рев’ю. Без однієї оцінки загальна ціна невідома. [Розрахунок](scripts/Invoke-Kbd01.ps1#L162-L185). [Запуск TypeScript](docs/KBD-01-TypeScript.md#L32-L35) має одну прийняту зміну, але немає ціни Codex. При нулі прийнятих змін вартість одиниці не визначена.
- 6.4 | 1 | Панель показує diff, активність і перевірки. Час роботи та очікування записані окремо. [Тест панелі](tests/Factory.WorkflowTests/FactoryTaskTests.Panel.cs#L21-L61) і [звіт](scripts/Invoke-Kbd01.ps1#L164-L185). Немає обліку відкатів і звірки продуктового запуску із сирим журналом.

## 7. Автономія

- 7.1 | 2 | «Виправити описку» змінило login. Навіть після схвалення моделлю злиття зупинено. [Тест підвищення ризику](tests/Factory.WorkflowTests/FactoryTaskTests.Classification.cs#L76-L95) перевіряє порожню гілку до відповіді людини. [Контролер](src/Factory.Module.Workflow/Features/Tasks/ClassificationRules.cs#L96-L115) враховує і шляхи, і вміст змін.
- 7.2 | 0 | Зовнішнього релізу KBD-01 не було. Немає репетиції відкату після релізу чи призначеного відповідального за моніторинг. Відхилення кандидата до злиття цього не перевіряє.
- 7.3 | 1 | Є повторні прогони після збоїв. Систематичної метрики нестабільності CI немає. [Журнал повторів](docs/memory.md#L621) фіксує 236/238 на Linux і 237/238 на Windows, потім успішні повтори окремих тестів. Причина збоїв невідома.

## 8. Люди

- 8.1 | 0 | Окремого ліміту черги рев’ю не виявлено. [Четверта задача чекає](tests/Factory.WorkflowTests/FactoryTaskTests.Parallel.cs#L13-L32) через ліміт паралельних виконавців. Переповнення черги рішень людини цей тест не перевіряє.
- 8.2 | 0 | Немає зафіксованого пояснення зміни, прогалини в доказах і відкату іншим інженером. Рев’ю Codex не підтверджує передачу знань людині.
- 8.3 | 1 | Власник погоджує приватні перевірки й публікацію. Контролер перевіряє версію та SHA. [Погодження набору](tests/Factory.WorkflowTests/FactoryTaskTests.Holdouts.cs#L173-L198) і [погодження публікації](tests/Factory.WorkflowTests/FactoryTaskTests.Publishing.cs#L18-L57). Відповідальних за вихідний трафік і відкат не зафіксовано.

## 9. Еволюція

- 9.1 | 1 | Є фіксований набір KBD-01 і погодження приватних тестів. Зміни коду перевіряльника не мають окремого погодження. [Тести версій](tests/Factory.WorkflowTests/PinnedCheckTests.cs#L51-L85) і [відхилення першої чернетки](docs/KBD-01-TypeScript.md#L37).
- 9.2 | 2 | Після пропущеної доставки події додали тест, що відтворює зависання на Checks. [Випадок KBD-01 Python](docs/KBD-01-Python.md#L36-L44) і [регресійний тест](tests/Factory.WorkflowTests/FactoryTaskTests.cs#L195-L231). Навіть після підтвердження старим контролером задача завершується з одним запуском і одним звітом.
- 9.3 | 1 | Лише Smoke пропустив би зміну префікса. PreservePrefix відхиляє ту саму програму. [Порівняння двох перевірок](tests/Factory.WorkflowTests/Kbd01CheckTests.cs#L15-L40). Окремого запуску всієї фабрики з вимкненою перевіркою не проводили.
- 9.4 | 2 | Один ICommitCheck приймає робочий SHA і відхиляє зламаний на C#, Python і TypeScript. [Тест із трьома стеками](tests/Factory.WorkflowTests/ProjectCheckTests.cs#L33-L68) перевіряє контракт запуску команд. Для [C# і Python](docs/KBD-01-Python.md#L46-L50) та [TypeScript](docs/KBD-01-TypeScript.md#L43) окремо звірили 24 пари KBD-01.

## Рішення

**Довіряємо фабриці** запускати перевірки на синтетичних даних, повертати невдалий коміт на виправлення й зберігати окремий вердикт для кожного SHA. Для KBD-01 прийнято локальний результат `c91bc47`.

**Людина вирішує**, як трактувати BOM у вхідному префіксі, чи коректні приватні тести, чи можна продовжувати після вичерпання спроб і який SHA дозволено опублікувати. Дозволу на зовнішній реліз цього кандидата немає.

**Наступний експеримент.** Узгодити очікувані байти для вхідного BOM, додати приклад у нову версію контракту й перевірити обидва кандидати в однаковому середовищі. Якщо перший стабільно відхиляється до рев’ю, а виправлений проходить разом з усіма попередніми прикладами, цю перевірку можна передати контролеру.

## Як повторити перевірку

У чистій копії `53ac2ad` на Windows збірка пройшла без попереджень і помилок. Усі 10 тестів `Kbd01CheckTests` і 3 варіанти `ProjectCheckTests.The_same_code_passes_a_working_commit_and_fails_a_broken_one` пройшли. Також пройшли 12 інтеграційних тестів із тимчасовою PostgreSQL та 4 тести видимості модулів. Разом пройшли 29 вибраних тестів. Платні моделі не запускали.

З кореня чистої копії гілки `homework` на версії `53ac2ad` з [.NET 10](global.json) і Git можна відтворити дефект префікса без БД, моделі й репозиторію продукту.

```powershell
dotnet build Factory.slnx
dotnet test tests/Factory.WorkflowTests --no-build --filter FullyQualifiedName~Kbd01CheckTests --logger "console;verbosity=detailed"
```

У виводі тесту `Whole_line_response_passes_smoke_but_fails_prefix_then_correct_responses_pass` мають бути успіх Smoke, відмова на префіксі та 26 правильних відповідей. Тест проходить лише тоді, коли перевіряльник відхиляє дефектний набір і приймає виправлений.

Для перевірки зв’язку з комітом, цілісності доказу та застарілого дозволу потрібні [PowerShell, dotnet-ef і PostgreSQL](README.md#check-migration-ownership). Скрипт створює тимчасову БД. [Тест KBD-01 з рухом гілки](tests/Factory.WorkflowTests/Kbd01CandidateTests.cs#L57-L168) має відхилити B, прийняти C й залишити D без вердикту.

```powershell
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter 'FullyQualifiedName~Kbd01_preserves|FullyQualifiedName~Publication_failure_keeps|FullyQualifiedName~Publishing_keeps_one'
```

Щоб повторити весь вибір із 29 тестів після збірки, додатково потрібні [Node.js і Python](README.md#check-a-projects-own-commands). Виконайте наступні команди замість двох наведених вище запусків тестів.

```powershell
dotnet test tests/Factory.WorkflowTests --no-build --filter "FullyQualifiedName~Kbd01CheckTests|FullyQualifiedName~ProjectCheckTests.The_same_code"
$cases = @(
    'Kbd01_preserves'
    'Publication_failure_keeps'
    'Planning_rejects_uncovered'
    'Review_blocks_a_passing'
    'Review_fallback_is_visible'
    'A_failed_check_goes_back'
    'Holdout_catches_hardcoded'
    'Changed_holdout_pauses'
    'Publishing_keeps_one'
    'Publishing_takes_over'
    'Classification_a_typo'
    'Panel_shows_the_checked'
    'ModuleVisibilityTests'
)
$filter = ($cases | ForEach-Object { "FullyQualifiedName~$_" }) -join '|'
pwsh -NoProfile -File ./tests/Test-Migrations.ps1 -TestFilter $filter
```
