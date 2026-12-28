const STOP = new Set("the a an is are in on of to for and not my it with".split(" "));

const split = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Lowercase, split on non-alphanumerics, expand glossary keys (case-insensitive), drop stop words.
function normalize(text, glossary) {
  const gloss = new Map();
  for (const [k, v] of Object.entries(glossary || {})) gloss.set(k.toLowerCase(), split(String(v)));
  const words = [];
  for (const w of split(text)) {
    if (gloss.has(w)) words.push(...gloss.get(w));
    else words.push(w);
  }
  return new Set(words.filter((w) => !STOP.has(w)));
}

let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  const { message, glossary, tickets } = JSON.parse(raw);
  const msg = normalize(message, glossary);
  let best = null;
  let bestScore = 1;
  for (const t of tickets) {
    if (t.status !== "resolved") continue;
    let score = 0;
    for (const w of normalize(t.title, glossary)) if (msg.has(w)) score++;
    if (score > bestScore) {
      best = t.id;
      bestScore = score;
    }
  }
  console.log(JSON.stringify({ ticket_id: best }));
});
