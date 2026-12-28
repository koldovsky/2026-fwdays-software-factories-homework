# Strip spaces around Medium and Source names

## Problem

Users who create or rename a Medium or a Source can type spaces before or after the name. Today those spaces are saved as typed. The same name can then look different on screen, and stray spaces end up in reports and tracking links.

## Scope

- In scope: removing leading and trailing whitespace from `name` on create and on write for `utm.medium` and `utm.source`. Rejecting names that are empty once stripped. Stripping before the existing duplicate-name counter is applied on create.
- Out of scope: `utm.campaign`, `utm.tag` and `utm.stage`, because the issue says they do not change.
- Out of scope: cleaning up names already saved with spaces, because the issue only covers new input.
- Out of scope: whitespace inside a name, because only the start and end are named.
- Out of scope: the existing duplicate-name counter on create and the UNIQUE(name) constraint, which stay as they are. Only the order of stripping relative to the counter is specified.

## Modules

- utm

## New behaviour

- Creating a Medium (field "Medium Name") or a Source (field "Source Name") stores the name without leading or trailing whitespace.
- Editing the name of an existing Medium or Source stores the new name without leading or trailing whitespace.
- A name that is empty once stripped, such as only spaces, is rejected with an error. No record is created or changed.
- On create, stripping happens before the duplicate-name counter. `' Email '` becomes `Email`, which duplicates the shipped Medium "Email", so it is saved as `Email [2]`.

## Edge cases

- Copy: Duplicating a record goes through create, so the copied name is stripped and then made unique by the existing counter.
- Archive: n/a. Archiving does not change `name`. A write that includes `name` is stripped like any other write.
- Multi-company: n/a. These models have no company field.
- Access rights: unchanged. Stripping applies to whoever can create or write these records.
- Empty value: A name that is only spaces is rejected on create and on write. Omitting `name` on create is still rejected as before, because the field is required.
- Second call: Saving an already stripped name again leaves it unchanged. Creating `' Spring Promo '` twice gives `Spring Promo`, then `Spring Promo [2]`.

## Requirements

- R-1 (change): Creating a Medium strips leading and trailing whitespace from its name.
  Given no Medium named "Spring Promo", when a Medium is created with name `'  Spring Promo  '`, then its name is `Spring Promo`.
- R-2 (change): Creating a Source strips leading and trailing whitespace from its name.
  Given no Source named "Winter Sale", when a Source is created with name `'  Winter Sale  '`, then its name is `Winter Sale`.
- R-3 (change): Writing a Medium name strips leading and trailing whitespace.
  Given a Medium "Spring Promo", when its name is written as `' Summer Promo '`, then its name is `Summer Promo`.
- R-4 (change): Writing a Source name strips leading and trailing whitespace.
  Given a Source "Winter Sale", when its name is written as `' Autumn Sale '`, then its name is `Autumn Sale`.
- R-5 (change): A Medium name that is only whitespace is rejected on create.
  Given any state, when a Medium is created with name `'   '`, then an error is raised and no Medium is created.
- R-6 (change): A Source name that is only whitespace is rejected on create.
  Given any state, when a Source is created with name `'   '`, then an error is raised and no Source is created.
- R-7 (change): A Medium or Source name that is only whitespace is rejected on write, and the stored name stays unchanged.
  Given a Medium "Spring Promo", when its name is written as `'   '`, then an error is raised and the name is still `Spring Promo`.
  Given a Source "Winter Sale", when its name is written as `'   '`, then an error is raised and the name is still `Winter Sale`.
- R-8 (change): On create, a Medium name is stripped before the duplicate-name counter is applied.
  Given the shipped Medium "Email", when a Medium is created with name `' Email '`, then its name is `Email [2]`.
- R-9 (change): On create, a Source name is stripped before the duplicate-name counter is applied.
  Given the shipped Source "Google", when a Source is created with name `' Google '`, then its name is `Google [2]`.
- R-10 (guard): A Medium or Source name without surrounding whitespace is saved unchanged.
  Given no Medium named "Print Ad", when a Medium is created with name `'Print Ad'`, then its name is `Print Ad`.
- R-11 (guard): Campaign, Tag and Stage names are not stripped.
  Given no Tag named "Spring Tag", when a Tag is created with name `' Spring Tag '`, then its name is still `' Spring Tag '`.

## Open questions

None.
