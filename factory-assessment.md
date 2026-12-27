# Самооцінка фабрики · AI Factory (Python + Docker) · feedback-site TASK-1

Клас змін: функція Laravel-застосунку за тікетом з критеріями AC (TASK-1 — форма зворотного зв'язку).
Фабрика: `ai_factory/`. Самотест (63 контрольні помилки): `ai_factory/evidence/selftest.md`.
Докази TASK-1: `ai_factory/evidence/TASK-1/`. Проєкт і його SHA: окремий репозиторій feedback-site.

- 1.1 | 2 | Змінений після approve тікет: роль не стартує; після freeze — нова ревізія, старі тести недійсні. ai_factory/evidence/selftest.md §1.1; TASK-1 r1→r2 у ai_factory/evidence/TASK-1/events.jsonl
- 1.2 | 2 | AC без тесту → результат автора тестів відхилено, freeze неможливий. ai_factory/evidence/selftest.md §1.2; ai_factory/aifactory/requirement.py (freeze)
- 1.3 | 2 | Шаблон = низький ризик (реліз після ACCEPTED), шаблон + міграція = високий: без рев'ю і перегляду diff реліз відхилено. ai_factory/projects/feedback-site/policy.toml; selftest §7.1. Окремої фази плану немає: глибина = рев'ю + підтвердження diff
- 2.1 | 2 | Із чистих клонів GitHub (форк + feedback-site, порожній кеш) самотест 47/47. ai_factory/evidence/selftest-clean-clone.md; рішення, ролі, адаптер і тікет у репозиторії
- 2.2 | 1 | Ролі отримують коротку інструкцію (ai_factory/roles/*.md), тікет і лише змонтовані теки; зайвих документів у контейнері немає. Ліміт розміру контексту не перевіряли
- 2.3 | 2 | Збій сесії → INTERRUPTED, спроба не зараховується, --resume продовжує з того самого місця; стан у runs/<TASK>/state.json і events.jsonl. ai_factory/evidence/selftest.md §2.3
- 2.4 | 2 | Рев'юер у новому контейнері бачить тікет, diff і вердикт checker, не бачить сесій і міркувань виконавця; сліпе калібрування знайшло XSS. ai_factory/evidence/TASK-1/reviews/004-eed731df00ef.md
- 3.1 | 2 | Статус ставить checker, а не агент: сесія виконавця success, але REJECTED на holdout. ai_factory/evidence/TASK-1/checks/008-eed731df00ef.json; selftest §3.1
- 3.2 | 2 | integrity → install → syntax → style → tests → holdout; синтаксична помилка зупиняє до тестів; рев'юер не стартує без ACCEPTED. ai_factory/evidence/selftest.md §3.2
- 3.3 | 2 | STOP блокує check, виконавця і реліз; 3 спроби → ESCALATED (TASK-1, 00:23:18); --max-budget-usd і тайм-аути на роль. ai_factory/evidence/selftest.md §3.3; ai_factory/aifactory/core.py
- 4.1 | 2 | Точні PHPUnit-перевірки до будь-якої оцінки моделлю: eed731d REJECTED 21/22, e62b778 ACCEPTED 22/22 за тими самими правилами. ai_factory/evidence/TASK-1/checks/008-eed731df00ef.json, 009-e62b778a46df.json
- 4.2 | 2 | Holdout монтується лише в checker (ro); зміна vault → TAMPERED; публічні тести захищені хешами; FEEDBACK і export без імен holdout. ai_factory/evidence/selftest.md §4.2
- 4.3 | 2 | Без звіту ACCEPTED для цього SHA реліз відхилено (звіт вилучено в самотесті). Код 0 без JUnit-доказу, що всі тести виконались, → REJECTED. ai_factory/evidence/selftest.md §4.3; ai_factory/aifactory/release.py
- 4.4 | 2 | Рев'юеру дано commit з відомим XSS наосліп; дефект відтворено тестом, контролер підтвердив repro. ai_factory/evidence/TASK-1/reviews/003-eed731df00ef.md, 004-eed731df00ef.md
- 4.5 | 2 | XSS `{!! old('name') !!}`: публічні тести 9/9 зелені, ловить шар holdout 21/22. ai_factory/evidence/TASK-1/checks/008-eed731df00ef.json
- 4.6 | 1 | Агент запускає публічні тести у своєму контейнері без еталонів і секретів проєкту; людина бачить продукт через `factory.py preview`. Агент у браузері продукт не переглядає
- 4.7 | 2 | Ворота стилю Laravel Pint на змінених файлах: порушення → REJECTED до тестів. ai_factory/evidence/selftest.md §4.7. Додано після TASK-1, тож її правила заморожено без них
- 5.1 | 1 | Checker виконує недовірений код без мережі і без секретів; агент має токен і мережу (потрібен API), приватних даних проєкту немає. Allowlist мережі агента не зроблено
- 5.2 | 1 | Зміни поза writable → REJECTED; checker: одноразова копія git archive, --network none, --read-only, cap-drop ALL. ai_factory/evidence/selftest.md §5.2. Egress агента не обмежено
- 5.3 | 2 | Реліз лише людиною для конкретного SHA: інший SHA, повторний реліз, неправильне підтвердження → відмова. ai_factory/evidence/selftest.md §5.3
- 5.4 | 1 | composer.json/lock і phpunit.xml захищені хешами; install --no-scripts --no-plugins; автор тестів поза tests/ → відхилено. Окремого рев'ю змін залежностей немає
- 6.1 | 2 | events.jsonl: час, етап, роль, статус, SHA; секрет у виводі агента → [REDACTED]; ключів у файлах немає, APP_KEY генерується на кожен запуск. ai_factory/evidence/selftest.md §6.1
- 6.2 | 1 | За TASK-1: тікет, гілка factory/TASK-1, звіти checks/, reviews/, events.jsonl з SHA. ai_factory/evidence/TASK-1/README.md. Зв'язок через SHA, окремого індексу немає
- 6.3 | 2 | Вартість прийнятої зміни враховує всі спроби, перевірки й рев'ю ($1.84); 0 прийнятих → «не визначена». ai_factory/evidence/TASK-1/README.md; selftest §6.3
- 6.4 | 1 | Таблиця перевірок, хронологія і відкат: ai_factory/evidence/TASK-1/README.md, згенеровані з events.jsonl. Зіставлення з сирим журналом лише вручну
- 7.1 | 2 | Рівень за тікетом і шляхами diff; змішаний diff (шаблон + міграція) → високий: без рев'ю і перегляду diff реліз відхилено. ai_factory/evidence/selftest.md §7.1
- 7.2 | 1 | Репетиція відкату `factory.py rollback-drill`: маршрути 2→0→2 (TASK-1, ROLLBACK_DRILL). ai_factory/evidence/TASK-1/events.jsonl. Власника сигналів після релізу не призначено
- 7.3 | 1 | Повторні перевірки того самого SHA дали той самий результат (91bb761: №4 і №6; e62b778: №7 і №9). ai_factory/evidence/TASK-1/README.md. Системного заміру нестабільності немає
- 8.1 | 0
- 8.2 | 0
- 8.3 | 1 | Таблиця «Що зупиняє фабрика»: механізм для кожного обмеження. ai_factory/README.md. Відповідальний один — автор фабрики
- 9.1 | 2 | Зміни фабрики перевіряються самотестом на фіксованому наборі задач; зміна оцінювача лише через freeze --reason (EVALUATOR_CHANGED). ai_factory/evidence/selftest.md §9.1
- 9.2 | 2 | Підтверджені repro рев'юера (email) стали регресіями в holdout r2; зламані тести автора відсіюються. ai_factory/aifactory/author.py; selftest §9.2
- 9.3 | 2 | Без holdout дефект пройшов би: у звіті 008 усі інші ворота зелені, публічні 9/9. ai_factory/evidence/TASK-1/checks/008-eed731df00ef.json; selftest §9.3
- 9.4 | 1 | Контракт перевірки винесено в адаптер (ai_factory/projects/feedback-site/adapter.toml), контролер від стека не залежить. Другий стек не перевірявся

**Рішення.** Довіряємо: прийманню за незалежним checker з holdout, блокуванню підміни тестів і оцінювача, релізу лише людиною для конкретного SHA. Потребує людини: погодження вимоги і змін оцінювача, рев'ю ризикових змін, реліз. Наступний експеримент: allowlist мережі для агента (5.1, 5.2) і другий адаптер (9.4).
