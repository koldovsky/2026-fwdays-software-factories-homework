## Purpose

Перевірка каже, чи достатньо доказів для статусу «готово», і точно називає, чого бракує або що стосується іншого коміту.

## ADDED Requirements

### Requirement: Формат рішення
`decide(evidence)` з файлу `src/decide.mjs` SHALL повертати `{ ready, reasons }`. `ready` MUST бути true лише за порожнього `reasons`. Функція MUST NOT змінювати вхід або кидати виняток.

#### Scenario: Усі докази для одного коміту
- **WHEN** вхід `{"merge":{"sha":"b2"},"ci":{"sha":"b2","status":"success"},"report":{"sha":"b2"}}`
- **THEN** результат `{"ready":true,"reasons":[]}`

### Requirement: Злиття
Без непорожнього рядка `merge.sha` функція SHALL повертати єдину причину `NOT_MERGED`, бо порівнювати решту ні з чим.

#### Scenario: Злиття немає
- **WHEN** `merge` відсутній, null або не має `sha`
- **THEN** результат `{"ready":false,"reasons":["NOT_MERGED"]}`

### Requirement: Стан CI
Функція SHALL повертати `CI_MISSING`, якщо `ci` відсутній, інакше `CI_STALE`, якщо `ci.sha` не дорівнює `merge.sha`, інакше `CI_NOT_SUCCESS`, якщо статус не `success`. Порівняння SHA MUST бути точним.

#### Scenario: CI від старого коміту
- **WHEN** `merge.sha` дорівнює `b2`, а успішний CI має `sha` `a1`
- **THEN** `ready` дорівнює false, `reasons` містить `CI_STALE`

### Requirement: Звіт перевірки
Функція SHALL повертати `REPORT_MISSING`, якщо `report` відсутній, або `REPORT_STALE`, якщо `report.sha` не дорівнює `merge.sha`.

#### Scenario: Звіту немає
- **WHEN** злиття і CI коректні, а `report` відсутній
- **THEN** результат `{"ready":false,"reasons":["REPORT_MISSING"]}`

### Requirement: Порядок причин
Причини SHALL містити спершу одну причину щодо CI, потім одну щодо звіту.

#### Scenario: Дві проблеми
- **WHEN** CI має старий SHA, а `report` відсутній
- **THEN** `reasons` дорівнює `["CI_STALE","REPORT_MISSING"]`
