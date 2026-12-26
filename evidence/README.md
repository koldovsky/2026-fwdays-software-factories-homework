# Докази CALC-01

Звіти отримано в окремій копії для здачі на публічних синтетичних прикладах із `control/calc-cases.json`. Це демонстраційний набір, тому його не слід вважати прихованим. `rejected.json` відповідає `rejected-projection.mjs`, `accepted.json` відповідає `target/projection.mjs`. SHA набору та checker однакові в обох звітах.

Відтворення з кореня за Node.js 22.13+:

```sh
node factory.mjs check evidence/rejected-projection.mjs
node factory.mjs check target/projection.mjs
shasum -a 256 evidence/rejected-projection.mjs target/projection.mjs control/calc-check.mjs
```

Перша команда очікувано завершується з кодом 1 та результатом 2/3. Друга дає 3/3 і код 0. Обидва звіти залишають дозвіл на реліз людині.

`review.json` містить очищений запис попереднього незалежного рев’ю того самого дефектного SHA та відкату. Reviewer статично виявив ігнорування річного періоду ставки. Рев’ю виконано до створення публічного набору.
