# Plan: Strip spaces around Medium and Source names

## Approach

`utm.medium` and `utm.source` already override `create`, and that override runs the duplicate-name counter (`utm.mixin._get_unique_names`). I add one shared helper, `_strip_utm_name(name)`, as an `@api.model` method on `utm.mixin` in `addons/utm/models/utm_mixin.py`:
- If `name` is a string, it returns `name.strip()`.
- If the stripped string is empty, it raises `UserError` ("The name cannot be empty.").
- Any value that is not a string (`False`, `None`) is returned as it is, so a missing name is still rejected by `required=True` as before.

In both `create` overrides, each `vals['name']` goes through the helper before `_get_unique_names` is called. That way `' Email '` becomes `Email`, and the counter then saves it as `Email [2]`. Neither model overrides `write` today, so each gets a new `write(self, vals)` that strips `vals['name']` with the same helper when `name` is in `vals`, then calls `super().write(vals)`. The error is raised before `super()`, so no record is created or changed. Copying a record goes through `create`, so a copied name is stripped too. `utm.campaign`, `utm.tag` and `utm.stage` do not change.

## Steps

| Step | Requirement | Module | Files | What |
|---|---|---|---|---|
| 1 | R-1 | utm | addons/utm/models/utm_mixin.py, addons/utm/models/utm_medium.py | Add `UtmMixin._strip_utm_name(self, name)` (`@api.model`): strips a string name, raises `UserError` if it is empty once stripped, and returns a non-string value unchanged (import `_` and `UserError` from `odoo` / `odoo.exceptions`). In `UtmMedium.create`, set `vals['name'] = self.env['utm.mixin']._strip_utm_name(vals['name'])` for every `vals` that has `'name'`, before `_get_unique_names` is called. |
| 2 | R-2 | utm | addons/utm/models/utm_source.py | Same change in `UtmSource.create`: strip `vals['name']` with `self.env['utm.mixin']._strip_utm_name` before `_get_unique_names`. |
| 3 | R-3 | utm | addons/utm/models/utm_medium.py | Add `UtmMedium.write(self, vals)`: if `'name' in vals`, set `vals['name'] = self.env['utm.mixin']._strip_utm_name(vals['name'])`, then `return super().write(vals)`. |
| 4 | R-4 | utm | addons/utm/models/utm_source.py | Add `UtmSource.write(self, vals)`, the same as step 3. |
| 5 | R-5 | utm | addons/utm/models/utm_medium.py | The `_strip_utm_name` call in `UtmMedium.create` (step 1) runs before `super().create`, so a name of only spaces raises `UserError` and no Medium is created. |
| 6 | R-6 | utm | addons/utm/models/utm_source.py | The `_strip_utm_name` call in `UtmSource.create` (step 2) runs before `super().create`, so a name of only spaces raises `UserError` and no Source is created. |
| 7 | R-7 | utm | addons/utm/models/utm_medium.py, addons/utm/models/utm_source.py | The `_strip_utm_name` call in `UtmMedium.write` and `UtmSource.write` (steps 3 and 4) runs before `super().write`, so a name of only spaces raises `UserError` and the stored name stays unchanged. |
| 8 | R-8 | utm | addons/utm/models/utm_medium.py | In `UtmMedium.create`, strip in a loop over `vals_list` that comes before the line `new_names = self.env['utm.mixin']._get_unique_names(...)`, so `' Email '` gives `Email [2]`. |
| 9 | R-9 | utm | addons/utm/models/utm_source.py | In `UtmSource.create`, strip in the same order, so `' Google '` gives `Google [2]`. |
| 10 | R-10 | utm | addons/utm/models/utm_mixin.py | `_strip_utm_name` returns a name with no surrounding whitespace unchanged (`'Print Ad'.strip()`). No other logic is added. |
| 11 | R-11 | utm | addons/utm/models/utm_mixin.py | `_strip_utm_name` is a helper only. It is not wired into any `create` or `write` of the mixin, and only `utm.medium` and `utm.source` call it. `utm_campaign.py`, `utm_tag.py` and `utm_stage.py` are not edited, so Tag, Campaign and Stage names keep their spaces. |

## Data impact

- Schema change: no
- Manifest depends change: no
- Access rights change: no
- Migration: none

## New packages

none

## Revert approach

A `git revert` of the merge commit removes `_strip_utm_name` and the two `write` overrides, and puts the two `create` overrides back as they were. No fields, tables, data records or access rights are added, so upgrading `utm` back to the old code changes no data. Names saved while the change was live stay stripped, and new input is saved as typed again.

## Tests

- R-1: utm tests (create a `utm.medium` with a name that has spaces around it)
- R-2: utm tests (create a `utm.source` with a name that has spaces around it)
- R-3: utm tests (write a `utm.medium` name)
- R-4: utm tests (write a `utm.source` name)
- R-5: utm tests (`assertRaises(UserError)` on a `utm.medium` created with `'   '`, then no record with that name exists)
- R-6: utm tests (`assertRaises(UserError)` on a `utm.source` created with `'   '`, then no record with that name exists)
- R-7: utm tests (`assertRaises(UserError)` on a write of `'   '` to a Medium and to a Source, then the name is unchanged)
- R-8: utm tests (`' Email '` Medium becomes `Email [2]`, with the shipped `utm.utm_medium_email` present)
- R-9: utm tests (`' Google '` Source becomes `Google [2]`, with the shipped `utm.utm_source_google` present)
- R-10: utm tests (`'Print Ad'` is saved unchanged)
- R-11: utm tests (`utm.tag` created with `' Spring Tag '` keeps its spaces)
