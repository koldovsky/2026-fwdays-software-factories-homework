# Самооцінка фабрики

- 1.1 | 2 | audit-factory/control/factory.test.mjs: після зміни rules.md ран не стартує (BLOCKED)
- 1.2 | 1 | audit-factory/control/factory.mjs: змінена перевірка без approve блокує ран; правила 2 і 3 дивиться лише PO
- 1.3 | 0 | 
- 2.1 | 1 | audit-factory/control/rules.md, README.md: правила, код і команди в репозиторії
- 2.2 | 1 | audit-factory/control/agent.mjs: агент отримує лише задачу, правила й записи, без інструментів
- 2.3 | 1 | audit-factory/store/RUNS.md: кожен ран записаний; відновлення перерваного рану немає
- 2.4 | 0 | 
- 3.1 | 2 | audit-factory/control/factory.test.mjs: зайву зміну агента відхилено; ран 20261224T233327Z-757a
- 3.2 | 2 | audit-factory/control/factory.test.mjs: без approve, Docker чи токена агент не викликається
- 3.3 | 2 | audit-factory/store/20261224T233526Z-af1d/: QUESTION; тест зі STOP; ліміт 3 хв і $0.50
- 4.1 | 2 | audit-factory/control/checks.test.mjs: зник [email], відмова «placeholders»; модель не оцінює
- 4.2 | 1 | audit-factory/control/factory.test.mjs: агент без доступу до файлів; файла holdout поки немає. Механізм holdout імплементований, приховані слова у файл пише людина
- 4.3 | 1 | audit-factory/control/factory.mjs: без звіту перевірки вердикт ERROR; тестом не показано
- 4.4 | 0 | 
- 4.5 | 1 | audit-factory/store/20261224T232248Z-24eb/: тести пропустили переформатування файла, знайдено в diff
- 4.6 | 0 | 
- 4.7 | 0 | 
- 5.1 | 1 | audit-factory/control/proxy.mjs: вихід лише до api.anthropic.com; токен і задача в одному контейнері
- 5.2 | 2 | audit-factory/store/20261226T123038Z-9737/sandbox.json: код перевірок і чужі хости недоступні
- 5.3 | 2 | audit-factory/control/factory.test.mjs: target/ лише після «так» PO; зміна після approve блокує ран
- 5.4 | 1 | audit-factory/control/Dockerfile: образ і версія агента зафіксовані, зміна потребує approve; CI немає
- 6.1 | 1 | audit-factory/store/20261226T123038Z-9737/events.jsonl: час, роль, етап, статус; без токена
- 6.2 | 1 | audit-factory/store/20261226T123038Z-9737/: задача, diff, перевірки, згода PO, SHA правил
- 6.3 | 1 | audit-factory/store/RUNS.md: відомі витрати $0.094 на 1 прийняту зміну; ще дві спроби: н/д
- 6.4 | 1 | audit-factory/store/RUNS.md: вердикти, час, відкат; рядок 9737 збігається з events.jsonl
- 7.1 | 1 | audit-factory/control/factory.mjs: один тип змін, завжди зі згодою PO; зайві зміни REJECTED
- 7.2 | 1 | audit-factory/store/20261224T233305Z-3e6e/: ROLLED_BACK; власника сигналів після релізу немає
- 7.3 | 0 | 
- 8.1 | 0 | 
- 8.2 | 0 | 
- 8.3 | 1 | README.md: обмеження та їх механізми; правила погоджує власник, тексти PO
- 9.1 | 2 | audit-factory/control/demo/: після виправлення перевірок пара знову REJECTED (757a) і ACCEPTED (1acc)
- 9.2 | 2 | audit-factory/control/checks.test.mjs, gender.test.mjs: два знайдені дефекти стали тестами
- 9.3 | 2 | audit-factory/control/factory.test.mjs: без holdout текст з іншим змістом уже приймається
- 9.4 | 0 | 

**Рішення:** довіряємо точним перевіркам та ізоляції агента. Людині лишаються зміст тексту (PO) і зміни правил та коду (власник). Наступний експеримент: перевірка змісту через holdout.
