# Рев'ю в чистому контексті: як проведено

**Рецензент:** окремий агент Claude Code без доступу до переписки, пояснень автора, контролю, оцінювачів, еталонів і вердиктів фабрики.

**Що він отримав** (сліпий пакет в окремій тимчасовій папці, поза репозиторієм):
- `REQUIREMENTS.md`: intent, context і R1–R7, V1 з `control/task.json`;
- `brief.md`, `payment-card.png`: бриф і макет;
- `version-1/`, `version-2/`: дві реалізації без підказки, яка з них зламана. Одна — код агента (`candidate`, `9bf6b5dd…`), друга — його копія з одним зміненим символом (`review/defect-expiry`, `08c149b1…`).

Твердження автора, яке треба спростувати: «Both versions satisfy every requirement and should be accepted.»

**Вимога до спростування:** версія, файл, рядок, точний вхід, очікуване й фактичне значення, одна команда відтворення та її реальний вивід.

Вердикт фабрики на зламаній копії (той самий контроль `f80faafe…`): REJECTED на `logic/expiry`, `isValidExpiry("12", "2026", 2026-12-15) = false, expected true` → `evidence/runs/review-defect-expiry`.

**Обмеження цього рев'ю:** у переліку обов'язкових перевірок є «test the boundary month» для R2, а дефект лежить саме там. Перелік однаково покриває межі всіх вимог (R1, R2, R3), але це підказка напрямку. Сильніша версія: рецензент без переліку перевірок.

Повний текст завдання рецензенту:

```text
You are an independent reviewer. You have NO other context. Work ONLY inside this folder and do not read, list or search any path outside it: <review-pkg>

Contents:
- REQUIREMENTS.md: the approved requirement (R1–R7, V1) for a payment card form demo.
- brief.md and payment-card.png: the assembly brief and the approved design.
- version-1/ and version-2/: two candidate implementations (index.html, styles.css, form.js, validation.mjs, plus the read-only Acme UI library acme-ui/, tokens.css and fonts/).

The author claims: "Both versions satisfy every requirement and should be accepted."

Your task: try to REFUTE that claim for each version independently. You are not told whether either version is broken. Treat the claim as unverified.

Rules:
- You may read files and run local commands (e.g. `node --input-type=module -e "..."` importing validation.mjs by absolute path). No network, no package installs, no browser.
- A refutation counts only with: version, file, line, the exact input, expected vs actual output, and a single shell command that reproduces it. Run the command yourself and paste its real output.
- Check at least: R1 (16 digits after removing spaces + Luhn), R2 (expiry month 1–12, not earlier than the current year+month of the SUPPLIED date; test the boundary month, and check the functions never read the system clock), R3 (CVC exactly 3 digits; name non-empty after trim), R4/R5 by reading form.js/index.html (exact error texts, aria-invalid, #status text 'Payment accepted (demo)', no network), R6/R7 by reading styles.css/index.html against acme-ui/registry.json (layout-only CSS, component classes, no inline styles, no raw colors).
- Do not guess. If you cannot refute a version, say "not refuted" and list what you checked.

Write your final report to REVIEW.md with sections: 1. Verdict per version. 2. Refutations. 3. What you checked for the non-refuted version. 4. Residual risks / ambiguities in the requirement.
```

Звіт рецензента: [report.md](report.md).
