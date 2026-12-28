## Problem
When a `utm.medium` or `utm.source` is created with spaces at the start or end of its name, the spaces are saved as typed. The names should be stored without them.

## Expected behaviour
- On create, leading and trailing whitespace is removed from the `name` of a Medium or Source.
- On write, when an existing record's `name` is edited, the new name is stripped the same way.
- A name that is empty once stripped (only spaces) is rejected with an error. `name` is `required`, so it must never be saved empty.
- Stripping happens before the uniqueness handling. `create` already makes names unique through `utm.mixin._get_unique_names`, which per the answers adds a counter to duplicates. So `' Email '` is stripped to `Email`, which duplicates the shipped Medium `utm_medium_email`. It is then saved as `Email [2]`.
- Only `utm.medium` and `utm.source` change. `utm.campaign`, `utm.tag` and `utm.stage` are not changed.

## Steps to reproduce
1. Go to Marketing > Configuration > Mediums, or Sources.
2. Create a record named `"  Test  "`.
3. The saved name still has the leading and trailing spaces. Editing an existing name to add spaces does the same.

## Modules
- utm

## Questions
None.
