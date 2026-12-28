# 35 принципів · самооцінка фабрики (WH-01 Webhook Intake)

**Клас змін:** чиста бізнес-логіка обробки вхідних подій (`webhook-intake-factory/src/intake.mjs`) без зовнішньої БД чи мережі.
**Шкала:** `0` — немає механізму, `1` — працює частково, `2` — бачили відмову на контрольній помилці, `н/з` — не застосовується (з причиною).

## 1. Намір
- **1.1** — **1** · Вимогу зафіксовано до старту в `webhook-intake-factory/specs/WH-01.md` і захешовано у `webhook-intake-factory/control/lock.json`; зміна `webhook-intake-factory/specs/WH-01.md` зламає `integrity` gate. Окремого прогону на зміну самої вимоги ще не робили.
- **1.2** — **2** · `webhook-intake-factory/factory.mjs` відмовляється стартувати без `webhook-intake-factory/control/lock.json`, а кожен запуск проходить `integrity`, `public` і `holdout`. Базова версія заблокована: `webhook-intake-factory/runs/d6611de2edb1-bf8287539463/1cdf5163-7108-474a-b4c0-dd60a42f3cef.json` (`REJECTED`, `holdout 1/8`).
- **1.3** — **0** · Немає маршрутизації глибини плану залежно від ризику (підтримується один клас змін).

## 2. Контекст
- **2.1** — **1** · Контракт (`webhook-intake-factory/specs/WH-01.md`), тести (`webhook-intake-factory/src/intake.test.mjs`), оракул (`webhook-intake-factory/control/cases.json`), контролер (`webhook-intake-factory/factory.mjs`), `webhook-intake-factory/.gitattributes` та артефакти запусків (`webhook-intake-factory/runs/`) живуть у репозиторії. Повний прогін із чистого клону на окремій машині ще не виконувався.
- **2.2** — **0** · Немає окремої формальної карти контексту чи механізму примусового обмеження вхідних документів.
- **2.3** — **1** · Стан перевірок зберігається поза чатом у JSON-звітах та `index.html` у `webhook-intake-factory/runs/d6611de2edb1-bf8287539463/`. Повноцінного checkpoint/resume довгих воркфлоу немає.
- **2.4** — **2** · Незалежний read-only subagent провів рев’ю `172e94e162e1` лише за `webhook-intake-factory/specs/WH-01.md`, `webhook-intake-factory/src/intake.mjs` і `5d5cb6f3.json`, без доступу до діалогу автора й `webhook-intake-factory/control/cases.json`, і знайшов 2 реальні дефекти (`webhook-intake-factory/proof/clean-review.md`).

## 3. Керування
- **3.1** — **2** · Статус визначає детермінований контролер `webhook-intake-factory/factory.mjs` (`webhook-intake-factory/control/evaluate.mjs`), не агент. Попри зелені публічні тести (`public 1/1`), базовий запуск `1cdf5163` отримав `REJECTED`, а `b90c975e` (`STOP`) — `NOT_EARNED`.
- **3.2** — **2** · Порядок воріт: `kill_switch` → `integrity` → `public` → `holdout`. У запуску `634c481b` (`tampered:publicTests`) перевірка зупинилася на `integrity` (2 мс); `public` і `holdout` не стартували.
- **3.3** — **2** · Тайм-аут `3000 ms` на кожну групу перевірок у `webhook-intake-factory/control/evaluate.mjs` і ручний kill-switch `STOP`: у запуску `b90c975e` файл `STOP` зупинив перевірку зі статусом `NOT_EARNED` (`STOPPED_BY_OPERATOR`). Грошового ліміту в коді немає (передається лише фактична ціна або `na`).

## 4. Перевірка
- **4.1** — **2** · Детерміноване порівняння точних значень у `webhook-intake-factory/control/evaluate.mjs` (`statuses`, `orders`, `stats`) виконано до будь-якої LLM-оцінки; дефект зловлено у `1cdf5163` (`holdout 1/8`) без виклику моделі.
- **4.2** — **1** · Зміна `webhook-intake-factory/src/intake.test.mjs` заблокована хешем `integrity` (`634c481b`, `tampered:publicTests`), а дочірній процес `holdout` отримує лише вхідні події без `cases.json` чи очікувань. Але на рівні ОС файли `webhook-intake-factory/control/` усе ще доступні в локальному репо.
- **4.3** — **1** · `webhook-intake-factory/factory.mjs` вимагає наявності `webhook-intake-factory/control/lock.json` та валідного JSON-виходу раннера (`invalid_runner_output` → `REJECTED`), але окремої перевірки «видалили готовий звіт із `webhook-intake-factory/runs/`» немає.
- **4.4** — **2** · Незалежному рев’юеру в чистому контексті передали `172e94e162e1` (після `holdout 8/8`). Він знайшов і навів відтворення для 2 реальних дефектів (`Date` в `isPlainObject`, TOCTOU getter `amount: -999`), які ми відтворили локально (`webhook-intake-factory/proof/clean-review.md`).
- **4.5** — **2** · Двошаровий доказ: (a) `public 1/1` не зловив 7 помилок `1cdf5163`, їх зловив `holdout 1/8`; (b) `holdout 8/8` не зловив `Date`/TOCTOU в `5d5cb6f3`, їх зловило незалежне рев’ю в чистому контексті (`webhook-intake-factory/proof/clean-review.md`).
- **4.6** — **0** · Немає окремого live/UI-середовища (модуль чисто функціональний, без інтерфейсу).
- **4.7** — **0** · Немає автоматичної перевірки архітектурної супроводжуваності (наприклад, заборони циклічних імпортів чи лінтера).

