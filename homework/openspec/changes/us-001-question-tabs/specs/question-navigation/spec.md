# question-navigation

## ADDED Requirements

### Requirement: List of questions

The app SHALL show exactly one tab for each of the 10 questions, without numbers, in the order given in US-001. The list and its tabs SHALL be Angular Material components.

#### Scenario: All questions are listed (US-001-AC1)

- **WHEN** the app is open
- **THEN** it shows exactly 10 tabs with the labels and in the order of the table in US-001

#### Scenario: Material components (US-001-AC5)

- **WHEN** the app is open
- **THEN** the list and each of its 10 tabs are rendered by Angular Material components

### Requirement: One selected question

Exactly one tab SHALL be selected at any time, and the heading of the result area SHALL be the label of the selected tab.

#### Scenario: The app opens (US-001-AC2)

- **WHEN** the app opens
- **THEN** "Worst day by total alert time" is the only selected tab and the heading of the result area

#### Scenario: The user opens a tab (US-001-AC3)

- **WHEN** the user clicks any of the 10 tabs
- **THEN** it is the only selected tab, and the heading of the result area is exactly its label

### Requirement: Two areas

The window SHALL have only the list of tabs at the left edge and the result area, which starts where the list ends and reaches the right edge.

#### Scenario: Layout (US-001-AC4)

- **WHEN** the app is open
- **THEN** the list is followed by the result area, they do not overlap, and nothing is shown outside them

#### Scenario: The list stays (US-001-AC4)

- **WHEN** the user clicks any tab
- **THEN** all 10 tabs are still shown
