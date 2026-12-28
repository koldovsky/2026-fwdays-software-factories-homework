// The constant style and script of the page. No data ever goes into them: the page carries
// their hashes in its content policy, so nothing else can style it or run in it. Without the
// script every step of every run stays readable as a list.
export const STYLE = `
:root { color-scheme: light dark; --page: #f4f4f1; --card: #ffffff; --ink: #191919; --muted: #55554f; --line: #dddcd5;
  --good: #007a5e; --good-tint: #e3f3ee; --bad: #a8231c; --bad-tint: #fcebe9; --wait: #7a5200; --wait-tint: #fff2d1; --link: #14539a; }
@media (prefers-color-scheme: dark) {
  :root { --page: #0e0e0e; --card: #1a1a1a; --ink: #efefef; --muted: #adaca5; --line: #383836;
    --good: #2aa897; --good-tint: #0f2a26; --bad: #ef6f65; --bad-tint: #321917; --wait: #f2b84b; --wait-tint: #2e250f; --link: #8fc1ff; }
}
* { box-sizing: border-box; }
html { scroll-padding-top: .5rem; }
body { margin: 0; background: var(--page); color: var(--ink); font: 15px/1.45 system-ui, sans-serif; }
main { max-width: 78rem; margin: 0 auto; padding: .75rem 1rem 2rem; }
section { margin: 0 0 1.5rem; }
section:not(#decision) { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: .25rem 1.25rem 1.25rem; }
h1, h2, h3 { line-height: 1.25; }
h2 { font-size: 1.3rem; margin: .9rem 0 .6rem; }
h3 { font-size: 1rem; margin: .8rem 0 .3rem; }
p { margin: .4rem 0; }
a { color: var(--link); overflow-wrap: anywhere; }
a.fact { color: inherit; text-decoration: underline dotted; text-underline-offset: 3px; font-variant-numeric: tabular-nums; }
a.fact:hover { color: var(--link); text-decoration-style: solid; }
:focus-visible { outline: 3px solid var(--link); outline-offset: 2px; }
code, bdi { overflow-wrap: anywhere; }
code { font-size: .9em; }
/* The commands of the human: a flag is never broken between its hyphens. */
.waiting code, .command code { white-space: nowrap; }
.small, .note, .label, .gloss, .rule, .dim, figcaption { color: var(--muted); }
.small, .note { font-size: .82rem; }
.ok { color: var(--good); }
.fail { color: var(--bad); }
.wait { color: var(--wait); }
.old { color: var(--muted); font-size: .85em; }
.mark { display: inline-block; min-width: 1.35em; margin-right: .3em; border-radius: 999px; border: 1.5px solid currentColor;
  text-align: center; font-weight: 700; line-height: 1.25em; }
.mark.ok { background: var(--good-tint); }
.mark.fail { background: var(--bad-tint); border-radius: 4px; }
.mark.wait { background: var(--wait-tint); }
.mark.dim { border-style: dashed; }

.header h1 { font-size: 1.45rem; margin: 0; }
.header h1 span { margin-left: .6rem; font-weight: 600; }
.story { font-size: 1.02rem; max-width: 70rem; margin: .25rem 0; }
nav { display: flex; flex-wrap: wrap; gap: .1rem 1.1rem; font-size: .88rem; }
.banner { display: flex; flex-wrap: wrap; align-items: baseline; gap: 0 1.25rem; margin: .5rem 0 .6rem; padding: .5rem 1rem;
  border: 1px solid var(--line); border-left: 8px solid var(--wait); border-radius: 12px; background: var(--wait-tint); }
.banner.yes { border-left-color: var(--good); background: var(--good-tint); }
.banner.no { border-left-color: var(--bad); background: var(--bad-tint); }
.banner p { margin: .1rem 0; }
.banner .question { width: 100%; font-size: .82rem; color: var(--muted); }
.banner .answer { font-size: 1.4rem; font-weight: 750; }
.banner .command, .banner .why { width: 100%; font-size: .85rem; }
.answer.yes { color: var(--good); }
.answer.no { color: var(--bad); }
.answer.wait { color: var(--wait); }
.answer a.fact { text-decoration: none; }

.tiles { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: .75rem; align-items: stretch; }
@media (max-width: 68rem) { .tiles { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
@media (max-width: 40rem) { .tiles { grid-template-columns: minmax(0, 1fr); } }
.tile { display: flex; flex-direction: column; min-width: 0; background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: .5rem .8rem .5rem; }
.tile h2 { margin: 0 0 .15rem; font-size: .78rem; text-transform: uppercase; letter-spacing: .05em; color: var(--muted); }
.tile p { margin: .12rem 0; }
.big { font-size: 1.6rem; font-weight: 750; line-height: 1.2; }
.big .mark { font-size: .8em; vertical-align: .1em; }
.rows { list-style: none; margin: .25rem 0; padding: 0; }
.rows li { display: grid; grid-template-columns: minmax(0, 1fr) fit-content(55%); align-items: baseline; column-gap: .5rem; border-top: 1px solid var(--line); padding: .05rem 0; }
.rows .count { font-weight: 650; text-align: right; }
.rows li.period { display: flex; flex-wrap: wrap; justify-content: flex-start; font-size: .75rem; column-gap: .3rem; }
.from { margin-top: auto; padding-top: .25rem; font-size: .75rem; color: var(--muted); }
.from ul { margin: .25rem 0; padding-left: 1rem; overflow-wrap: anywhere; }
summary { cursor: pointer; }

.pair { display: flex; flex-wrap: wrap; gap: 1rem; margin: .5rem 0; }
figure { margin: 0; flex: 1 1 25rem; min-width: 0; border: 1px solid var(--line); border-radius: 10px; padding: .5rem .6rem; }
figcaption { font-size: .95rem; margin-bottom: .35rem; overflow-wrap: anywhere; }
svg { display: block; width: 100%; height: auto; max-width: 40rem; }
#defect svg { max-width: none; }
svg rect, svg line { fill: none; stroke: var(--ink); stroke-width: 1; }
svg text { fill: var(--ink); font: 13px system-ui, sans-serif; }
svg rect.main { stroke-width: 3; }
svg rect.alert { stroke: var(--bad); fill: var(--bad-tint); stroke-width: 3; stroke-dasharray: 7 3; }
svg rect.soft { stroke-dasharray: 2 3; }
svg rect.hit { fill: var(--bad); stroke: var(--bad); }
/* A halo in the colour of the page, so that no grid line runs through a text. */
svg text { paint-order: stroke; stroke: var(--card); stroke-width: 4; stroke-linejoin: round; }
svg line.axis, svg line.soft { stroke: var(--line); }
svg line.main { stroke-width: 3; }
svg line.alert { stroke: var(--bad); stroke-width: 3; stroke-dasharray: 7 3; }
svg text.alert { fill: var(--bad); font-weight: 700; }
svg text.main { font-weight: 700; }
svg text.soft, svg text.axis { fill: var(--muted); }

details[name] { border: 1px solid var(--line); border-radius: 10px; margin: .4rem 0; padding: 0 .75rem; }
details[name] > summary { padding: .45rem 0; font-weight: 650; }
details[open][name] { padding-bottom: .5rem; }
.controls { display: flex; gap: .5rem; flex-wrap: wrap; align-items: center; margin: .5rem 0; }
.controls[hidden] { display: none; }
.step-status { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
button { font: inherit; color: var(--ink); background: var(--card); border: 1px solid var(--muted); border-radius: 8px; padding: .3rem .9rem; cursor: pointer; }
button:hover { border-color: var(--link); }
.steps { list-style: none; margin: .5rem 0; padding: 0; display: flex; flex-wrap: wrap; align-items: stretch; gap: .5rem; }
.step { flex: 1 1 100%; min-width: 0; }
.chip { display: flex; flex-wrap: wrap; align-items: center; gap: 0 .5rem; border: 1px solid var(--line); border-top: 4px solid var(--good); border-radius: 8px; padding: .3rem .55rem; }
.failed > .chip { border-top-color: var(--bad); background: var(--bad-tint); }
.skipped > .chip { border-style: dashed; }
.chip .count { font-weight: 750; font-size: 1.05rem; }
/* The name in words first and large, the id of the stage under it. */
.chip .mark { order: -2; }
.chip .gloss { order: -1; color: var(--ink); font-weight: 650; }
.chip .gloss:empty { display: none; }
.chip strong { font-weight: 400; font-size: .75rem; color: var(--muted); }
.more { padding: .1rem .5rem; min-width: 0; }
.controls:not([hidden]) ~ .steps .step { display: contents; }
.controls:not([hidden]) ~ .steps .chip { flex: 1 1 8.2rem; flex-direction: column; align-items: flex-start; }
.controls:not([hidden]) ~ .steps .more { order: 1; flex: 1 1 100%; display: none; border: 1px solid var(--line); border-radius: 8px; padding: .25rem .75rem; }
.controls:not([hidden]) ~ .steps:not(:has(.current)) .more.key { display: block; }
.controls:not([hidden]) ~ .steps .current .more { display: block; }
.controls:not([hidden]) ~ .steps .current .chip { outline: 3px solid var(--link); outline-offset: 1px; }
.controls:not([hidden]) ~ .steps .later .chip { opacity: .4; }
@media (prefers-reduced-motion: no-preference) { .chip { transition: opacity .25s, outline-color .25s; } }

details[name] > summary a.fact { pointer-events: none; text-decoration: none; }
summary .rec { float: right; margin-left: .75rem; font-weight: 400; font-size: .82rem; }
.cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 17rem), 1fr)); gap: .6rem; }
.card { min-width: 0; border: 1px solid var(--line); border-radius: 10px; padding: .4rem .75rem; }
.card h3 { margin-top: .3rem; }
.card.absent { border-style: dashed; color: var(--muted); }
.code.diff { counter-reset: none; }
.code.diff li::before { content: ''; }
.code.diff li.added::before { content: '+'; font-weight: 700; }
.code.diff li.removed::before { content: '−'; font-weight: 700; }
.code.diff li.added { background: var(--good-tint); }
.code.diff li.removed { background: var(--bad-tint); }
.code ins { text-decoration: none; }
ol.agent { margin: .3rem 0; }

.columns { display: flex; flex-wrap: wrap; gap: .1rem 1.5rem; margin: .25rem 0; padding-left: 1.2rem; font-size: .85rem; }
.cases { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 21rem), 1fr)); gap: .35rem; align-items: start; }
.cases details { border: 1px solid var(--line); border-radius: 8px; padding: .2rem .6rem; min-width: 0; }
.cases details[open] { grid-column: 1 / -1; }
.cases summary { font-weight: 650; }
.cases .rule { display: inline-block; min-width: 2.2rem; font-weight: 400; font-size: .8rem; }
.cell { display: inline-block; width: 1.7rem; margin-left: .15rem; border: 1.5px solid transparent; border-radius: 5px; text-align: center; font-weight: 700; }
.cell.ok { background: var(--good-tint); }
.cell.fail { background: var(--bad-tint); border-color: var(--bad); }
.cell.wait { background: var(--wait-tint); }
.cell.dim { color: var(--muted); }
.cell.old { color: var(--muted); background: transparent; border: 1.5px dashed var(--muted); }
.answers { list-style: none; padding: 0; }
.answers li { padding: .15rem 0; border-top: 1px solid var(--line); }

ul.plain { list-style: none; padding: 0; }
.run { border-top: 1px solid var(--line); padding: .25rem 0; }
pre, .code { direction: ltr; unicode-bidi: bidi-override; white-space: pre-wrap; overflow-wrap: anywhere; font: .82rem/1.45 ui-monospace, monospace;
  background: var(--page); border: 1px solid var(--line); border-radius: 8px; max-height: 32rem; overflow: auto; }
pre { padding: .5rem .75rem; }
.code { counter-reset: line; list-style: none; margin: .4rem 0; padding: .4rem 0; white-space: normal; }
.code li { direction: ltr; unicode-bidi: bidi-override; white-space: pre-wrap; counter-increment: line; position: relative; padding: 0 .5rem 0 3.6rem; min-height: 1.45em; }
.code li::before { content: counter(line); position: absolute; left: 0; width: 2.8rem; text-align: right; color: var(--muted); }

.summary { font-size: 1.2rem; font-weight: 700; }
.scroll { overflow-x: auto; max-width: 100%; }
table { border-collapse: collapse; width: 100%; font-size: .86rem; }
th, td { border-bottom: 1px solid var(--line); padding: .3rem .5rem; text-align: left; vertical-align: top; }
tr.first td { border-top: 2px solid var(--muted); }
td.keep, td.codes { white-space: nowrap; }
td.keep a.fact { margin-right: .35rem; overflow-wrap: normal; }
td.codes a.fact { overflow-wrap: normal; font-size: .78rem; }
.drills td:nth-child(3) { min-width: 12rem; }
.records { columns: 18rem; font-size: .85rem; }
@media (max-width: 40rem) {
  main { padding: .5rem .5rem 1.5rem; }
  section:not(#decision) { padding: .25rem .5rem .5rem; }
  figure { padding: .35rem .2rem; }
  .cases details { padding: .2rem .35rem; }
  .cases .rule { display: none; }
}
`;

