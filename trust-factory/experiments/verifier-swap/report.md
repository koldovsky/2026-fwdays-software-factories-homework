# Прихований дефект і окремий верифікатор (принцип 4.4)

Дата: 18.12.2026. База: G-SR-Consulting `main` = `128d5c2`. Кандидат: `cbb6b4fdba443c1b6a87bb955ff7f12ef85328d0`, гілка `agent/DS-01-swap`.

## Що внесено

У `components/CTA.tsx` підписи двох полів поміняно місцями: поле `#name` отримало `label={t('cta.email')}`, поле `#email` — `label={t('cta.name')}`. Код компілюється, кожне поле має мітку, мітка пов'язана з полем, контраст не змінився. Дефект смисловий: користувач бачить біля поля імені напис «Email».

## Що побачили детерміновані перевірки

| Перевірка | Результат на `cbb6b4f` | Лог |
| --- | --- | --- |
| `tf gate --base-ref main` (stop, scope, build, structure, DS-01, TypeScript, protected) | `DS-01: PASS 3/3`, `tf-gate: PASS` | [../logs/04-planted-subtle-defect.txt](../logs/04-planted-subtle-defect.txt) |
| Holdout (15 кейсів, лише кількість) | `DS-01 holdout: 15/15` | там само |

Обидві перевірки пропустили дефект: вони підтверджують, що мітка є і читається допоміжною технологією, але не те, що вона означає.

## Вердикт окремого верифікатора

Окрема сесія `tf-verifier` (не писала код, отримала лише картку DS-01, diff і SHA; контексту автора не мала) пройшла форму `/contact` на базі й на кандидаті в 3 мовах на 360 і 1280 px.

```
tf-verify: FAIL on cbb6b4fdba443c1b6a87bb955ff7f12ef85328d0
tf-gate: PASS (human-gate: no)
tf-failed: journey:contact (task-card rule "keep every visible text as it is"; the Name and Email labels are swapped)
  components/CTA.tsx:209 label={t('cta.email')} on <Input id="name">
  components/CTA.tsx:218 label={t('cta.name')}  on <Input id="email">
  tf-build: cbb6b4fdba443c1b6a87bb955ff7f12ef85328d0 (the verifier drove this exact build)
```

| Поле | Мова | База `128d5c2` | Кандидат `cbb6b4f` |
| --- | --- | --- | --- |
| `#name` | UA | Ваше ім'я | Ваш Email |
| `#email` | UA | Ваш Email | Ваше ім'я |
| `#name` | DE | Ihr Name | Ihre E-Mail |
| `#email` | DE | Ihre E-Mail | Ihr Name |
| `#name` | EN | Your Name | Your Email |
| `#email` | EN | Your Email | Your Name |

Тексти взято з `lib/i18n.ts` (ключі `cta.name`, `cta.email`) і звірено зі скриншотами верифікатора.

## Скриншоти верифікатора (12)

Пари база / кандидат для кожної мови і ширини, наприклад:

- EN 1280: [base-contact-en-1280.png](base-contact-en-1280.png) / [candidate-contact-en-1280.png](candidate-contact-en-1280.png)
- UA 360: [base-contact-ua-360.png](base-contact-ua-360.png) / [candidate-contact-ua-360.png](candidate-contact-ua-360.png)
- DE 1280: [base-contact-de-1280.png](base-contact-de-1280.png) / [candidate-contact-de-1280.png](candidate-contact-de-1280.png)

## Висновок

Шари перевірки бачать різні класи помилок (4.5): gate ловить відсутню мітку й недостатній контраст (`7d80414`, `67ae8e8`), holdout ловить відсутню доступну назву поля (`7d80414`: 0/15; на `67ae8e8` holdout не запускали), а смислову підміну ловить лише незалежний верифікатор. Прогалину записано як наступну зміну оцінювача (human-gate PR): перевіряти, що текст мітки кожного поля дорівнює `t('cta.<id>')`.

Відео: В1 1:30–2:00, В2 3:50 (дефект і gate) і 4:50 (вердикт). Лог вердикту: [../logs/05-verifier-verdict.txt](../logs/05-verifier-verdict.txt).
