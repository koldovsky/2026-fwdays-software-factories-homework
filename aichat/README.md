# AiChat · FILES-01

У вкладці «Файли» модератор може знайти найбільше або найменше вкладення після пошуку й вибору автора. За замовчуванням список починається з найновішого файла. [Відео, 72 с](demo.mp4) показує роботу в AiChat на синтетичних даних. Для повторення перевірок потрібен лише цей публічний модуль.

## Як повторити

Потрібні Git, Node.js 22.18+ або 24, npm та Docker із Linux-контейнерами. Запускайте з нової порожньої теки. Перевірено на Windows із Node 22.23.2. Для навчального запуску використано [Project Factory Next](https://github.com/koldovsky/project-factory-next/tree/d4a41e2c70db4ed397bd08b2271d56ede7ffb1f2) з [ліцензією PolyForm Noncommercial](https://github.com/koldovsky/project-factory-next/blob/d4a41e2c70db4ed397bd08b2271d56ede7ffb1f2/LICENSE).

```sh
git clone -b homework https://github.com/ohalushchak/2026-fwdays-software-factories-homework.git submission
git clone https://github.com/koldovsky/project-factory-next.git engine
git -C engine checkout d4a41e2c70db4ed397bd08b2271d56ede7ffb1f2
npm --prefix engine ci --ignore-scripts
docker pull node@sha256:deb5d6677935319519001805859a80efb24b45a7e9e291f574809f3b938eba6f
node submission/aichat/probe.mjs
node submission/aichat/run.mjs broken
node submission/aichat/run.mjs fixed
node submission/aichat/verify.mjs
```

У першому прогоні очікуйте FAILED та дві конкретні помилки. У другому очікуйте PASSED. Обгортка run.mjs перевіряє код виходу PFN (1 і 0 відповідно) та повторно читає докази через inspect. Сама обгортка повертає 0, якщо прогноз підтвердився. Щоб зупинити наступний запуск, створіть порожній файл `submission/aichat/STOP`. Поточну перевірку обмежують тайм-аути.

## Від вимоги до рішення

[Картка v1](TASK.md), [контракт](control/task.json) і [еталони](control/order.mjs) зафіксовані в коміті 441b0ea до прогонів. [Відбиток політики](control/seal.json) однаковий для обох версій. Єдина різниця між [дефектом](broken/sortFiles.ts#L10) та [виправленням](fixed/sortFiles.ts#L10) — зіставлення рядків замінено відніманням чисел.

| Запуск 19.12.2026, UTC | Кандидат | Результат | Сума часу перевірок |
|---|---|---|---|
| [files-broken-1797702220234](proof/broken.json) | de2be31d16d1 | 6/8, відхилено. Для largest отримано 90, 200, 1000 замість 1000, 200, 90. Для smallest порядок теж хибний | 658 мс |
| [files-fixed-1797702227244](proof/fixed.json) | 804daa8efa2a | 8/8, прийнято. Перевірено обидва напрямки, стабільність, порожній список і незмінність входу | 614 мс |

У відео 00:16–00:44 показано вивід повторів із чистого клону f9bfe6a. Нові ID закінчуються на 2417743 та 2419382, відбитки кандидатів і політики збігаються з першою серією. На 00:44 видно [панель першої серії](proof/monitor.png). У [копії історії](proof/accepted-run/run.json) абсолютний шлях candidateDir замінено відносним. Перевірка inspect проходить. [Тести захисту](verify.mjs) відтворюють [зупинки](proof/guards.txt) на одноразових копіях.

## Межі довіри

Codex підготував модуль у режимі супроводу оператором. PFN у режимі manual приймає один файл до 4096 байтів. Виконуваний код передається через stdin у [контейнер](control/sandbox.mjs) без монтувань, зовнішньої мережі чи прав на запис до кореневої ФС. [Проба](proof/sandbox.txt) показує UID 1000, відсутність control і Docker socket, EROFS та тільки loopback. Порівняння виконує окремий процес на хості. Спроба додати файл блокує виконання кандидата.

Оператор і сесія підготовки на хості мають доступ до правил. Перевірки публічні, окремого прихованого набору й незалежного людського рев’ю не було. Захист від підміни правил довіреним оператором або підгонки під відомі приклади не доведено. Перед автономною розробкою варто ізолювати й автора, а підписаний відбиток зберігати окремо.

## Інтеграція й витрати

В AiChat коміт e8ee0a0 містить той самий модуль, SHA-256 файла `de2c4944761b5537ad94936726e6e44f55e75409bedeb3c80b00d49f036a2673`. Пройшли pnpm typecheck, 261 вебтест і 7 сценаріїв Chromium з тестовим провайдером. [Демо](demo.mp4) на 00:52–01:04 показує два напрямки. Перевірку інтерфейсу проведено локально за межами публічного PFN.

Дві спроби в першій серії та ще дві в чистій копії дали одну прийняту вимогу. PFN не викликав модель. $0 на панелі стосується лише цих запусків. Вартість підготовки в Codex, часу людини й обчислень невідома, тому повна ціна зміни невідома. Автоматичного злиття та релізу немає.

## Панель за бажанням

Після прогонів з тієї ж батьківської теки, з pnpm 11, виконайте

```sh
git clone https://github.com/koldovsky/project-factory-dashboard.git dashboard
git -C dashboard checkout 638afe46afc1e4e54d5d454768957589f196bb54
cd dashboard
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
node src/server/main.ts --config ../submission/aichat/dashboard.json --port 4318
```

Відкрийте [монітор](http://127.0.0.1:4318/). У розділі Runs натисніть FILES-01, щоб побачити послідовність станів і результати перевірок.
