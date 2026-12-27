# Design

Architecture decision: `factory/decisions/0010-question-tabs-material-list.md`.

## Structure

| File in `alerts-statistic/src/app/` | Contents |
| --- | --- |
| `questions.ts` | `QUESTIONS`: a read-only list of the labels in the order of the story. An earlier version of this plan also had an `id` for later stories. Mutation testing showed that nothing uses it, so it was removed: a later story adds what it needs |
| `app.ts`, `app.html`, `app.scss` | The two areas. `App` keeps the selected question in a signal |
| `app.spec.ts` | Tests for AC1 to AC5 |
| `app.routes.ts` | Deleted, with `provideRouter` in `app.config.ts` and `RouterOutlet` in `app.ts` |

- List: `mat-selection-list` with `[multiple]="false"` and `hideSingleSelectionIndicator`, an accessible name, and one `mat-list-option` for each question.
- Result area: a landmark element with an `h1` that shows the label of the selected question. Nothing else.
- The template of `App` has exactly two top-level elements: the list area, then the result area.
- Layout: a flex row with the height of the window. The list is as wide as its longest label, so that no label is cut off. The result area takes the rest.
- Colours come from the Material theme. The selected tab has its own background, through the public `mat.list-overrides` mixin, and a bar at its left edge with a contrast of at least 3:1 (FE-checker review 1, O1). Do not style Material's internal classes and do not use `::ng-deep`.

## Checks for the acceptance criteria

| Criterion | Check |
| --- | --- |
| US-001-AC1 | Unit test: the texts of all options, in order, equal the 10 labels written out in the test, not imported from `questions.ts` |
| US-001-AC2 | Unit test: after the first render the only selected option is "Worst day by total alert time", and the heading of the result area is the same text |
| US-001-AC3 | Unit test for each of the 10 labels: select another tab first, click this one, then the only selected option and the heading are this label |
| US-001-AC4 | Unit test: the app has exactly two areas, the list first and the result second; all visible text is the 10 labels and the heading; all 10 tabs remain after a click on each tab. Screenshot: the list is at the left edge, the result area starts where it ends and reaches the right edge |
| US-001-AC5 | Unit test: the Material harnesses find one list and 10 options in it, and every tab is one of them |

Selected means what the user gets from the component: `aria-selected="true"`, which `MatListOptionHarness.isSelected()` reads.

## Not in this change

An address for each tab. See the decision record.
