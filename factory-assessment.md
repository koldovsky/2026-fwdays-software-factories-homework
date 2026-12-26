# Самооцінка фабрики · TFG-1 tf-guard

Клас змін: зміна одного файла `guard.py`. Тести названо за `tf-guard-factory/factory/test_factory.py`.

- 1.1 | 2 | tf-guard-factory/factory/test_factory.py: test_changed_requirement_voids_approval
- 1.2 | 1 | tf-guard-factory/factory/factory.py: порожній набір кейсів дає NOT_EARNED, окремого тесту немає
- 1.3 | 0
- 2.1 | 1 | tf-guard-factory/README.md: вимога, кейси й контролер у репозиторії, тести, calibrate і check пройшли в чистому git clone
- 2.2 | 1 | tf-guard-factory/projects/tf-guard/task.md: одна коротка картка задачі
- 2.3 | 1 | tf-guard-factory/factory/factory.py: стан у runs/tf-guard/ledger.jsonl, відновлення після збою не перевірено
- 2.4 | 0
- 3.1 | 1 | tf-guard-factory/factory/factory.py: вердикт ставить evaluate(), а не виконавець
- 3.2 | 2 | tf-guard-factory/factory/test_factory.py: test_extra_file_is_rejected_before_any_container
- 3.3 | 1 | tf-guard-factory/factory/test_factory.py: test_attempt_limit, test_timeout_is_not_a_rejection, test_stop_file; ліміту грошей немає
- 4.1 | 2 | tf-guard-factory/factory/test_factory.py: test_calibration_catches_known_defect_on_holdout, точне порівняння JSON
- 4.2 | 1 | tf-guard-factory/factory/test_factory.py: test_changed_holdout_voids_approval; читання holdout виконавцем технічно не заборонене
- 4.3 | 1 | tf-guard-factory/factory/test_factory.py: test_uncalibrated_checker_is_refused; вилучення звіту не перевірено
- 4.4 | 0
- 4.5 | 2 | tf-guard-factory/factory/test_factory.py: test_calibration_catches_known_defect_on_holdout; дефект проходить public, його ловить holdout
- 4.6 | 1 | tf-guard-factory/projects/tf-guard/public/cases.json: публічні кейси без доступу до еталона
- 4.7 | 0
- 5.1 | 1 | tf-guard-factory/factory/test_factory.py: test_candidate_has_no_network; стосується коду кандидата, не самого агента
- 5.2 | 1 | tf-guard-factory/factory/factory.py: у контейнер монтується лише знімок кандидата, мережі немає; агент не ізольований
- 5.3 | 1 | tf-guard-factory/factory/test_factory.py: test_accepted_candidate_still_waits_for_human; механізму дозволу релізу для SHA немає
- 5.4 | 1 | tf-guard-factory/factory/factory.py: контролер входить у хеш контракту, образ закріплено за digest; окремого рев'ю немає
- 6.1 | 1 | tf-guard-factory/factory/factory.py: report.json містить ID, час, виконавця, SHA і вердикт
- 6.2 | 1 | tf-guard-factory/factory/factory.py: звіт пов'язує TFG-1, SHA кандидата і кейси; рев'ю немає
- 6.3 | 0
- 6.4 | 1 | tf-guard-factory/factory/factory.py: команда status показує приймання й відмови, відкатів немає
- 7.1 | 0
- 7.2 | 0
- 7.3 | 0
- 8.1 | 0
- 8.2 | 0
- 8.3 | 0
- 9.1 | 1 | tf-guard-factory/factory/factory.py: зміна контролера скасовує погодження і калібрування
- 9.2 | 0
- 9.3 | 2 | tf-guard-factory/factory/test_factory.py: test_blind_checker_fails_calibration; без holdout дефект проходить
- 9.4 | 0

**Рішення:** фабриці довіряємо відхиляти кандидатів; контракт і реліз лишаються за людиною. Наступний експеримент: запускати агента в середовищі без доступу до `control/`.