## 5. Довіра
- **5.1** — **0** · Ролі розділено концептуально, але локальний запуск не забезпечує жорсткої ОС-ізоляції між даними, входом і мережею.
- **5.2** — **0** · Немає одноразового контейнера/VM та обмеження мережевого egress (`env` урізано до `PATH`, але це не sandbox).
- **5.3** — **1** · Автоматичного релізу немає (`ACCEPTED` завжди виставляє `release: WAITING_HUMAN`), кожен звіт прив’язаний до `sha256` файла. Криптографічного підпису людського дозволу чи перевірки повторного використання approval для іншого SHA ще немає.
- **5.4** — **0** · Немає GitHub `CODEOWNERS` / branch protection для CI та `webhook-intake-factory/control/`.

## 6. Прозорість
- **6.1** — **1** · Кожен JSON-звіт у `webhook-intake-factory/runs/d6611de2edb1-bf8287539463/` записує `id`, `started`, `maker`, `sha256`, `gates` (назва, `passed/total`, `ms`, `reason`), `verdict`, `release`, `usd` без секретів.
- **6.2** — **1** · За `task: WH-01`, `contract`, `oracle`, `id` та `sha256` можна однозначно знайти снапшот `<id>.mjs` і JSON-звіт; у `webhook-intake-factory/proof/proof-pack.md` зведено всі 5 запусків і коміти `dfa3106` / `88ff67d`.
- **6.3** — **1** · `webhook-intake-factory/factory.mjs` включає вартість усіх спроб (включно з відмовами) і повертає `н/д`, коли `uniqueAccepted === 0` або вартість невідома (`na`), не ділить на нуль і не підставляє фейковий `0` (`webhook-intake-factory/runs/d6611de2edb1-bf8287539463/index.html`).
- **6.4** — **1** · `index.html` показує приймання, відмови, зупинки й час кожних воріт із посиланням на сирий JSON. Відкатів на проді не було (лише git).

## 7. Автономія
- **7.1** — **0** · Автоматичного класифікатора рівнів автономії для змішаного diff немає (усі зміни вимагають людини).
- **7.2** — **1** · Відкат описано в `webhook-intake-factory/proof/task-card.md` і `webhook-intake-factory/proof/proof-pack.md` (`git revert` або відновлення `<id>.mjs`), але автоматизованої репетиції та post-release моніторингу немає.
- **7.3** — **0** · Немає багаторазового заміру нестабільності (flakiness) CI.

## 8. Люди
- **8.1** — **0** · Немає ліміту черги рев’ю.
- **8.2** — **0** · Інший інженер ще не проводив усну перевірку розуміння зміни й відкату.
- **8.3** — **1** · Для основних обмежень WH-01 вказано механізм і відповідального в `webhook-intake-factory/proof/task-card.md` та `webhook-intake-factory/README.md` (секція «Межі довіри»).

## 9. Еволюція
- **9.1** — **0** · Немає фіксованого benchmark-набору для A/B-порівняння змін самої фабрики.
- **9.2** — **1** · Під час роботи виявлено 2 реальні класи помилок: CRLF-розбіжність хешу на Windows (закрито `webhook-intake-factory/.gitattributes`) і `Date`/TOCTOU/`MAX_SAFE_INTEGER` (закрито в `webhook-intake-factory/src/intake.mjs`, `c924f990f413`). Перенесення цих кейсів у `webhook-intake-factory/control/cases.json` заплановане окремою зміною з новим `lock`.
- **9.3** — **0** · Окремого експерименту «вимкни один механізм, щоб побачити пропуск» не проводили (частково видно з `public 1/1` vs `holdout 1/8`).
- **9.4** — **0** · Адаптер реалізовано лише для Node.js ES-модулів (`webhook-intake-factory/src/intake.mjs`); другого адаптера під інший стек немає.

**Рішення:** зараз довіряємо детермінованому `webhook-intake-factory/factory.mjs` зупиняти провал `integrity`, `public`, `holdout` і `STOP`, але **людина залишається обов’язковою** для релізу, захисту `webhook-intake-factory/control/` і перевірки нетривіальних edge cases (як показали `Date` і TOCTOU у чистому рев’ю). Наступний експеримент: винести `webhook-intake-factory/control/cases.json` і `webhook-intake-factory/factory.mjs` у GitHub Actions з `CODEOWNERS` та окремим PR додати 3 нові регресійні кейси з `webhook-intake-factory/proof/clean-review.md`.
