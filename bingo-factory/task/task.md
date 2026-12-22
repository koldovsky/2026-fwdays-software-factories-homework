# AI Bullsh*t Bingo

A web page for people who sit through AI talks. Each visitor gets a 5x5 board of AI buzzwords and marks the ones they hear. A full row or column is a BINGO.

## Requirements

- R1. The board has 25 cells. The centre cell is FREE. The other 24 cells hold the 24 words below, each exactly once.
- R2. The order is random. Every new board is shuffled, and any word can land in any of the 24 cells.
- R3. Clicking a word marks it. Clicking it again removes the mark. FREE is always marked and cannot be unmarked.
- R4. A full row or a full column is a BINGO. FREE counts as marked. Diagonals do not count. Five marks in a row that continue on the next row do not count.
- R5. When a click completes a row or column, a BINGO splash is shown. The player can close it and keep playing. Completing another row or column shows it again.
- R6. The board and marks survive a page reload. The splash does not appear again just because of a reload. If saved data is missing or damaged, the player gets a new board.
- R7. A "New board" button gives a new shuffled board with no marks except FREE.
- R8. Many people can play at once, each with their own board in their own browser. There are no accounts, no leaderboard, no server code and no requests to other sites.
- R9. The board fits a phone screen 390 pixels wide without sideways scrolling.

## Words

AI first · AI assistant · Bias bias bias · AI ethics · Sustainable AI · Blockchain Metaverse · GDPR · Multi agent · Prompt hacking · AI waifus · Guardrails guardrails guardrails · Hallucinating · Killer AI · 'AI' startups · AI Act · Open Source · GPUs · Disruption disruption disruption · LLMs · Self learning · Human Centric · People First · Data Driven · Avatars

## Contract

Change only `src/bingo.mjs`, `src/app.js`, `src/index.html` and `src/style.css`. Use plain HTML, CSS and JavaScript without libraries. The page is served as static files.

`src/bingo.mjs` holds the game rules and does not touch the page:

- `WORDS`: an array with the 24 words, spelled as above.
- `createBoard(random = Math.random)`: returns an array of 25 strings, row by row. Index 12 is `"FREE"`. It uses only `random` for randomness.
- `completedLines(marked)`: takes an array of 25 booleans, row by row, and returns the ids of full lines: `"row-0"` to `"row-4"`, then `"column-0"` to `"column-4"`. Index 12 counts as marked even if it is `false`.

The page, where `app.js` uses the rules from `bingo.mjs`:

- The page title is `AI Bullsh*t Bingo`.
- Cells are `<button>` elements with `data-cell="0"` to `data-cell="24"`, row by row. The text is the word. `aria-pressed` is `"true"` when marked and `"false"` when not.
- The splash has the attribute `data-bingo` and contains the text `BINGO`. It is not visible until needed. Inside it, a button with `data-close` closes it.
- The new board button has the attribute `data-new-board`.

Make it look good and funny. It will be shown on a phone and on a projector.

Run `node --test task/public.test.mjs` to try the rules. The public test is only an example. A separate check decides whether the work is accepted.