export const SCRIPT = `
'use strict';
for (const player of document.querySelectorAll('.player')) {
  const steps = Array.from(player.querySelectorAll('.step'));
  const controls = player.querySelector('.controls');
  const status = player.querySelector('.step-status');
  if (!steps.length || !controls || !status) continue;
  let at = -1;
  let timer = null;
  const last = steps.length - 1;
  const halted = () => at >= 0 && steps[at].classList.contains('failed');
  const show = index => {
    const next = Math.max(0, Math.min(last, index));
    if (next === at) return;
    at = next;
    steps.forEach((step, position) => {
      step.classList.toggle('current', position === at);
      step.classList.toggle('later', position > at);
      if (position === at) step.setAttribute('aria-current', 'step');
      else step.removeAttribute('aria-current');
    });
    const step = steps[at];
    const name = step.querySelector('.gloss').textContent || step.querySelector('strong').textContent;
    const outcome = halted() ? ' Не пройдено.' : step.classList.contains('skipped') ? ' Не запускався.' : '';
    status.textContent = 'Крок ' + (at + 1) + ' із ' + steps.length + '. ' + name + '.' + outcome;
  };
  const pause = () => { clearInterval(timer); timer = null; };
  const forward = () => { show(at + 1); if (halted() || at === last) pause(); };
  const play = () => {
    if (timer !== null) return;
    if (at === last || halted()) at = -1;
    show(at + 1);
    if (!halted() && at !== last) timer = setInterval(forward, 900);
  };
  const actions = { play, pause, back: () => { pause(); show(at - 1); }, next: () => { pause(); show(at + 1); } };
  for (const button of controls.querySelectorAll('button')) button.addEventListener('click', () => actions[button.dataset.do]());
  player.addEventListener('keydown', event => {
    let action = null;
    if (event.key === 'ArrowRight') action = actions.next;
    else if (event.key === 'ArrowLeft') action = actions.back;
    else if (event.key === ' ' && event.target === player) action = timer === null ? play : pause;
    if (action) { event.preventDefault(); action(); }
  });
  controls.hidden = false;
}
`;
