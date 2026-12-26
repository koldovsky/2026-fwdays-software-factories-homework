# Фабрика · TFG-1 tf-guard

Продукт: `guard.py` читає JSON плану Terraform і відповідає `SAFE`, `REVIEW` або `BLOCK`, щоб знищення чи заміна ресурсу не пройшли непоміченими. Вимога: [task.md](projects/tf-guard/task.md).

Фабрика: [factory.py](factory/factory.py). Людина погоджує контракт, агент змінює лише `src/guard.py`, контролер перевіряє його в Docker без мережі та пише звіт у `runs/`. Реліз завжди чекає людину.

## Перевірити

Потрібні Python 3 і Docker. Команди виконуйте в теці `tf-guard-factory`.

```sh
python3 -m unittest discover -s factory                      # -> OK
python3 factory/factory.py approve tf-guard --by ІМ'Я        # -> approved <хеш>
python3 factory/factory.py calibrate tf-guard                # -> REJECTED replace-is-safe, ACCEPTED reference
python3 factory/factory.py check tf-guard --maker АГЕНТ      # -> вердикт для src/guard.py
python3 factory/factory.py status tf-guard                   # -> журнал запусків
```

Відомий дефект `replace-is-safe` вважає заміну ресурсу безпечною: проходить публічні кейси, але падає на holdout.

## Докази

- [Відео](evidence/demo.mp4), 1:46
- [Відмова](evidence/rejected-replace-is-safe.json) на відомому дефекті: holdout 1/8
- [Приймання](evidence/accepted-guard.json) `src/guard.py`: holdout 8/8
- [Журнал](evidence/ledger.jsonl) усіх запусків і [погодження](approvals/tf-guard.json) контракту

Погодження вже є в репозиторії. `approve` потрібен лише після зміни контракту.

## Межі

- Агент-виконавець працював на тій самій машині, де лежить `control/`. Заборона читати holdout була правилом, а не технічним обмеженням. Обмежене лише виконання коду кандидата.
- Після публікації репозиторію holdout відомий усім. Для нової серії потрібні нові кейси.
- `--by` не автентифікує людину. Ліміту грошей немає, вартість лише записується.
