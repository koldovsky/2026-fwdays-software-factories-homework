# Докази · TTT-01 (хрестики-нулики)

Тут лежать докази для викладача: що фабрика відхилила дефект і прийняла виправлену версію. Усе відтворюється командою `node factory.mjs demo` у теці `tictactoe/`.

## Що сюди додавати

| Що | Куди | Навіщо |
|---|---|---|
| Звіти перевірок (`.json`) | `reports/` | SHA, етапи й вердикти D1, D2, fixed, baseline та агента |
| Скриншоти (`.png`) | `screenshots/` | гра в браузері (`npm run evidence`), термінал з `REJECTED` / `ACCEPTED` (самі) |
| Заповнений [proof-pack.md](proof-pack.md) | тут | один аркуш для вимоги TTT-01: відмова, приймання, рев'ю, економіка |
| Відео 1–3 хв | не в git: перетягнути в опис PR або дати HTTPS-посилання тут | задача → запуск → відмова → приймання |
| Очищений журнал агента | `agent-log.md` | що агент зробив і які межі перевірки назвав |

## Імена файлів

- Звіти: `D1-<sha12>.json`, `D2-<sha12>.json`, `fixed-<sha12>.json`, `agent-1-<sha12>.json`, де `<sha12>` — перші 12 символів поля `sha256`.
- Скриншоти: `01-d1-rejected.png`, `02-d2-rejected.png`, `03-fixed-accepted.png`, `04-game-ui.png`.

## Таблиця доказів (заповнити)

| Версія | SHA (12) | Результат | Звіт | Скриншот |
|---|---|---|---|---|
| D1 · перезапис зайнятої клітинки | `3b86a073a9df` | REJECTED (unit 20/23) | [D1](reports/D1-3b86a073a9df.json) | |
| D2 · UI не показує «Переміг X» | `ed904e2ee9d7` | REJECTED (e2e 5/8) | [D2](reports/D2-ed904e2ee9d7.json) | |
| fixed | `29d29b215883` | ACCEPTED (8/8) | [fixed](reports/fixed-29d29b215883.json) | |
| агент + D1 (копія коду агента) | `ea5a45f9424d` | REJECTED (unit 20/23) | [agent-D1](reports/agent-D1-ea5a45f9424d.json) · [patch](defects/D1-agent.patch) | |
| агент + D2 (копія коду агента) | `ae082fe5ba44` | REJECTED (e2e 5/8) | [agent-D2](reports/agent-D2-ae082fe5ba44.json) · [patch](defects/D2-agent.patch) | |
| агент, повторне приймання на поточному перевірнику (для релізу) | `051db30db48f` | ACCEPTED (23/23 · 1/1 · 8/8, `control` `1c2dc125…`) | [recheck-v2](reports/agent-recheck-v2-051db30db48f.json) · [release](gates-log.md) | |
| агент, повторне приймання | `051db30db48f` | ACCEPTED (8/8) | [recheck](reports/agent-recheck-051db30db48f.json) | |
| агент, спроба 2 (остання) | `82a4f67278ab` | ACCEPTED (8/8) | [agent-2](reports/agent-2-82a4f67278ab.json) · [код](agent-2/) | |
| агент, спроба 3 (понад ліміт, не приймання) | `84a97765ed3f` | NOT_EARNED (ліміт 2 спроби; етапи не запускались) | [agent-3](reports/agent-3-84a97765ed3f.json) · [код](agent-3/) · [журнал](agent-log.md) |
| агент + UX1 (UX-дефект, який фабрика не бачить) | `f85756b239bd` | ACCEPTED (8/8), критик знайшов 2 high · 4 medium | [agent-UX1](reports/agent-UX1-f85756b239bd.json) · [critic](reports/critic-agent-UX1-f85756b239bd.json) · [patch](defects/UX1-agent.patch) | |
| критик на коді агента (спроба 1) | `051db30db48f` | OK: 0 high · 4 medium · 4 low, $0.1478 | [critic](reports/critic-agent-051db30db48f.json) | |
| агент, спроба 1 | `051db30db48f` | ACCEPTED (8/8) | [agent-1](reports/agent-1-051db30db48f.json) · [журнал](agent-log.md) · [код](agent/) | |

Відео: _посилання або «у PR»_

## Як зняти скриншоти й відео через Playwright

Скрипт `scripts/record-evidence.mjs` лежить поза `control/` і `e2e/`, тож хеші в звітах не змінює й вердикту не виносить. Вердикт дає лише `npm run check`.

```sh
# скриншоти гри (комітяться): evidence/screenshots/<name>-NN-*.png
npm run evidence -- --dir=evidence/agent --name=agent

# те саме + відео партії (НЕ комітиться): evidence/video/<name>.webm і .mp4
npm run evidence -- --dir=evidence/agent --name=agent --video

# відмова на дефекті: тека з копією коду і внесеним дефектом
npm run evidence -- --dir=<тека-з-D2> --name=agent-D2
```

Сценарій: старт → середина партії → перемога X → нічия → «Нова гра». У виводі скрипт друкує статус на кожному кадрі, тож на D2 видно, що після виграшного ходу статус лишається `Хід …`, а не `Переміг X`.

- Відео пише `.webm`. Якщо є `ffmpeg`, поруч створюється `.mp4`, який GitHub приймає в PR. Без `ffmpeg` конвертуйте вручну.
- Теку `evidence/video/` і файли `*.webm`, `*.mp4`, `*.mov` у `evidence/` ігнорує `tictactoe/.gitignore`. Відео не комітимо: перетягніть MP4 у розділ «Відеодемо» PR або дайте HTTPS-посилання.
- Це відео лише гри. Відео для PR має ще показати задачу, запуск `npm run demo` з відмовою й прийманням: його зніміть екраном самі. Термінальні скриншоти (`demo`, `check`) теж зробіть самі.

## Правила

- Без ключів, персональних даних і приватних шляхів у скриншотах.
- Ціну агента писати «н/д», якщо вона невідома. Нулем її не замінювати.
- `ACCEPTED` не означає реліз: рішення за людиною.
