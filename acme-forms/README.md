# Acme Forms · FORM-01: форма оплати з компонентів Acme UI

Домашнє завдання Fwdays «Програмні фабрики», шлях «Власний». Фабрика на рушії [project-factory-next](https://github.com/koldovsky/project-factory-next) (PFN, коміт `d4a41e2`). Агент Claude Code збирає форму оплати карткою **з готової бібліотеки компонентів Acme UI** на чистому HTML/CSS/ES-модулях. Незалежні запечатані перевірки вирішують, чи прийняти результат.

**Одна вимога, один клас змін:** зібрати затверджений макет компактної форми картки (ім'я, номер, термін дії, CVC) з компонентів Acme UI. Власний CSS дозволений лише для розкладки. Валідація має бути точною, доступність перевіряється. Без мережі й без справжньої оплати.

Відео: https://youtu.be/oPlss_15Qw0 · самооцінка: [../factory-assessment.md](../factory-assessment.md) · докази: [proof-pack.md](proof-pack.md)

## Контекст: міні-версія робочого процесу

Це зменшена модель системи, яку я вже використовую в роботі: на вхід надходить посилання на макет у Figma, агент збирає екран з компонентів дизайн-системи, а перевірки не дають прийняти результат, що порушує правила системи або розходиться з макетом. Код і матеріали робочого проєкту сюди не потрапили: бібліотеку Acme UI, правила, перевірки й контракт написано з нуля для цього завдання.

| Робоча система | Ця міні-версія |
| --- | --- |
| посилання на макет у Figma | PNG-експорт кадру + бриф у `candidate/design-inputs/`, щоб рецензенту не був потрібен доступ до Figma |
| компоненти дизайн-системи | Acme UI 1.0.0: 9 компонентів, `acme-ui/registry.json` |
| правила дизайн-системи | `ds-lint` (токени, сітка 4px, без сирих кольорів) + `ds-components` (лише компоненти бібліотеки, CSS тільки для розкладки) |
| відповідність макету | `visual`: пікселі, геометрія, landmarks, шрифти, axe |
| багато екранів і брейкпоінтів | одна форма, один viewport 328×620 |

Мета міні-версії — показати на одному екрані механізм фабрики: вимогу зафіксовано до запуску, агент обмежений, перевірка незалежна, а помилка, яку не видно на око (кнопка-двійник замість компонента), блокує приймання.

## Результат

| Затверджений макет | Що зібрав агент (`video-agent-1`) | Помилки валідації |
| --- | --- | --- |
| <img src="control/references/card--form.png" width="240" alt="Макет форми"> | <img src="evidence/runs/video-agent-1/attempt-1/visual/card--form.actual.png" width="240" alt="Форма, зібрана агентом"> | <img src="evidence/runs/video-agent-1/attempt-1/ui/ui-empty-submit.png" width="240" alt="Порожня відправка"> |

Усі вердикти отримано на одному запечатаному контролі, `policyDigest` `f80faafe3df56821a6bb2b5aa3235f051cd9be691e00fd4d0a1d268fa1259598`.

| Запуск | Що | Кандидат | Вердикт |
| --- | --- | --- | --- |
| `video-agent-1` | агент Claude Code, спроба 1 з 2, 62 с, 12 ходів, $0.25 | `9bf6b5dd…` | **ACCEPTED**, 5 з 5 перевірок |
| `demo-custom-button-142152` | код агента, у якому кнопку `acme-button` замінено візуально ідентичною `.btn` | `9984b278…` | **REJECTED** на `ds-components` (`required-components`, `layout-only-css`) |
| `demo-library-edit-142152` | код агента з «підправленою» бібліотекою: кнопка 48 → 52px | `ec983631…` | **REJECTED** на `ds-components` (`library-unchanged`) |
| `demo-agent-142152` | той самий код агента ще раз, у демо | `9bf6b5dd…` | ACCEPTED |
| `review-defect-expiry` | копія коду агента для рев'ю в чистому контексті: `>=` → `>`, картка поточного місяця відхиляється | `08c149b1…` | **REJECTED** на `logic/expiry`; рецензент незалежно спростував її ([review/report.md](review/report.md)) |

Калібрування до запуску агента, на тому самому digest: правильна версія проходить, кожна зламана падає на своєму шарі.

| Варіант | Де падає |
| --- | --- |
| `good` | ACCEPTED |
| `bad-luhn` | `logic`: Luhn замінено перевіркою довжини |
| `bad-custom-button` | `ds-components`: власна кнопка замість компонента |
| `bad-library-edit` | `ds-components`: змінено файл бібліотеки |
| `bad-layout` | тільки `visual`: зайві 20px перед кнопкою (CSS «законний», лише розкладка) |
| `bad-font` | тільки `visual`: шрифт не завантажився |

Сирі записи контролера (`run.json`, `evidence.json`, скриншоти, trace агента) лежать у [evidence/](evidence/). Абсолютні шляхи там замінено на `<workspace>` скриптом [scripts/export-evidence.sh](scripts/export-evidence.sh).

### Таймкоди відео
| Час | Що видно |
| --- | --- |
| 00:25 | бібліотека Acme UI: компоненти й правило «CSS лише для розкладки» |
| 00:50 | затверджений макет |
| 00:59 | вимоги R1–R7 → перевірки, порядок перевірок, межі |
| 01:17 | перевірка `ds-components` |
| 01:35 | печатка контролю й `validate` |
| 01:46 | дашборд: запусків ще немає |
| 01:54 | робоча папка агента без коду |
| 01:58 | запуск агента |
| 03:06 | ACCEPTED, 5 з 5, `release authorized: false` |
| 03:29 | форма в браузері: помилки й успішна відправка |
| 04:02 | дві зламані копії коду агента → REJECTED тією самою перевіркою |
| 04:47 | Factory Control Room: запуски, вартість, trace |
| 04:57 | підсумок |

## Як влаштовано

```
acme-ui/             бібліотека Acme UI 1.0.0: components.css + registry.json (компоненти, класи, дозволені layout-властивості)
control/             запечатаний контроль (агент його не бачить)
  task.json            вимоги R1–R7, V1 → перевірки; бюджет: 2 спроби, 15 хв
  profile.json         профіль acme-form (варіант design-implementation)
  visual.json          viewport 328×620, фіксований годинник, landmarks, пороги, axe
  fixtures/            еталонні tokens.css і копія Acme UI (кандидат не може їх змінити)
  evaluators/          ds-lint → ds-components → logic (holdout) → ui (браузер)
  references/          PNG-еталон + manifest з хешами
  seal.json            хеші всіх файлів → policyDigest
candidate/           робоча папка агента: бібліотека, токени, шрифт, бриф і макет + 4 файли від агента
snapshots/candidate-base/   стан candidate до запуску агента
calibration/         відомо правильна версія + 5 відомо зламаних
experiments/         контроль із вимкненим ds-components (експеримент 9.3)
evidence/            експорт записів контролера без локальних шляхів
review/              рев'ю в чистому контексті: завдання, звіт і зламана копія
scripts/             demo.sh, video-tour.sh, experiments.sh, export-evidence.sh
```

Перевірки йдуть від дешевих до дорогих. Якщо попередня падає, наступні отримують статус `blocked`, і браузер навіть не запускається.

1. **ds-lint**: токени без змін, жодних hex/rgb, відступи кратні 4px, без inline-стилів і зовнішніх URL.
2. **ds-components**: бібліотека байт-у-байт як затверджена; у `styles.css` лише властивості розкладки з реєстру; на місці всі потрібні компоненти (кнопка `acme-button`, поля `acme-input` тощо); жодних невідомих класів.
3. **logic**: чисті функції з прихованими (holdout) номерами карток і датами та з явним `now`.
4. **ui**: Chromium з фіксованим годинником. Сценарії: порожня форма, невалідна картка, валідна відправка. Перевіряє ще й те, що немає мережевих запитів і переходів сторінки.
5. **visual**: порівняння з макетом (≤ 4% пікселів, ≤ 2px геометрії), текст, landmarks, axe без порушень, завантаження шрифтів.

Права агента: лише інструменти Read/Write/Edit/Glob/Grep у папці `candidate`. Без shell, без мережі, без MCP. Змінні оточення фільтрує allowlist фабрики. Видно в trace: `evidence/runs/video-agent-1/attempt-1/builder.json`.

## Як відтворити

Потрібні Git, Node.js 24 і близько 300 МБ на Chromium. Для перевірок модель і ключі не потрібні.

```sh
# у корені клону гілки homework (поруч із папкою acme-forms)
git clone https://github.com/koldovsky/project-factory-next.git
cd project-factory-next && git checkout d4a41e2 && npm ci --ignore-scripts && node node_modules/playwright/cli.js install chromium
```

Перевірити печатку й прогнати результат агента разом із калібруванням:

```sh
D=f80faafe3df56821a6bb2b5aa3235f051cd9be691e00fd4d0a1d268fa1259598
node bin/factory.mjs validate --control ../acme-forms/control
for v in candidate calibration/good calibration/bad-luhn calibration/bad-custom-button calibration/bad-library-edit calibration/bad-layout calibration/bad-font; do
  id=check-${v//\//-}
  node bin/factory.mjs run --control ../acme-forms/control --candidate ../acme-forms/$v \
    --store ../acme-forms/runs-check --policy-digest $D --agent manual --serve . --run-id $id >/dev/null
  node -e 'const r=require(process.argv[1]);console.log(process.argv[2].padEnd(30), r.state, r.candidateDigest.slice(0,12))' \
    "$PWD/../acme-forms/runs-check/$id/run.json" "$v"
done
```

Очікувано: `candidate` (`9bf6b5dd…`) і `calibration/good` дають `passed`, решта `failed`. Run-id не можна використати двічі: для повтору видаліть `runs-check/`.

- Два рішення за однаковими правилами (код агента, потім дві зламані копії): `bash acme-forms/scripts/demo.sh`
- Негативні експерименти із самооцінки (1.1, 1.2, 4.3, 9.3): `bash acme-forms/scripts/experiments.sh`
- Екскурсія без голосу, за якою записано відео: `bash acme-forms/scripts/video-tour.sh`

Запустити агента самостійно (платно, потрібен Claude Code). На macOS фабрика відкидає змінну `USER`, тому CLI не бачить логін у Keychain. Передайте токен через змінну, яку фабрика пропускає:

```sh
claude setup-token                       # один раз
export CLAUDE_CODE_OAUTH_TOKEN='…'       # не комітити
cp -R ../acme-forms/snapshots/candidate-base ../acme-forms/candidate-fresh
node bin/factory.mjs run --control ../acme-forms/control --candidate ../acme-forms/candidate-fresh \
  --store ../acme-forms/runs-check --policy-digest $D --agent claude --max-budget-usd 0.50 --record-trace --serve . --run-id agent-new
```

Дашборд [project-factory-dashboard](https://github.com/koldovsky/project-factory-dashboard): `pnpm install --frozen-lockfile && pnpm build && pnpm start --config factory-dash.config.json` з джерелом `{"kind":"next-store","path":"../acme-forms/runs-check","control":["../acme-forms/control"]}`.

## Свідомі рішення й відхилення від макета

| Рішення | Чому | Де записано |
| --- | --- | --- |
| Бібліотека Acme UI + перевірка `ds-components` | мета — збирати з готових компонентів; пікселі не відрізняють компонент від схожої саморобки (експеримент 9.3) | `acme-ui/`, `control/evaluators/ds-components.mjs` |
| Логотипи платіжних систем → 4 нейтральні сірі кола | товарні знаки в публічному репо | макет, `visual.json` provenance |
| «Card expirstion» → «Card expiration» | одруківка в макеті | макет, assertion у `visual.json` |
| Прозорий фон експорту залито білим | браузерний скриншот непрозорий | `visual.json` provenance |
| `--color-placeholder` `#b8b8b8` → `#767676` | контраст 1.97:1 не проходить WCAG AA (4.5:1) | `control/fixtures/tokens.css`, provenance |
| Один viewport (`minimumViewports: 1`) | у макеті немає мобільного варіанта | `profile.json` |
| Поведінка перевіряється в `ui`, а не у візуальних сценаріях | для станів з помилками немає макетів | `profile.json`, `task.json` |
| Поріг 4% пікселів + геометрія 2px | Figma і Chromium по-різному згладжують текст: правильна версія дає 3.36%, а кнопка 52px замість 48 дає лише 3.99%, тому її ловить геометрія | калібрування, `evidence/experiments/exp-9.3-library-edit` |
| Landmark `#payment-chips` | пікселі не бачать зникнення світлих кіл (`#f7f7f7`) | `visual.json` |

**Історія контролю.** Перша версія мала помилку в тексті вимоги (viewport 328x616 замість 328x620). Друга не мала шару компонентів: агент малював форму сам. Поточна версія додала Acme UI і R7. Кожна зміна давала новий digest, після чого калібрування проганялося заново. Старі версії в PR не входять.

## Межі довіри й обмеження

- Локальний навчальний стенд: агент, кандидат і перевірки працюють від одного користувача ОС. Окремі теки й хеші виявляють помилки й підміни, але не ізолюють ворожий код. Що інструмент Read агента не може прочитати файл поза `candidate`, не перевірено.
- `logic` імпортує код кандидата у процес перевірки. Для недовіреного коду потрібен окремий одноразовий процес.
- `ui` бере Playwright з перевіреного рушія PFN, шукаючи `project-factory-next` у батьківських теках або поруч.
- Агент рахує термін дії картки за локальним часом (`getFullYear`), а R2 не визначає часовий пояс. На межі місяця результат залежить від поясу машини. Фіксований годинник у перевірках цього не виявляє.
- Агент не має способу подивитися свій результат у браузері. Він це сам визнав у підсумку: «I haven't run or tested anything».
- Не перевірено: інші браузери, скрінрідери, клавіатурна навігація, інші ширини екрана.

## Атрибуція й ліцензії

- Макет: «Payment Form» з Figma Community (ліцензія CC BY 4.0 за умовами Figma Community), адаптовано: зміни перелічено в таблиці відхилень. Ім'я автора на сторінці Community не зафіксовано; еталон, з яким звіряється результат: [control/references/card--form.png](control/references/card--form.png).
- Шрифт Inter 4.1 © The Inter Project Authors, SIL Open Font License 1.1: [candidate/fonts/Inter-OFL-LICENSE.txt](candidate/fonts/Inter-OFL-LICENSE.txt).
- Рушій project-factory-next не входить у цю папку. Його ліцензія PolyForm Noncommercial 1.0.0, використано для навчання.
- Бібліотеку Acme UI, код форми, перевірки й контракт написано для цього завдання.
