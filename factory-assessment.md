# Самооцінка фабрики · RAG-01 · Чанкер тексту для RAG

Клас змін: одна чиста функція без залежностей. Шляхи вказано від кореня гілки. Тести: chunk-factory/factory.test.mjs, їх вивід: chunk-factory/evidence/tests.log.

## 1. Намір
- 1.1 | 2 | chunk-factory/factory.test.mjs: зміна task.md після погодження дає BLOCKED. Хеші в chunk-factory/contract/approval.json
- 1.2 | 2 | chunk-factory/factory.test.mjs: вимогу R7 без тесту не можна погодити
- 1.3 | 0 |

## 2. Контекст
- 2.1 | 1 | chunk-factory/README.md: перевірку повторено з чистого клону. Приватного набору в клоні немає
- 2.2 | 1 | chunk-factory/factory.mjs, buildLoop: агент отримує лише task.md, public.json і chunk.mjs
- 2.3 | 1 | chunk-factory/evidence/journal.jsonl: стан поза чатом. Відновлення перерваного запуску немає
- 2.4 | 1 | chunk-factory/agents.mjs, review: рев’юер бачить тільки вимоги й код, без пояснень автора

## 3. Керування
- 3.1 | 2 | chunk-factory/factory.test.mjs: агент каже done без змін, вердикт REJECTED
- 3.2 | 2 | chunk-factory/factory.test.mjs: на дефекті рев’юер не стартує, 0 викликів моделі
- 3.3 | 2 | chunk-factory/factory.test.mjs: STOP, ескалація після двох спроб, тайм-аут циклу. Відмову за бюджетом $0.50 не випробувано

## 4. Перевірка
- 4.1 | 2 | chunk-factory/evidence/session.log: дефект відхилено точним порівнянням, 10/12, без моделі
- 4.2 | 2 | chunk-factory/factory.test.mjs: читання приватного набору дає EPERM, у retry потрапляє лише кількість
- 4.3 | 2 | chunk-factory/factory.test.mjs: немає результату виконання або рев’ю — NOT_EARNED
- 4.4 | 2 | chunk-factory/evidence/review-control.json: рев’юер знайшов дефект, контролер відтворив контрприклад
- 4.5 | 2 | chunk-factory/evidence/pipeline.log: модульні тести зелені, наскрізний ловить дефект індексатора. Код: chunk-factory/checker/pipeline.mjs, chunk-factory/pipeline.test.mjs
- 4.6 | 1 | chunk-factory/checker/gates.mjs: після відмови агент бачить деталі лише публічних тестів. Сам запускати код не може
- 4.7 | 1 | chunk-factory/checker/gates.mjs, format: імпорти й файли понад 8 КБ відхиляються. Інших правил немає

## 5. Довіра
- 5.1 | 1 | chunk-factory/agents.mjs: агент без приватних даних і мережевих інструментів. Процес Claude Code має вихід до API
- 5.2 | 1 | chunk-factory/factory.test.mjs: EPERM на контрольний файл, контейнер без мережі. Egress процесу агента не обмежено
- 5.3 | 2 | chunk-factory/evidence/session.log: дозвіл для іншого SHA дає RELEASE DENIED. Особа того, хто дозволяє, не автентифікується
- 5.4 | 1 | chunk-factory/factory.mjs, LOCKED: зміна перевірки скасовує погодження. Захищеного рев’ю в CI немає

## 6. Прозорість
- 6.1 | 1 | chunk-factory/evidence/journal.jsonl: ID, час, роль і статус етапів
- 6.2 | 1 | chunk-factory/evidence/runs/33a68574-9a3e-4f7c-9b77-f40822c65fde/report.json: за ID є diff, перевірки, рев’ю та вердикт
- 6.3 | 1 | chunk-factory/dashboard.mjs: витрати всіх викликів, без прийнятих змін «не визначено». Платної невдалої спроби ще не було
- 6.4 | 1 | chunk-factory/evidence/index.html: приймання, відмови й ціна, сирий журнал поруч у journal.jsonl. Відкатів немає

## 7. Автономія
- 7.1 | 0 |
- 7.2 | 0 |
- 7.3 | 1 | chunk-factory/evidence/stability.log: 10 повторів на незміненому коді, 10 однакових результатів

## 8. Люди
- 8.1 | 0 |
- 8.2 | 0 |
- 8.3 | 1 | chunk-factory/README.md: таблиця «Обмеження, механізми, відповідальні»

## 9. Еволюція
- 9.1 | 0 |
- 9.2 | 2 | chunk-factory/evidence/regression-init.log: контейнер не зупиняв нескінченний цикл, без виправлення новий тест падає
- 9.3 | 2 | chunk-factory/factory.test.mjs: експеримент, без приватного набору дефект проходить
- 9.4 | 0 |

**Рішення.** Зараз фабриці можна довірити відсів одиничних чистих функцій із точними прикладами. Людина погоджує вимоги та дозволяє реліз. Наступний експеримент: окрема віртуальна машина для агента з обмеженим egress.
