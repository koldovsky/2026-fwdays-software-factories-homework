# Чернетка Pull Request (скопіюй у GitHub PR)

**Назва PR:** `ДЗ · <Ім'я Прізвище> · WH-01 Webhook Intake Factory`

---

## Учасник

Ім’я: <впиши як під час реєстрації>
Прізвище: <впиши як під час реєстрації>
- [ ] Підтверджую, що ім’я та прізвище відповідають реєстрації на курс.

## Фабрика і проєкт

Проєкт: `WH-01 Webhook Intake Factory` — обробник вхідних подій (`src/intake.mjs`) із валідацією (fail-closed), ідемпотентністю за нормалізованим `eventId`, детекцією конфлікту payload (`payload_mismatch`), підтримкою легітимних однакових покупок з різними `eventId` та імутабельністю стану.
Фабрика: `factory.mjs`, `control/evaluate.mjs`, `control/lock.json`, `control/cases.json`, `specs/WH-01.md` (посилання/шлях у цій гілці: `<встав URL репозиторію або шлях у гілці homework>`).
Перевірка: Node.js 22.13+, без зовнішніх пакетів. Команда `node factory.mjs check na agent:recheck` виконує ворота по черзі: `kill_switch` (`STOP`) → `integrity` (SHA-256 `specs/WH-01.md`, `src/intake.test.mjs`, `control/cases.json` проти `control/lock.json`) → `public` (`node --test src/intake.test.mjs`) → `holdout` (8 незалежних сценаріїв у дочірньому процесі Node з урізаним `env`, тайм-аутом 3 с, без передачі еталонів у виконавця). Окремо проведено рев’ю в чистому контексті (`proof/clean-review.md`), яке знайшло 2 відтворювані дефекти (`Date` в `isPlainObject` і TOCTOU getter `amount: -999`), після чого код посилено (`sha=c924f990f413`).
Відмова: (1) базовий дефект — commit `dfa3106`, `sha=95cb10cd9663`, запуск `1cdf5163-7108-474a-b4c0-dd60a42f3cef` → `REJECTED | integrity 3/3 · public 1/1 · holdout 1/8 | release=BLOCKED` (`runs/d6611de2edb1-bf8287539463/1cdf5163-7108-474a-b4c0-dd60a42f3cef.json`); (2) підміна тесту — `634c481b-33c0-44b3-a87c-d1f32816632f` → `REJECTED | integrity 2/3 (tampered:publicTests)`; (3) kill-switch `STOP` — `b90c975e-4678-4c13-b054-332f509f099f` → `NOT_EARNED | kill_switch 0/1`.
Приймання: (1) `5d5cb6f3-40d2-476e-a95e-459585217ef9` (`sha=172e94e162e1`, commit `88ff67d`) → `ACCEPTED | integrity 3/3 · public 1/1 · holdout 8/8 | release=WAITING_HUMAN` (але чисте рев’ю виявило 2 edge-case дефекти); (2) після виправлення — `64329340-51a3-45d7-8c52-7cad3e0e475f` (`sha=c924f990f413`) → `ACCEPTED | integrity 3/3 · public 1/1 · holdout 8/8 | release=WAITING_HUMAN` (`runs/d6611de2edb1-bf8287539463/64329340-51a3-45d7-8c52-7cad3e0e475f.json`).
Обмеження: локальний стенд без OS-пісочниці, контейнера й обмеження egress; немає персистентної БД, конкурентних блокувань, HMAC-підпису вебхуків і `CODEOWNERS` у CI. Реліз завжди очікує людину (`WAITING_HUMAN`). Невідома вартість сесії агента чесно позначається `н/д` (`na`), а не `0`.

## Відеодемо

<Перетягни MP4 на 1–3 хв сюди або встав пряме HTTPS-посилання окремим рядком>

---

# Шпаргалка для запису відео (1.5–2 хв)

1. **0:00–0:20 — Задача та контракт:** відкрити `specs/WH-01.md` і `control/lock.json`. Коротко: обробник вебхуків із ідемпотентністю, вимога й тести заморожені хешами до старту.
2. **0:20–0:45 — Відмова на дефекті (`REJECTED`):** виконати `git checkout dfa3106 -- src/intake.mjs` і `node factory.mjs check 0 baseline:repro` (або відкрити `1cdf5163.json`). Показати: `public 1/1` зелений, але `holdout 1/8` → `REJECTED`. Повернути `git checkout HEAD -- src/intake.mjs`.
3. **0:45–1:15 — Захист фабрики (`STOP` і підміна тесту):** показати `NOT_EARNED` із файлом `STOP` (`b90c975e.json`) і `REJECTED integrity 2/3` при правці тесту (`634c481b.json`) — або запустити `STOP` наживо на 5 секунд.
4. **1:15–1:45 — Чисте рев’ю + фінальне `ACCEPTED`:** показати `proof/clean-review.md` (як незалежний рев’юер зловив `Date` і TOCTOU getter *після* `holdout 8/8`), запустити `node factory.mjs check na agent:recheck` → `ACCEPTED 8/8 | WAITING_HUMAN`.
5. **1:45–2:00 — Дашборд:** відкрити `runs/d6611de2edb1-bf8287539463/index.html` у браузері, натиснути на SHA, показати `н/д` замість фейкового нуля та рядок «Реліз: лише після рішення людини».
