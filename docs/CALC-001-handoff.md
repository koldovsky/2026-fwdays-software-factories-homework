# CALC-001 · Передача Maker-у

## Мета зміни

Створити чисту функцію, яка рахує 10 річних підсумків вкладу за погодженою вимогою `CALC-01`.

## Контракт функції

Створи `target/projection.mjs` з експортом:

```js
projectDeposit({ initialAmount, rate, ratePeriod, monthlyContribution })
```

- `initialAmount` і `monthlyContribution` — суми у гривнях.
- `rate` — число у відсоткових пунктах: `12` означає 12%, `1` означає 1%.
- `ratePeriod` — `'annual'` або `'monthly'`.
- Результат — 10 об’єктів `{ year, contributions, interest, balance }`, по одному після кожних 12 місяців.
- Кожного місяця застосовуй формулу `balance = (balance + monthlyContribution) * (1 + monthlyRate)`.
- Внутрішні числа не округлюй; UI відформатує їх до двох десяткових знаків.

## Межі Maker-а

- Можна створити або змінити тільки `target/projection.mjs`.
- Можна читати `target/task.md`, цей handoff і `target/projection.test.mjs`.
- Не змінюй тести, `factory.mjs`, `steps/`, `approvals/`, `control/`, документи або UI.
- Спочатку поверни план без редагування. Реалізація — окремий запуск після погодження людиною.

## Як перевірятиметься

Публічні приклади запускаються командою `node --test target/projection.test.mjs`. Окремий checker із контрольними прикладами буде наступним етапом; ці публічні тести самі по собі не означають приймання.
