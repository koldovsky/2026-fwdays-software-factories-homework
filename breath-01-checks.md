# BREATH-01 · Перевірки для 1.1, 1.2 і 2.1

Фабрика `greyGroot/inhale-factory` на коміті `80e95324a7dd5d96b9b2e0a3a419c9dc24de5a3f`. Проби запускали після live у тимчасовому клоні на копіях погоджених матеріалів.

## 1.1 · Людина погоджує вимогу

`approval.json` зберігає ім’я власника та SHA картки й кейсів. Змінили межу в `domain/task.md` з 30 на 29 після погодження. Повторний `run` зі старим погодженням завершився кодом 1.

```text
Prepared cases or contract have changed
verdict=NOT_EARNED, stages=[], candidates=[]
```

## 1.2 · Кожна вимога має перевірку

Приклади відповідності. `public-example` звіряє фази 1:2:1:2, цикл і округлення. `exact-fit-single-cycle` звіряє точний збіг. Кейси `minutes-not-whole`, `unit-invalid-step` і `unit-null-type` перевіряють `RangeError`. Вилучили `exact-fit-single-cycle` з копії погодженого holdout. Повторний `run` дав код 1 і той самий `NOT_EARNED` до перевірок і викликів моделей. Контролер перевіряє хеш усього набору. Відповідність вимог кейсам звіряється вручну.

## 2.1 · Рішення живуть у репозиторії

Чистий клон з GitHub на вказаному коміті. Node.js 24, без моделей.

```text
REPRODUCED 5ced8614-e137-498e-810a-3a01eccd9500
fixture    REJECTED  public 10/10  holdout 11/15
attempt-1 ACCEPTED  public 10/10  holdout 15/15
```

## Як повторити

1. Клонуйте [фабрику](https://github.com/greyGroot/inhale-factory/tree/80e95324a7dd5d96b9b2e0a3a419c9dc24de5a3f) і перейдіть на вказаний коміт. Виконайте `node factory.mjs replay --store evidence/breath-01 --from 3ccb3deb-087e-46bb-9891-dae52f99e18c`.
2. В окремому тимчасовому каталозі підготуйте сховище з підкаталогом `1e45bc4d-b3bb-42d3-aaa8-2393b532ffec`. Скопіюйте туди `approval.json` і `run.json` з однойменного пакета підготовки та `public.json` і `holdout.json` з пакета live `3ccb3deb-087e-46bb-9891-dae52f99e18c`.
3. Для 1.1 змініть картку в тимчасовому клоні. Для 1.2 відновіть картку й вилучіть один кейс у тимчасовому сховищі. Для кожної проби виконайте `node factory.mjs run --store "$STORE" --prepared 1e45bc4d-b3bb-42d3-aaa8-2393b532ffec --target "$EMPTY_TARGET"`, де `STORE` вказує на тимчасове сховище, а `EMPTY_TARGET` на шлях, якого не існує. Контрольна копія з незмінними матеріалами доходить до перевірки fixture і зупиняється при створенні worktree. Змінені копії зупиняються раніше, на звірці погодження.
