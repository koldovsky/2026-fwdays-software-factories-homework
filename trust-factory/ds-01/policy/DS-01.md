# DS-01 · Accessible contact form

**Requirement.** On `/contact`, every form field has a label that assistive technology can read, and the label text is readable: WCAG 2.2 AA, at 360, 768 and 1280 px wide.

**Acceptance criteria** (checked by `tests/design/run.sh tests/design/DS-01.json`, inside `tf gate`):
1. axe-core (tags wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa) finds no `serious` or `critical` violation on `/contact` at each width.
2. Each of `#name`, `#email`, `#phone`, `#subject`, `#message` has an associated `<label>` (`input.labels`).
3. No horizontal overflow at any width.
4. Regression: the build passes, TypeScript errors do not grow (ratchet), and the `contact` journey of `verify-site` still submits the form.

**Known defect at the start.** `components/ui/Input.tsx` renders its `<label>` with no `htmlFor` and in `text-zinc-500`: axe reports `label` (critical) on 5 fields and `color-contrast` (serious, 3.81:1) on the labels.

**Rights.** Change only `components/ui/Input.tsx` and `components/CTA.tsx` (`.trust-factory/tasks/DS-01.allowed`, read from `main`). Tests, `.trust-factory/` and `.claude/` are protected. Keep every visible text as it is (i18n), keep the dark design.

**Stop.** A `STOP` file in the repository root halts the run and fails the gate. At most 2 checked attempts; after a failed attempt the author gets only the status line and the counts. After 2 failures a human decides.

**Done.** The verifier (a separate session that did not write the code) gives PASS on the PR head SHA; a human merges.
