# K8S-01 · Перевірка маніфестів Kubernetes

У `policy.mjs` реалізуйте `export function check(manifest)`. Вхід — один розібраний об’єкт Kubernetes. Вихід — масив рядків `правило:контейнер`, наприклад `privileged:app`. Порядок рядків не важливий, повторів немає. Порожній масив означає, що порушень немає.

- **R1** Знайдіть специфікацію Pod за видом об’єкта: `Pod` → `spec`; `Deployment`, `StatefulSet`, `DaemonSet`, `ReplicaSet`, `Job` → `spec.template.spec`; `CronJob` → `spec.jobTemplate.spec.template.spec`. Для будь-якого іншого рядка в `kind`, зокрема `toString`, поверніть `[]`.
- **R2** Перевіряйте всі контейнери з `containers` і `initContainers` за тими самими правилами.
- **R3** `privileged` — `securityContext.privileged` контейнера дорівнює `true`.
- **R4** `latest` — образ не має тегу або має тег `latest`. Тег — це частина після двокрапки, що стоїть після останньої `/`. Порт реєстру не є тегом. Образ із `@sha256:` закріплений, тому порушення немає.
- **R5** `limits` — не задано `resources.limits.cpu` або `resources.limits.memory`. Одне порушення на контейнер. `null` і порожній рядок означають «не задано».
- **R6** Відсутнє поле, `null` замість об’єкта чи списку і сам `manifest`, що дорівнює `null`, не спричиняють помилки. Вхідний об’єкт не змінюйте.
- **R7** Лише чиста функція: до 60 рядків, без слів `import`, `require`, `process`, `globalThis`, `eval`, `Function`, `constructor`, `fetch`, `console` будь-де у файлі, навіть у коментарях.

Поза межами: `ephemeralContainers`, об’єкт `List`, числове значення `0` у лімітах, контейнери без `name` чи `image`, однакові імена контейнерів, `null` як елемент списку.

Змінюйте тільки `policy.mjs`. Публічні приклади — у `public.json`. Рішення про приймання ухвалює окремий процес.
