# Самооцінка фабрики · CALC-01

Оцінки попередні. 0 — немає, 1 — частково, 2 — спостерігали контрольовану відмову.

- 1.1 | 2 | steps/1.1.mjs; approvals/requirement.json
- 1.2 | 2 | steps/1.2.mjs; target/projection.test.mjs
- 1.3 | 1 | steps/1.3.mjs — синтетичні приклади ризику
- 2.1 | 1 | README.md; docs/technical-design.md — запуск описано, чистий клон потребує перевірки
- 2.2 | 1 | maker.mjs — перелік переданих файлів
- 2.3 | 1 | server.mjs — стан і журнали в runs; відновлення після збою не доведено
- 2.4 | 2 | reviewer.mjs; evidence/review.json — окремий контекст і відмова
- 3.1 | 1 | server.mjs — контролер визначає переходи
- 3.2 | 1 | server.mjs; factory.mjs — послідовність перевірок
- 3.3 | 1 | server.mjs — timeout, зупинка і ліміт спроб; грошовий бюджет не примусово обмежено
- 4.1 | 2 | evidence/rejected.json; evidence/accepted.json; control/calc-check.mjs
- 4.2 | 1 | maker.mjs; docs/technical-design.md — дані не копіюються, захист ОС не доведено
- 4.3 | 1 | server.mjs; reviewer.mjs — потрібен звіт Checker для SHA
- 4.4 | 2 | evidence/review.json; evidence/rejected-projection.mjs
- 4.5 | 1 | control/calc-check.mjs — додатковий шар; дефект, пропущений unit-тестом, не доведено
- 4.6 | 1 | factory-dashboard.html; target/index.html
- 4.7 | 0
- 5.1 | 1 | maker.mjs — обмежений контекст; мережевий захист не доведено
- 5.2 | 0
- 5.3 | 1 | steps/1.1.mjs — перевірка SHA вимоги; повна авторизація релізу не реалізована
- 5.4 | 0
- 6.1 | 1 | server.mjs; agent-progress.mjs
- 6.2 | 1 | evidence/README.md; target/task.md
- 6.3 | 1 | maker.mjs; reviewer.mjs — токени; грошова ціна невідома
- 6.4 | 1 | factory-dashboard.html; evidence/review.json
- 7.1 | 1 | steps/1.3.mjs — два навчальні типи ризику
- 7.2 | 1 | evidence/review.json — відкат; власник сигналів після релізу не визначений
- 7.3 | 0
- 8.1 | 0
- 8.2 | 0
- 8.3 | 1 | docs/technical-design.md — межі довіри описані частково
- 9.1 | 0
- 9.2 | 1 | target/projection.test.mjs — регресійні приклади
- 9.3 | 0
- 9.4 | 0

**Рішення.** Довіряємо машинній перевірці навчальних прикладів у межах зафіксованого SHA. Людина погоджує реліз і перевіряє межі доступу. Наступний експеримент — запуск у середовищі з обмеженням файлового доступу та мережі.
