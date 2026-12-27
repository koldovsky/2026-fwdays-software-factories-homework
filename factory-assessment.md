# Самооцінка фабрики

Клас змін: файл `intake.mjs` бота заявок. Шляхи подано від кореня репозиторію.

- 1.1 | 2 | intake-factory/test/build.test.mjs: зміна контракту дає APPROVAL_STALE. Дозвіл: control/approval.json
- 1.2 | 2 | intake-factory/test/build.test.mjs: вимога R8 без перевірки дає NO_CHECK на вході
- 1.3 | 0 | Окремого плану й залежності його глибини від ризику немає
- 2.1 | 2 | intake-factory/store/probes/clean-copy.txt: із чистої копії дефект відхилено, версію прийнято
- 2.2 | 1 | intake-factory/target/: агент отримує лише task.md, public.json та intake.mjs
- 2.3 | 1 | intake-factory/store/events.jsonl: стан поза чатом. Перерваний запуск починається спочатку
- 2.4 | 1 | intake-factory/lib/agents.mjs: рев’юер не отримує пояснення автора. Виграш не виміряно
- 3.1 | 2 | intake-factory/test/build.test.mjs: агент пише «done», контролер повертає REJECTED
- 3.2 | 2 | intake-factory/test/evaluate.test.mjs: на синтаксичній помилці працює лише static
- 3.3 | 2 | intake-factory/test/build.test.mjs: ліміт спроб, бюджет, STOP, запис escalation.json
- 4.1 | 2 | intake-factory/control/evaluate.mjs: точне порівняння відповідей і заявок до рев’ю
- 4.2 | 2 | intake-factory/store/probes/access.txt: читання holdout заборонено, без ізоляції дозволено
- 4.3 | 2 | intake-factory/test/evidence.test.mjs: без report.json випуск зупиняє NO_EVIDENCE
- 4.4 | 2 | intake-factory/store/probes/reviewer.json: Sonnet знайшов дефект R2, контролер його відтворив
- 4.5 | 2 | intake-factory/control/defects/last-only.mjs: holdout 8/8, відмовляє property 119/150
- 4.6 | 0 | Агент не може запустити код. Контролер повертає йому лише групу перевірок і кількість
- 4.7 | 2 | intake-factory/test/evaluate.test.mjs: import заборонено, FORBIDDEN_WORD. Межа 120 рядків
- 5.1 | 1 | intake-factory/lib/agents.mjs: дані синтетичні, вебінструментів немає. Мережу ОС не обмежено
- 5.2 | 1 | intake-factory/store/probes/access.txt: доступ до файлів закрито. Egress агента не обмежено
- 5.3 | 2 | intake-factory/test/approval.test.mjs: дозвіл для іншого SHA дає NO_APPROVAL
- 5.4 | 1 | intake-factory/control/approval.json: захищено контракт і перевірки, але не lib/. CI немає
- 6.1 | 1 | intake-factory/store/events.jsonl: ID, час, роль і статус кожного етапу
- 6.2 | 2 | intake-factory/test/evidence.test.mjs: змінений знімок коду дає SHA_MISMATCH
- 6.3 | 2 | intake-factory/test/build.test.mjs: ціна враховує відмови, без приймань не визначена
- 6.4 | 1 | intake-factory/store/index.html: вердикти, витрати, випуски й перехід до звітів
- 7.1 | 2 | intake-factory/test/build.test.mjs: змішана зміна отримує owner і відмову SCOPE
- 7.2 | 1 | intake-factory/test/approval.test.mjs: відкат відрепетирувано в тесті, не на випущеній версії
- 7.3 | 1 | intake-factory/store/probes/flake.txt: 20 повторів, 20 однакових вердиктів. CI немає
- 8.1 | 2 | intake-factory/test/approval.test.mjs: дві версії без рішення дають REVIEW_QUEUE_FULL
- 8.2 | 0 | Інший інженер ще не пояснював зміну
- 8.3 | 1 | intake-factory/README.md: таблиця «Правила та механізми»
- 9.1 | 0 | Варіанти фабрики на фіксованому наборі задач не порівнювали
- 9.2 | 2 | intake-factory/test/evaluate.test.mjs: дефект accepted-no-dedupe став regression test
- 9.3 | 2 | intake-factory/store/probes/access.txt: без ізоляції holdout читається. Див. також last-only
- 9.4 | 0 | Є лише один адаптер, для JavaScript

**Рішення.** Фабриці можна довірити підготовку й перевірку `intake.mjs`. Випуск, зміни контракту та будь-який інший файл лишаються за людиною. Наступний експеримент: нові контрольні приклади й паралельна доставка двох повідомлень.
