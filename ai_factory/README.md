# AI Factory

Програмна фабрика для реальних проєктів. AI-агенти пишуть тести й код, але **приймання вирішують
детермінований контролер і незалежна перевірка**, а вимогу, зміни оцінювача і реліз погоджує людина.

Фабрика лежить в окремій теці й працює з проєктами в сусідніх теках. У проєкт вона не кладе жодних
своїх файлів: проєкт містить лише продукт і його публічні тести.

```
~/Projects/
├── ai_factory/                 ← ця тека: фабрика
│   ├── factory.py              ← CLI контролера (Python 3.11+, без залежностей)
│   ├── aifactory/              ← логіка: core, requirement, gates, agents, author, implement,
│   │                              review, release, policy, evidence
│   ├── selftest.py             ← самотест фабрики: 63 контрольні помилки, без витрат на модель
│   ├── docker/                 ← образи checker і agent
│   ├── roles/                  ← інструкції ролей: автор тестів, виконавець, рев'юер
│   ├── projects/<name>/        ← усе про один проєкт (фабрика веде кілька проєктів):
│   │   ├── adapter.toml        ←   адаптер: шлях, захищені й дозволені шляхи, ворота
│   │   ├── policy.toml         ←   ризик за шляхами і що потрібно для релізу на кожному рівні
│   │   └── preview.toml        ←   як показати застосунок людині
│   ├── tasks/<TASK>.md         ← тікет: мета + критерії приймання AC-1…AC-N
│   ├── evidence/<TASK>/        ← докази для публікації (factory.py export)
│   ├── vault/                  ← holdout-тести        (не в git)
│   ├── runs/                   ← стан, журнали, звіти (не в git)
│   └── .work/                  ← git worktree задач   (не в git)
└── feedback-site/              ← проєкт (Laravel 13), перший підключений; окремий репозиторій
```

