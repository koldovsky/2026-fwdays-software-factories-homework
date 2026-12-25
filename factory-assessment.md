# Самооцінка · Фабрика доказів

Клас змін: одна невелика функція за вимогою OpenSpec. 2: бачили відмову на контрольній помилці, 1: працює частково, 0: немає.

- 1.1 | 2 | evidence-factory/evidence/reports/not-started.json; engine/evaluate.test.mjs: зміна вимоги скасовує дозвіл
- 1.2 | 1 | openspec/changes/evidence-check/specs; order/public.json і control/hidden.json, повноту зв'язку код не перевіряє
- 1.3 | 1 | evidence-factory/contract.json: рівні risk змінюють перевірки, але не глибину плану
- 2.1 | 2 | openspec/changes/evidence-factory/design.md; evidence-factory/README.md, тести пройшли в чистій копії
- 2.2 | 2 | engine/build.test.mjs: агент отримує лише вимогу, публічні приклади й свій файл
- 2.3 | 1 | evidence-factory/evidence зберігає стан; відновлення перерваного запуску немає
- 2.4 | 2 | engine/review.mjs: окрема сесія без пояснень автора; evidence/reviews.json
- 3.1 | 2 | engine/build.test.mjs: агент пише «готово», рішення REJECTED
- 3.2 | 2 | evidence/reports/rejected.json: після hidden рев'ю не запускалося
- 3.3 | 2 | engine/build.test.mjs: спроби, час, бюджет, STOP і передача людині
- 4.1 | 2 | engine/cases.mjs: точне порівняння до рев'ю моделлю; evidence/reports/rejected.json
- 4.2 | 2 | evidence/reports/build.json: probe DENIED; engine/build.test.mjs: відгук без прихованих даних
- 4.3 | 2 | engine/evaluate.test.mjs: без доказу або з доказом іншої версії NOT_EARNED
- 4.4 | 2 | evidence/reviews.json: рев'юер знайшов дефект, рушій відтворив 3 приклади
- 4.5 | 2 | evidence/reports/rejected.json: публічні 3/3 пройшли, приховані 6/9 зловили CI_STALE
- 4.6 | 1 | engine/build.mjs: агент бачить результат публічних прикладів, сам код не запускає
- 4.7 | 0 |
- 5.1 | 1 | engine/agent.mjs: без термінала й WebFetch, дані вигадані; мережу процесу окремо не обмежено
- 5.2 | 1 | evidence/reports/build.json: читання control заборонено; egress агента не обмежено
- 5.3 | 2 | engine/evaluate.test.mjs: погодження одного хешу не діє для іншого
- 5.4 | 1 | engine/context.mjs: хеші контракту й рушія у звіті; окремого рев'ю CI та залежностей немає
- 6.1 | 2 | evidence/reports/build.json і rejected.json: ID, час, статус кожної перевірки
- 6.2 | 2 | evidence/reports/waiting-human.json: хеш вимоги, кандидата, тести й рев'ю в одному записі
- 6.3 | 1 | evidence/reports/build.json: вартість усіх спроб, невідома позначена н/д; ціну прийнятої зміни не рахуємо
- 6.4 | 1 | factory.mjs status: останні запуски; відкатів і зведеної панелі немає
- 7.1 | 2 | engine/contract.test.mjs: змішана зміна й невідомий файл отримують суворіший рівень
- 7.2 | н/з | Фабрика нічого не розгортає, реліз поза межами
- 7.3 | 0 |
- 8.1 | н/з | Одна задача одночасно, черги рев'ю немає
- 8.2 | 0 |
- 8.3 | 1 | evidence-factory/README.md: механізми й межі довіри; відповідальних за кожне обмеження не названо
- 9.1 | 0 |
- 9.2 | 2 | engine/build.test.mjs: рев'юер не міг знайти файли, додано regression test
- 9.3 | 0 |
- 9.4 | 1 | evidence-factory/contract.json: тип command не залежить від мови; другого адаптера не випробувано

**Рішення:** довіряємо фабриці писати код і відхиляти дефекти на навчальних даних. Вимогу, кандидата високого ризику та реліз вирішує людина. Наступний експеримент: вимкнути приховані приклади в тестовій копії рушія й подивитися, яку помилку буде пропущено.
