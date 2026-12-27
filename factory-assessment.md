# Самооцінка фабрики · COUPON-01

Клас змін: одна чиста функція `applyCoupon`. Шляхи від кореня репозиторію. Бал 2 стоїть лише там, де відмову вже бачили на контрольній помилці.

## 1. Намір
- 1.1 | 2 | coupon-factory/factory.test.mjs, тест «stale approval is not earned»: зміна хеша вимоги дає NOT_EARNED
- 1.2 | 1 | coupon-factory/control/evaluate.mjs: порожній або закороткий набір дає NOT_EARNED, окремого досліду «забрати перевірку до генерації» немає
- 1.3 | 0 |

## 2. Контекст
- 2.1 | 1 | coupon-factory/target/task.md, approval.json і README.md; запуск із чистої копії окремо не фіксували
- 2.2 | 1 | coupon-factory/README.md: виконавцю лише target/task.md, coupon.mjs і public.test.mjs
- 2.3 | 1 | coupon-factory/runs: JSON-звіти поза чатом; переривання й відновлення без повторного релізу не перевіряли
- 2.4 | 2 | coupon-factory/factory.test.mjs, тест «reviewer packet excludes author notes and holdout»: пакет має лише task, candidate, public; брудний пакет із maker відхилено

## 3. Керування
- 3.1 | 1 | coupon-factory/factory.mjs: вердикт ставить evaluate, ACCEPTED лишає WAIT_FOR_HUMAN; фальшиве «done» окремо не ганяли
- 3.2 | 2 | coupon-factory/factory.test.mjs, тест «cheap static failure short-circuits later gates»: process зупиняє holdout і review
- 3.3 | 1 | coupon-factory/factory.mjs і evaluate.mjs: файл STOP дає NOT_EARNED, тайм-аут 3 с; ліміту спроб і бюджету $0.50 у коді немає

## 4. Перевірка
- 4.1 | 2 | coupon-factory/control/evaluate.mjs: точне порівняння payable і applied до будь-якої моделі
- 4.2 | 1 | coupon-factory/control/holdout.json і README.md: holdout не в target/; проби читання й витоку в retry немає
- 4.3 | 1 | coupon-factory/factory.test.mjs, тест «missing approval, stop or missing candidate cannot pass»; дослід «вилучити звіт» не робили
- 4.4 | 2 | coupon-factory/factory.test.mjs, тест «independent reviewer reproduces the known repeat defect»: broken.mjs public 2/2, рев’юер відтворив SAVE10 двічі → 800, контролер підтвердив, REJECTED
- 4.5 | 2 | coupon-factory/factory.test.mjs, тест «public green does not imply acceptance»: broken.mjs public 2/2, holdout 2/4, REJECTED
- 4.6 | 1 | coupon-factory/target/public.test.mjs: агент бачить лише публічні приклади
- 4.7 | 2 | coupon-factory/control/evaluate.mjs: заборона import, process, eval, fetch; контрольний файл із process відхилено на static

## 5. Довіра
- 5.1 | 1 | coupon-factory/control/evaluate.mjs: кандидат стартує з порожнім env; живої ролі агента не було
- 5.2 | 1 | coupon-factory/control/evaluate.mjs: Node --permission дозволяє читати лише файл кандидата; проби доступу до control/ у журналі немає
- 5.3 | 2 | coupon-factory/factory.mjs: чужий SHA дає RELEASE_REFUSED; навіть ACCEPTED лишає WAIT_FOR_HUMAN
- 5.4 | 0 |

## 6. Прозорість
- 6.1 | 1 | JSON у coupon-factory/runs: id, started, maker, verdict; окремого журналу кожного етапу з роллю немає
- 6.2 | 1 | coupon-factory/runs/demo: SHA на index.html відкриває JSON-звіт; повного ланцюжка diff і рев’ю немає
- 6.3 | 2 | coupon-factory/factory.mjs: сума включає відмови, нуль прийнятих дає «н/д», невідома ціна не замінюється нулем
- 6.4 | 1 | coupon-factory/runs/demo/index.html: приймання, відмови й час є; відкатів на панелі немає

## 7. Автономія
- 7.1 | 0 |
- 7.2 | 0 |
- 7.3 | 0 |

## 8. Люди
- 8.1 | 0 |
- 8.2 | 0 |
- 8.3 | 1 | coupon-factory/README.md: реліз дозволяє лише людина для конкретного SHA

## 9. Еволюція
- 9.1 | 1 | coupon-factory/approval.json містить хеші evaluate.mjs і reviewer.mjs: зміна checker або рев’юера скасовує погодження
- 9.2 | 2 | coupon-factory/control/holdout.json, кейс holdout-repeat: повтор SAVE10 став постійною перевіркою
- 9.3 | 0 |
- 9.4 | 0 |

**Рішення:** зараз довіряємо відмові на повторне застосування SAVE10, незалежному відтворенню цього дефекту рев’юером, скасуванню старого погодження, зупинці через STOP і забороні релізу чужого SHA. Людина лишається на погодженні вимоги й дозволі релізу. Наступний дослід, який змінить межу: живий рев’юер-модель в окремій сесії на тому самому чистому пакеті.
