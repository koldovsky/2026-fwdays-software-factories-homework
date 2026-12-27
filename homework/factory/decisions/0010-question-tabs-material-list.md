# 0010: The tabs are a Material selection list, and the selected tab is not in the address

- **Date:** 2026-12-25
- **Decided by:** Architect-agent, for US-001
- **Status:** technical decision, open to the human's review

## Context

US-001 asks for 10 tabs in a vertical list on the left, rendered by Angular Material, with exactly one selected. Tab 1 is selected when the app opens.

Material's own tab components (`mat-tab-group`, `mat-tab-nav-bar`) are horizontal only: there is no vertical option, and their keyboard handling uses the left and right arrows. `factory/scripts/screenshot.mjs` opens an address and cannot click.

## Decision

1. **Component.** The list is a `mat-selection-list` that allows one choice, and each tab is a `mat-list-option`. It is vertical, keeps exactly one option selected, handles the up and down arrows and marks the choice with `aria-selected`, without extra code.
2. **State.** The selected tab is kept in memory, in a signal in `App`. There is no address for each tab, and the empty router setup is removed.

## Alternatives not chosen

| Alternative | Why not |
| --- | --- |
| `mat-tab-group` turned vertical with CSS | It would restyle Material's internal elements, which can break with an update, and the arrow keys would not match the direction |
| `mat-nav-list` with buttons | It marks the current item for assistive technology only on links, and links need addresses |
| An address for each tab | Opening or reloading such an address would start on another tab. The approved US-001 says that tab 1 is selected when the app opens, without exceptions |

## Consequences

- Screen readers announce a list with one selected option, not tabs. US-001 does not name a role.
- The first tab can be checked with a screenshot, which is what US-001-AC4 needs.
- **Open for later stories:** a screenshot of any other tab is not possible yet. Before the first story that needs one, the human chooses: let `screenshot.mjs` click a tab, which changes the factory's scripts, or allow an address for each tab, which changes the approved behaviour and needs a new story version.
- `@angular/router` stays in `package.json`, unused. Removing it changes installed packages, so it needs the human's approval.
