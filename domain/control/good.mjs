// Correct solution of task.md: reads one JSON object from stdin, prints one JSON object.
const STOP = new Set("the a an is are in on of to for and not my it with".split(" "));

// Lowercase, split on non-alphanumerics, expand glossary keys, drop stop words.
function normalize(text, glossary) {
  const map = {};
  for (const k of Object.keys(glossary)) map[k.toLowerCase()] = glossary[k];
  const words = [];
  for (const w of text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)) {
    if (Object.hasOwn(map, w)) {
      words.push(...String(map[w]).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean));
    } else {
      words.push(w);
    }
  }
  return new Set(words.filter((w) => !STOP.has(w)));
}

let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  const { message, glossary, tickets } = JSON.parse(raw);
  const msg = normalize(message, glossary);
  let best = null;
  let bestScore = 1; // a score must be at least 2 to count
  for (const t of tickets) {
    if (t.status !== "resolved") continue;
    let score = 0;
    for (const w of normalize(t.title, glossary)) if (msg.has(w)) score++;
    if (score > bestScore) {
      best = t.id; // strict ">" keeps the first ticket on a tie
      bestScore = score;
    }
  }
  console.log(JSON.stringify({ ticket_id: best }));
});
