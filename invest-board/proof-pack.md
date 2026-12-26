# Proof Pack — Investment Decision Dashboard (`investment-decision-dashboard`)

## 1. Not Verified (Explicit Scope Limits)
- OS-level process/network isolation: runs executed under the same local Windows user; directory separation, Codex `--sandbox workspace-write` + `network_access=false`, and SHA-256 sealing detect drift/tampering, not malicious OS-level reads.
- Cross-browser compatibility beyond Chromium headless (Playwright Chromium v1243 / Chrome Headless).
- Live market/financial data feeds, backend persistence, and authentication (all company names, rankings, founder profiles, and returns are explicitly labeled as **synthetic/illustrative**).
- Per-run USD spend (`Codex` adapter rejects `--max-budget-usd`; ChatGPT subscription usage is not reported as per-run USD).

## 2. Verified Acceptance Criteria & Evidence

- **Control bundle:** `control-v4/` (sealed)
- **Reviewed Policy Digest (`policyDigest`):** `f903c643b36bfca312a19bb3a0469cd0cb41debf0de084bcc0b52821ba3adeb8`
- **Evaluator Digest (`evaluatorDigest`):** `4a9bddab979055b52ec98170a0ea9f0d09966019cdbb516029c399f15c25d4b7`
- **Preparation:** `node {candidate}/node_modules/@angular/cli/bin/ng.js build` → served via `--serve dist/source/browser`
- **Gates (dependency-ordered):** `lint` (`eslint src`) → `acceptance` (Playwright E2E against served Angular build)

### Codex Generation Run (`run-codex-invest-01`)
- **Agent:** `codex` (`codex-cli 0.175.0`, `--sandbox workspace-write`, `approval_policy="never"`, `network_access=false`)
- **Result:** Generated full Angular 20 standalone Investment Decision Dashboard (`src/app/dashboard-data.ts`, `app.ts`, `app.html`, `app.css`, `app.spec.ts`), passed `ng build` and `eslint src` (`lint: passed`), and surfaced a selector bug in `control-v3`'s `acceptance.mjs` (`opt.innerText` vs `option.value`), which was fixed in a new sealed `control-v4/` bundle.
- **Candidate Commit:** `7602074a362efba637d04f8106ac59d8d7cd9b75` (`feat(codex): investment decision dashboard`)

### Run 1: Known Defect → `REJECTED` (`state: "failed"`)
- **Run ID:** `run-invest-defect-01`
- **Defect:** Duplicate-watchlist guard removed in `source/src/app/app.ts`
- **Candidate Digest (SHA-256):** `b174a0ef3d0e0c5ef8fbae40e7f77905774b83cf6ccc5b2693d251be0f22759d`
- **Evidence Digest:** `a3a8299d018a99dacbf86c307b817ee29f667171df573982f6eb6b497fcf2eb8`
- **Checks:**
  - `lint` (`eslint`): `passed` (`exitCode: 0`)
  - `acceptance`: `failed` (`exitCode: 1`)
    - `top-10-opportunities`: `passed`
    - `momentum-rebound-10`: `passed`
    - `ex-bigtech-founders`: `passed`
    - `sector-filter-and-watchlist`: `failed` — `filterWorked=true, watchlistCount=2, warning=""`
- **Release Authorized:** `false`

### Run 2: Fixed Candidate → `ACCEPTED` (`state: "passed"`)
- **Run ID:** `run-invest-accept-01`
- **Git Commit (Candidate):** `7602074a362efba637d04f8106ac59d8d7cd9b75`
- **Candidate Digest (SHA-256):** `6ce1bcf002f4f8a3331103d2d848178fd86fe884b6393f4d22b8a4743771e664`
- **Evidence Digest:** `7669db7d54a8ec14befffb4b688de2214388063dc497d1104b39d11340dcec49`
- **Checks:**
  - `lint` (`eslint`): `passed` (`exitCode: 0`)
  - `acceptance`: `passed` (`exitCode: 0`)
    - `top-10-opportunities`: `passed`
    - `momentum-rebound-10`: `passed`
    - `ex-bigtech-founders`: `passed`
    - `sector-filter-and-watchlist`: `passed`
- **Release Authorized:** `false` (human release authority preserved)

## 3. Reproduction Commands

```powershell
# From project-factory-next/
node bin/factory.mjs run --control ../control-v4 --candidate ../source --store ../runs --policy-digest f903c643b36bfca312a19bb3a0469cd0cb41debf0de084bcc0b52821ba3adeb8 --agent manual --serve dist/source/browser --run-id run-invest-accept-01
```

## 4. Rollback
Revert `source/` to the previous commit (`git revert 7602074`), rebuild (`npm run build`), and re-run acceptance.
