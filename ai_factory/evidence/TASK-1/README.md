# TASK-1 · докази фабрики

Проєкт `feedback-site` · база `59ab876893f5` · стан **RELEASED** · випущено `e62b778a46df` → merge `f1c9f255d651`

Згенеровано `python3 factory.py export` з `runs/` (не публікується). Holdout і секрети замасковано; експорт автоматично перевірено на витоки.

## Перевірки

| № | commit | ревізія | оцінювач | публічні | holdout | вердикт |
|---|---|---|---|---|---|---|
| 1 | `6fb6e8eb31f7` | r1 | v1 | 8/8 | 20/23 | **REJECTED** |
| 2 | `c04b0b961680` | r1 | v1 | 8/8 | 21/23 | **REJECTED** |
| 3 | `91bb761e6e3f` | r1 | v1 | 8/8 | 21/23 | **REJECTED** |
| 4 | `91bb761e6e3f` | r1 | v2 | 8/8 | 23/23 | **ACCEPTED** |
| 5 | `6fb6e8eb31f7` | r1 | v2 | 8/8 | 22/23 | **REJECTED** |
| 6 | `91bb761e6e3f` | r1 | v2 | 8/8 | 23/23 | **ACCEPTED** |
| 7 | `e62b778a46df` | r2 | v1 | 9/9 | 22/22 | **ACCEPTED** |
| 8 | `eed731df00ef` | r2 | v1 | 9/9 | 21/22 | **REJECTED** |
| 9 | `e62b778a46df` | r2 | v1 | 9/9 | 22/22 | **ACCEPTED** |

## Хронологія

| час (UTC) | етап | роль | статус | SHA |
|---|---|---|---|---|
| 2026-12-19T17:43:27 | NEW | controller | ok | 59ab876893f5 |
| 2026-12-19T17:52:31 | REQUIREMENT_APPROVED | human | approved | 1a54ce73a970 |
| 2026-12-19T23:57:21 | TEST_AUTHOR | test_author | started |  |
| 2026-12-19T23:58:36 | TESTS_WRITTEN | test_author | ok |  |
| 2026-12-19T23:58:36 | TESTS_FROZEN | controller | ok | 066ac9e0ac11 |
| 2026-12-20T00:21:09 | IMPLEMENTER | implementer | started |  |
| 2026-12-20T00:21:37 | CHECKING | checker | started | 6fb6e8eb31f7 |
| 2026-12-20T00:21:48 | REJECTED | checker | REJECTED | 6fb6e8eb31f7 |
| 2026-12-20T00:21:48 | IMPLEMENTED | implementer | REJECTED | 6fb6e8eb31f7 |
| 2026-12-20T00:21:48 | IMPLEMENTER | implementer | started |  |
| 2026-12-20T00:22:23 | CHECKING | checker | started | c04b0b961680 |
| 2026-12-20T00:22:34 | REJECTED | checker | REJECTED | c04b0b961680 |
| 2026-12-20T00:22:34 | IMPLEMENTED | implementer | REJECTED | c04b0b961680 |
| 2026-12-20T00:22:34 | IMPLEMENTER | implementer | started |  |
| 2026-12-20T00:23:08 | CHECKING | checker | started | 91bb761e6e3f |
| 2026-12-20T00:23:18 | REJECTED | checker | REJECTED | 91bb761e6e3f |
| 2026-12-20T00:23:18 | IMPLEMENTED | implementer | REJECTED | 91bb761e6e3f |
| 2026-12-20T00:23:18 | ESCALATED | controller | limit |  |
| 2026-12-20T00:34:35 | CHECKING | checker | started | 91bb761e6e3f |
| 2026-12-20T00:34:35 | TAMPERED | checker | TAMPERED | 91bb761e6e3f |
| 2026-12-20T00:42:11 | EVALUATOR_CHANGED | human | approved | 066ac9e0ac11 |
| 2026-12-20T00:42:11 | TESTS_FROZEN | controller | ok | 066ac9e0ac11 |
| 2026-12-20T00:42:19 | CHECKING | checker | started | 91bb761e6e3f |
| 2026-12-20T00:42:30 | ACCEPTED | checker | ACCEPTED | 91bb761e6e3f |
| 2026-12-20T00:42:52 | CHECKING | checker | started | 6fb6e8eb31f7 |
| 2026-12-20T00:43:03 | REJECTED | checker | REJECTED | 6fb6e8eb31f7 |
| 2026-12-20T00:43:04 | CHECKING | checker | started | 91bb761e6e3f |
| 2026-12-20T00:43:14 | ACCEPTED | checker | ACCEPTED | 91bb761e6e3f |
| 2026-12-20T00:59:13 | REVIEWER | reviewer | started |  |
| 2026-12-20T01:00:00 | REVIEWED | reviewer | CHANGES_REQUESTED | 91bb761e6e3f |
| 2026-12-20T01:14:57 | REVISION_ARCHIVED | controller | ok |  |
| 2026-12-20T01:14:57 | REQUIREMENT_APPROVED | human | approved | 33e4d1eed15e |
| 2026-12-20T01:15:48 | TEST_AUTHOR | test_author | started |  |
| 2026-12-20T01:17:55 | TESTS_WRITTEN | test_author | ok |  |
| 2026-12-20T01:17:55 | TESTS_FROZEN | controller | ok | a0416b9497ff |
| 2026-12-20T01:19:26 | IMPLEMENTER | implementer | started |  |
| 2026-12-20T01:19:57 | CHECKING | checker | started | e62b778a46df |
| 2026-12-20T01:20:07 | ACCEPTED | checker | ACCEPTED | e62b778a46df |
| 2026-12-20T01:20:07 | IMPLEMENTED | implementer | ACCEPTED | e62b778a46df |
| 2026-12-20T01:21:51 | REVIEWER | reviewer | started |  |
| 2026-12-20T01:23:05 | REVIEWED | reviewer | REVIEW_PASSED | e62b778a46df |
| 2026-12-20T01:34:29 | RELEASED | human | approved | e62b778a46df |
| 2026-12-20T01:36:41 | PREVIEW | human | started | e62b778a46df |
| 2026-12-20T01:38:10 | PREVIEW | human | started | e62b778a46df |
| 2026-12-20T01:39:13 | CHECKING | checker | started | eed731df00ef |
| 2026-12-20T01:39:22 | REJECTED | checker | REJECTED | eed731df00ef |
| 2026-12-20T01:39:23 | CHECKING | checker | started | e62b778a46df |
| 2026-12-20T01:39:33 | ACCEPTED | checker | ACCEPTED | e62b778a46df |
| 2026-12-20T01:41:43 | REVIEWER | reviewer | started |  |
| 2026-12-20T01:42:17 | REVIEWED | reviewer | CHANGES_REQUESTED | eed731df00ef |
| 2026-12-20T16:56:39 | REVIEWER | reviewer | started |  |
| 2026-12-20T16:57:13 | REVIEWED | reviewer | CHANGES_REQUESTED | eed731df00ef |
| 2026-12-20T16:58:21 | ROLLBACK_DRILL | controller | ok | f1c9f255d651 |

## Holdout (без вмісту)

- поточний хеш vault: `d40473618d7bb8c6` · версія оцінювача v1 · ревізія вимоги r2
- кількість прихованих тестів за ревізіями: [23, 22]
- вміст доступний викладачу приватно на запит

## Вартість

- оцінка Claude Code (підписка, не рахунок): **$1.84** за всі сесії, включно з невдалими
- прийнятих змін: 1 → на одну ≈ $1.84
- не враховано: час людини, локальний CPU для Docker