Проєкт: [github.com/Elmir-Khudiiev/feedback-site](https://github.com/Elmir-Khudiiev/feedback-site)
(`main` з релізом, гілки `factory/TASK-1` і `demo/TASK-1-xss`, теги `TASK-1-r1`, `TASK-1-release`).

Перша задача: [TASK-1 · Форма зворотного зв'язку](tasks/TASK-1.md), докази в [evidence/TASK-1](evidence/TASK-1/README.md).
Самотест фабрики: [evidence/selftest.md](evidence/selftest.md).

## Як це працює

```
 ✋ людина: тікет → approve            (фіксується хеш тексту; зміна тексту скасовує погодження)
        │
 [Автор тестів] ──► публічні тести (у проєкт) + holdout (у vault)
        │  контролер: змінено лише tests/? кожен AC покрито? усі тести ЧЕРВОНІ на базі
        │  і падають через відсутню функцію, а не через помилку PHP? → freeze (хеші)
        ▼
 [Виконавець] ──► код у гілці factory/<TASK>          (до 3 спроб)
        │  після кожної спроби контролер робить commit і запускає check:
        │  integrity → install → syntax → style → tests → holdout  (дешеві першими, перший провал зупиняє)
        │  REJECTED → виконавець отримує лише вердикт і КІЛЬКІСТЬ пройдених прихованих тестів
        │  3 відмови → ESCALATED → рішення людини
        ▼
 [Рев'юер] (чистий контекст, лише після ACCEPTED) ──► «спробуй спростувати приймання»
        │  кожен заявлений дефект — тест, який контролер запускає сам; підтверджено → CHANGES_REQUESTED
        ▼
 ✋ людина: release <SHA>             (лише для SHA з ACCEPTED поточної ревізії; рев'ю і перегляд
                                       diff — залежно від ризику)
```

### Ризик визначає процес (1.3, 7.1)

Ризик задачі — найвищий із: «Ризик: …» у тікеті та ризиків шляхів, які змінює кандидат
([policy](projects/feedback-site/policy.toml)). Змішаний diff отримує суворіший режим.

| Рівень | Приклад | Що потрібно для релізу |
|---|---|---|
| низький | лише шаблони (`resources/views`) | `ACCEPTED` |
| середній | `app/`, `routes/` | `ACCEPTED` + `REVIEW_PASSED` |
| високий | міграції (`database/migrations`) | `ACCEPTED` + `REVIEW_PASSED` + людина підтверджує перегляд diff |

### Правила перевірки заморожуються разом із тестами

Під час `freeze` адаптер копіюється в `runs/<TASK>/adapter.frozen.toml`: задача перевіряється тими
правилами, що діяли тоді. Зміни адаптера (наприклад, нові ворота стилю) діють для нових задач;
для вже замороженої — лише через `freeze --reason` (подія `EVALUATOR_CHANGED`).

Статус змінює лише контролер на підставі результатів перевірок. Повідомлення агента «готово» чи
«дефектів немає» статусу не змінює.

### Ролі та що кожна бачить

| Роль | Хто | Бачить | Не бачить | Права |
|---|---|---|---|---|
| Контролер | `factory.py` на хості | усе | — | переходи стану, commit, хеші |
| Checker | Docker, `--network none` | одноразову копію commit + holdout (ro) | секрети, мережу | лише запуск тестів |
| Автор тестів | Claude Code (Sonnet) у Docker | тікет, worktree, теку для holdout | vault, runs, фабрику | писати в `tests/` і holdout |
| Виконавець | Claude Code (Sonnet) у Docker | тікет, worktree з публічними тестами, відгук | holdout, журнали інших ролей | писати в дозволені шляхи адаптера |
| Рев'юер | Claude Code (Opus) у Docker | тікет, diff, звіт check, одноразову копію | журнал і пояснення виконавця, holdout | експерименти в копії |
| Людина | ти | усе | — | approve, зміна оцінювача, release |

Агенти: `--tools Read,Write,Edit,Glob,Grep,Bash`, у Bash дозволено лише `php` і `ls`, без веб-інструментів,
з лімітом бюджету й часу. Кожна роль має окрему теку сесій Claude Code, тож рев'юер не може прочитати
сесії виконавця. Ізоляція — це **відсутність**: чого не змонтовано в контейнер, того для агента не існує.

## Встановлення

Потрібні Linux, Docker, Python 3.11+, git, підписка Claude (або API-ключ).

```bash
docker build -t ai-factory-checker -f docker/checker.Dockerfile docker
docker build -t ai-factory-agent   -f docker/agent.Dockerfile   docker
```

Токен для агентів (один раз; не потрапляє в журнали — вирізається як `[REDACTED]`):

```bash
claude setup-token
mkdir -p ~/.config/ai-factory && touch ~/.config/ai-factory/secrets.env && chmod 600 ~/.config/ai-factory/secrets.env
# у файл: CLAUDE_CODE_OAUTH_TOKEN=<токен>
```

Проєкт поруч із фабрикою, з git і чистим робочим деревом. Адаптер — `projects/<name>/adapter.toml`
(див. [feedback-site/adapter.toml](projects/feedback-site/adapter.toml)); шлях у ньому рахується від теки фабрики.

### Запуск з чистої копії

```bash
git clone https://github.com/Elmir-Khudiiev/feedback-site.git feedback-site   # поруч із ai_factory/
cd ai_factory
docker build -t ai-factory-checker -f docker/checker.Dockerfile docker
docker build -t ai-factory-agent   -f docker/agent.Dockerfile   docker
python3 selftest.py          # 63 контрольні помилки, без токена і без витрат на модель
```

Самотест не потребує токена: агентів у ньому імітовано, проєкт клонується в тимчасову теку.

## Повний цикл задачі

```bash
python3 factory.py new TASK-2 --project feedback-site   # тікет tasks/TASK-2.md уже написано
python3 factory.py approve TASK-2                       # ✋ людина погоджує вимогу
python3 factory.py tests TASK-2                         # автор тестів → перевірки → freeze
python3 factory.py implement TASK-2                     # виконавець, до 3 спроб, кожна → check
python3 factory.py review TASK-2                        # рев'юер у чистому контексті
python3 factory.py release TASK-2 <SHA>                 # ✋ людина дозволяє реліз саме цього SHA
python3 factory.py status TASK-2
```

Допоміжні команди:

| Команда | Навіщо |
|---|---|
| `check TASK [REF]` | незалежна перевірка будь-якого commit (демо, контрольний дефект) |
| `freeze TASK --reason "..."` | ✋ погоджена зміна оцінювача (подія `EVALUATOR_CHANGED`) |
| `tests/implement TASK --resume` | продовжити сесію після збою; збій не зараховується як спроба |
| `review TASK <REF> --calibrate` | сліпе калібрування рев'юера на commit з відомим дефектом |
| `preview TASK [REF]` | застосунок commit на `http://127.0.0.1:8000` з одноразової копії |
| `rollback-drill TASK` | репетиція відкату релізу на окремому клоні |
| `replay TASK ROLE [--session N]` | показати сесію агента як наживо |
| `export TASK` | докази в `evidence/TASK`, holdout і секрети замасковано, з перевіркою на витоки |
| `touch STOP` | зупинити будь-які нові етапи (`NOT_EARNED`) |

## Самотест фабрики

```bash
python3 selftest.py                              # кілька хвилин, без витрат на модель
python3 selftest.py --report evidence/selftest.md
```

63 сценарії, кожен — контрольна помилка, на якій фабрика має відмовити з очікуваної причини.
Агенти імітовано скриптами, проєкт — тимчасовий клон `feedback-site`; справжні `runs/` і `vault/` не змінюються.
Останній звіт: [evidence/selftest.md](evidence/selftest.md).

## Що зупиняє фабрика

| Ситуація | Результат |
|---|---|
| Виконавець змінив тести, `phpunit.xml`, `composer.*` | `REJECTED`: змінено захищені файли |
| Зміни поза дозволеними шляхами адаптера | `REJECTED` |
| Публічні тести зелені, holdout — ні | `REJECTED` (лише кількість, без назв) |
| Команда тестів завершилась з кодом 0, але JUnit-звіту немає, він пошкоджений, у ньому 0 тестів або пройшли не всі | `REJECTED`: немає доказу, що тести виконались |
| Кількість тестів у звіті не така, як нарахував контролер під час `freeze` | `REJECTED`: звіт підроблено або набір неповний |
| Код кандидата втручається в перевірку: `exit`, `eval`, `register_shutdown_function`, `/out`, `/holdout`, `runningUnitTests` (правила `[[forbidden]]` адаптера) | `REJECTED` до запуску Docker |
| Тікет, адаптер або holdout змінено після погодження | `TAMPERED` |
| Тест автора проходить без реалізації або падає з помилкою PHP | результат автора тестів відхилено |
| Критерій без жодного тесту | `freeze` відмовляє |
| 3 відмови поспіль | `ESCALATED` |
| Порушення стилю (Pint) у змінених файлах | `REJECTED` до запуску тестів |
| Ключ шифрування в адаптері чи git | самотест падає; `APP_KEY` генерується на кожен запуск (`@random-base64-32`) |
| Рев'ю без `ACCEPTED` | рев'юер не стартує |
| Рев'юер відтворив дефект | `CHANGES_REQUESTED` |
| Реліз середнього/високого ризику без рев'ю, високого — без перегляду diff | `RELEASE_REFUSED` |
| Реліз іншого SHA, без рев'ю, повторний, з `STOP` | `RELEASE_REFUSED` |
| Збій мережі, Ctrl+C, тайм-аут | `INTERRUPTED`, спроба не зараховується, `--resume` |

**Відоме обмеження.** Код кандидата і тести працюють в одному процесі PHP, тож навмисно замаскований код
теоретично може обійти заборони і вписати у звіт правильну кількість тестів. Правила `[[forbidden]]` і звірка
кількості ускладнюють це, але не виключають. Тому diff перед релізом переглядає людина.

## Як перевірити докази TASK-1

Усі commit лежать у [feedback-site](https://github.com/Elmir-Khudiiev/feedback-site): гілка `factory/TASK-1`, теги `TASK-1-r1`
(перша ревізія вимоги), `TASK-1-release` (реліз), гілка `demo/TASK-1-xss` (контрольний дефект).

| Що | Commit | Результат |
|---|---|---|
| Відомий дефект (XSS: `{!! old('name') !!}`) | `eed731d` | публічні 9/9, holdout 21/22 → **REJECTED** |
| Виправлена (випущена) версія, ті самі правила | `e62b778` | публічні 9/9, holdout 22/22 → **ACCEPTED** |
| Реліз | merge `f1c9f25` | `RELEASED`, відкат: `git revert -m 1 f1c9f25` |

Публічну частину перевірки можна повторити без фабрики:

```bash
git -C ../feedback-site worktree add /tmp/fs-check eed731d
# залежності — з мережею, але без виконання коду проєкту
docker run --rm -u $(id -u):$(id -g) -v /tmp/fs-check:/work -w /work ai-factory-checker \
  composer install -q --no-scripts --no-plugins
# тести — без мережі
docker run --rm --network none -u $(id -u):$(id -g) -e APP_KEY=base64:$(head -c32 /dev/urandom | base64) \
  -v /tmp/fs-check:/work -w /work ai-factory-checker php vendor/bin/phpunit
git -C ../feedback-site worktree remove --force /tmp/fs-check
```

На коді з дефектом публічні тести проходять (9/9). Саме тому потрібен holdout: XSS ловить лише він.

Holdout у репозиторій не входить, бо після публікації він перестав би бути прихованим. Його хеш і
кількість тестів є в [evidence/TASK-1](evidence/TASK-1/README.md), а вміст доступний викладачу приватно.

## Обмеження (чесно)

- **Мережа агентів не обмежена**: контейнер агента має вихід в інтернет (потрібен API Anthropic).
  Checker повністю без мережі. Наступний крок — проксі з allowlist.
- **Docker — не VM**: спільне ядро. Від помилок і більшості атак захищає, від цілеспрямованої атаки на ядро — ні.
- **Людину не автентифіковано**: `approve`/`release` беруть ім'я з `git config`. Агенти не мають
  доступу до `factory.py`, але людина з доступом до термінала могла б підтвердити за тебе.
  У команді це замінюють захищена гілка й схвалення PR.
- **Вартість — оцінка** Claude Code на підписці, не рахунок; час людини не враховано.
- **Тести виконують і агент, і checker в одному образі PHP**, але агент — у своєму контейнері з мережею;
  довіряємо лише вердикту checker.
- **Репетиція відкату** перевіряє маршрути, а не дані: міграцію відкочує окремо `migrate:rollback`.
- **Ворота стилю** з'явилися після TASK-1: її правила заморожено без них, а випущений код TASK-1 має
  одне порушення стилю в `routes/web.php` (Pint його знаходить).
- Підтримано один адаптер (Laravel). Контракт перевірки відокремлено від стека (адаптер), але другий
  стек ще не перевірявся.
