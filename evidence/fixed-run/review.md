## Summary

The change meets R-1 to R-11 on every entry point that reaches `create` / `write` of `utm.medium` and `utm.source`. That covers the ORM, `name_create` quick-create, `copy` (it goes through `create`), CSV import (`_load` calls `create` / `write`), `_utm_ref`, and `_find_or_create_record` / `find_or_create_record` in `utm_mixin.py:99-131`. Stripping runs before `_get_unique_names`, so `' Email '` becomes `Email [2]`. A name that is only whitespace raises `UserError` before `super()`, so nothing is created or changed. Non-string values (`False`, `None`) pass through unchanged, so the required/NOT NULL check still applies. `utm.campaign`, `utm.tag` and `utm.stage` are untouched. The diff has no `sudo()`, raw SQL, commit or broad `except`. The new helper is `_`-prefixed, so it can't be called over RPC. `name` has `translate=False` on both models, so no translation write path skips the override. No `related` field onto `source_id.name` or `medium_id.name` exists in the addons tree at head. I found no blocking defect.

## Findings

**minor, entry_point — `addons/utm/models/utm_medium.py:24-30`, `addons/utm/models/utm_source.py:20-26`.** The strip only reads `vals`. A name that comes from the context (`with_context(default_name='  X  ').create({})`) or from an `ir.default` is added later, in `_prepare_create_values`, after the override has run. That name is saved unstripped and also skips the counter. The counter already had this gap before the change, and the web form sends `name` in `vals` for new records, so users rarely hit it. Moving the strip into `_prepare_create_values` would cover it, but the counter has to stay in the same order.

**minor, test_gap — `addons/utm/tests/test_utm_name_strip.py`.** These are not tested:
- copying a Source or Medium whose name has spaces (Copy edge case);
- a batch `create` with several names that strip to the same value (e.g. `[' A ', 'A ']` should give `A`, `A [2]`);
- R-10 for Source;
- R-11 for Campaign and Stage (only Tag is checked);
- the "Second call" case: creating `' Spring Promo '` twice should give `Spring Promo [2]`.

The code path behind each of these is correct when read, but no test would catch a regression.

**minor, risky_pattern — `addons/utm/models/utm_medium.py:32-35`, `addons/utm/models/utm_source.py:28-31`.** `write` rewrites the caller's `vals` dict in place, so a caller that reuses the dict sees the stripped name. `create` in this file already did this before the change, so it is a note only.

**minor, requirement_missing (pre-existing, outside the diff) — `addons/utm/models/utm_mixin.py:120-124`.** `_find_or_create_record` with an all-space name never assigns `record`. It fails with `UnboundLocalError` and never reaches the new `UserError`. The spec still holds, because no record is created, but the user sees a traceback instead of the error message. This line is unchanged at head.

Lessons:
- A check or normalisation on `create` vals should run in `_prepare_create_values` (or handle `default_*` itself), because those defaults bypass `create` vals (finding 1).
- When a spec lists Copy and Second-call edge cases, each one gets its own test (finding 2).
