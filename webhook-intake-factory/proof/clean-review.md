# Незалежне рев’ю в чистому контексті · WH-01

- **Об’єкт рев’ю:** версія `5d5cb6f3-40d2-476e-a95e-459585217ef9` (`src/intake.mjs`, SHA-256 `172e94e162e1`, commit `88ff67d`).
- **Переданий контекст (без пояснень автора і без `control/cases.json`):**
  1. `specs/WH-01.md`
  2. `src/intake.mjs`
  3. `runs/d6611de2edb1-bf8287539463/5d5cb6f3-40d2-476e-a95e-459585217ef9.json`
- **Запит:** «Спробуй спростувати приймання. Наведи контрприклад, файл і рядок та спосіб відтворення. Якщо дефект не підтверджено, назви неперевірені ризики».
- **Хто перевірив:** окремий read-only subagent (`Clean-Context Code Reviewer`) у чистій сесії без доступу до діалогу автора.

## Отриманий висновок рев’юера

**Вердикт:** Приймання **спростовано частково** — у реалізації знайдено два відтворювані порушення fail-closed контракту, які не зловили `public 1/1` і `holdout 8/8`.

### Підтверджені дефекти (відтворені локально)

1. **Некоректний `isPlainObject`** (`src/intake.mjs:4-6`, вимога `specs/WH-01.md:31`): пропускав `Date`, `Map`, `Set`, `RegExp`, інстанси класів.
   - *Контрприклад:* `const d = Object.assign(new Date(), { eventId: 'e1', type: 'order.created', customer: 'a@b.c', amount: 100, currency: 'UAH' }); createIntake().handle(d)`
   - *Фактично (до фіксу):* `{ status: 'created', ... }` замість `invalid`.
2. **TOCTOU через повторні читання полів `event`** (`src/intake.mjs:24,27,32,35,40,43,48,52,60-61,76-77`): getter міг повернути валідне значення під час валідації й невалідне під час запису.
   - *Контрприклад:* `let n = 0; const g = { eventId: 'e2', type: 'order.created', customer: 'a@b.c', currency: 'UAH', get amount() { return ++n <= 3 ? 100 : -999; } }; createIntake().handle(g)`
   - *Фактично (до фіксу):* `{ status: 'created', order: { ..., amount: -999 } }`.

### Неперевірені ризики (відмічені рев’юером)

- Коротке замикання на `type !== 'order.created'` (не перевіряються `customer/amount/currency` — навмисна поведінка для сторонніх подій).
- `Number.isInteger` пропускає числа `> Number.MAX_SAFE_INTEGER`.
- У JSON-звіті немає переліку покритих категорій для успішного запуску, немає прив’язки `sha256` до імені файла в самому записі й немає хешів `factory.mjs` / `control/lock.json`.

## Як закрили

1. **Обидва дефекти + ризик `MAX_SAFE_INTEGER` виправлено** у новому коміті `src/intake.mjs` (SHA-256 `c924f990f413`):
   - `isPlainObject` перевіряє `Object.getPrototypeOf(value) === Object.prototype || proto === null`.
   - Усі поля `event` зчитуються **рівно один раз** через деструктуризацію на вході (`reads=1`).
   - `Number.isInteger(amount)` замінено на `Number.isSafeInteger(amount)`.
2. **Повторна перевірка контрприкладів:**
   - `Date` → `{ status: 'invalid', reason: 'invalid_event' }`
   - `TOCTOU` → `{ status: 'created', order: { ..., amount: 100 } }`, `reads=1`
   - `Number.MAX_SAFE_INTEGER + 1` → `{ status: 'invalid', reason: 'invalid_amount' }`
3. **Повторний прогін фабрики:** `64329340-51a3-45d7-8c52-7cad3e0e475f` → `ACCEPTED | integrity 3/3 · public 1/1 · holdout 8/8 | sha=c924f990f413 | release=WAITING_HUMAN`.
4. **Додатково помічено при відкаті на Windows:** `core.autocrlf` підмінив LF на CRLF у `src/intake.test.mjs`, і `integrity` gate заблокував прогін (`tampered:publicTests`). Додано `.gitattributes` (`* text=auto eol=lf`).
5. **Винесено в постійні регресійні тести (окремою зміною оракула — серія `d6611de2edb1-489c9c3e23ca`):**
   - Додано `H-09` (`regression_non_plain_object_date`) і `H-10` (`regression_toctou_getter_amount`) у `control/cases.json` + підтримку шаблонів подій у `control/evaluate.mjs`.
   - Виконано новий `node factory.mjs lock` (`oracleHash=489c9c3e23ca`, стара серія `d6611de2edb1-bf8287539463` залишена незмінною).
   - Повторний прогін на всіх трьох версіях за однаковими новими правилами:
     - `95cb10cd9663` (`baseline:naive`, `bdc99fba`) → `REJECTED | holdout 2/10`
     - `172e94e162e1` (`agent:fixed` v1, `216ae1c9`) → **`REJECTED | holdout 8/10`** (рівно `regression_non_plain_object_date, regression_toctou_getter_amount`)
     - `c924f990f413` (`agent:hardened`, `6c96846b`) → **`ACCEPTED | holdout 10/10 | WAITING_HUMAN`**
