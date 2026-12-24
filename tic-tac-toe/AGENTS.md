# Хрестики-нолики: a map for whoever changes this

A tic-tac-toe game for the browser. Plain HTML, CSS and JavaScript: no package, no build step, no framework.
It must work when `app/index.html` is opened from disk by a double click (`file://`), so scripts are classic
`<script src="...">` tags at the end of `<body>`, never `type="module"`, never `fetch`. Nothing is loaded from
another host. Every word a player reads is Ukrainian; use the apostrophe ’ (комп’ютер).

| path | what |
|---|---|
| `app/index.html` | the page. All fixed text is in the HTML, not made by script |
| `app/style.css` | all styles |
| `app/game.js` | rules and computer player. No DOM, no storage, no timers |
| `app/ui.js` | the page's behaviour. Wrapped in a block or function, no globals of its own |
| `app/fonts/` | Caveat (variable, 500 to 700): `caveat-cyrillic.woff2`, `caveat-latin.woff2`. Binary, already there |
| `tests/` | read them: they are the contract in code. `unit.cjs` rules, `browser.cjs` real Chrome, `offline.cjs` |

Do not edit `tests/`, `.assay/` or this file.

## `app/game.js`

Sets one global, `XO`. The tests load it in Chrome, never in Node. A board is an array of 9 strings, `"X"`, `"O"` or
`""`, row by row from the top left. X always moves first. No function changes the board it is given.

- `XO.empty()` gives a new empty board.
- `XO.turn(board)` gives `"X"` or `"O"`, or `null` when the game is over.
- `XO.result(board)` gives `{state, winner, line}`. `state` is `"playing"`, `"won"` or `"draw"`; `winner` is `"X"`,
  `"O"` or `null`; `line` is the three winning indexes in ascending order, or `null`. A full board with a line is won.
  When the last move completes two lines, `line` is the first of them in the order rows, columns, diagonals.
- `XO.play(board, index)` gives a new board with the mark of whoever's turn it is, or `null` when the move is not
  allowed: taken, not an integer from 0 to 8, or the game is over.
- `XO.choose(board, level, random = Math.random)` gives the index the computer plays for whoever's turn it is, or
  `null` when the game is over. All chance comes from `random()`.
  - `"easy"`: any free cell.
  - `"medium"`: wins now if it can, else blocks a win of the other side, else any free cell.
  - `"hard"`: perfect play (minimax), and it takes the quickest win. Among equally good moves it picks by `random()`,
    so games differ.

## The page

Hooks the tests use. Names and values are fixed, everything else is free.

- `#board` holds nine `<button data-cell="0">` to `"8"`, in order. A cell has `data-mark` `""`, `"X"` or `"O"`, and the
  attribute `data-win` when it is in the winning line. Each has an `aria-label` that says where it is and what is in it.
- `#status` (`aria-live="polite"`) says in words whose turn it is or how it ended. Its `data-state` is `x-turn`,
  `o-turn`, `x-wins`, `o-wins` or `draw`.
- Radio inputs with a `<label>` each: `name="mode"` (`computer`, `two`), `name="level"` (`easy`, `medium`, `hard`),
  `name="side"` (`X`, `O`: the mark of the person who plays the computer). At first: `computer`, `medium`, `X`.
  Level and side are hidden (`hidden` on their `<fieldset>`) in mode `two`. The radio may be hidden visually, but its
  label must be a visible target that takes the click.
- Buttons `#new` (new game), `#undo` (take back), `#reset` (clear the score).
- `#score-x`, `#score-o`, `#score-draw`: how many games each won, in `data-count`.

Behaviour:

- Changing the mode or the side starts a new game. Changing the level applies from the next computer move.
- The computer answers after 300 to 700 ms, so that it can be followed. Until then `#board` has `aria-busy="true"` and
  a click on a cell does nothing. A reply belongs to the game it was thought up in: after `#new`, `#undo` or a change
  of mode or side it must not land.
- When the person plays O, the computer opens.
- `#undo` takes back one move in mode `two`; against the computer it takes back the person's last move and the reply
  to it, or that move alone while the computer still thinks. If the game was over, the point it gave is taken back
  too, unless `#reset` cleared it since: a score never goes below zero. With nothing to take back it is `disabled`. The
  computer's own opening move is not something to take back.
- `#new` never changes the score.
- Everything (board with its moves, settings, score) is kept in `localStorage` under `xo-v1` and is there again after a
  reload. If it was the computer's turn, it moves after the reload. Storage may be missing, may throw and may hold
  rubbish: the page then starts afresh, without an error.
- Keyboard: arrow keys move the focus between cells and stop at the edge, Enter and Space play. Focus is visible. A cell
  that is taken stays focusable (`aria-disabled`, not `disabled`), so focus is never lost.

## How it looks

A page torn from a school maths notebook: squared paper, a red margin line, a game drawn by hand in the break. The board
is the picture and the largest thing on the screen; the title above it is modest.

- Paper reaches the edges of the window: white with a thin pale blue grid, drawn with CSS gradients. The red margin
  line runs down the full height. The game's lines sit on that grid.
- X is blue ballpoint, O is the teacher's red pen. Marks, the board's four lines and the line through a win are inline
  SVG strokes with round caps and a slight wobble, as a hand makes them, drawn in with `stroke-dashoffset`. Give marks
  a few variants, so that two X's are not copies. No two marks look like type.
- The score is kept as tally marks: four strokes and a fifth across them, with the number beside it for more than a
  glance. An empty score is a blank place, not a zero in a box.
- Controls look like words in the notebook: the chosen option is circled or underlined by hand, not a grey pill.
- Title, status and labels in Caveat with `cursive` as fallback, generous sizes (body 20px or more, since Caveat runs
  small). Nothing below 16px.
- At night it is the blackboard of the same classroom: near-black slate, chalk white grid at low contrast, X in pale
  blue chalk, O in coral chalk. The root element may carry `data-theme="light"` or `data-theme="dark"`, which wins over
  `prefers-color-scheme`; without it the system decides. Use `light-dark()` with `color-scheme`.
- Wide window: board on the left, status, score and settings in a column beside it, both the same height and centred.
  Narrow window: status above the board, the rest below. No sideways scrolling at 360px, targets at least 44px high,
  the board whole on the first screen of a phone (360 by 640).
- Motion is short and is off under `prefers-reduced-motion`.
- No emoji, no gradients that are not the paper, no cards, no drop shadows on controls, no English words.
