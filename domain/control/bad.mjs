// WRONG solution: ignores the glossary (exact word match only). Everything else follows the spec.
const STOP = new Set("the a an is are in on of to for and not my it with".split(" "));

// Lowercase, split on non-alphanumerics, drop stop words. No glossary expansion (the bug).
function normalize(text) {
  const words = text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  return new Set(words.filter((w) => !STOP.has(w)));
}

let raw = "";
process.stdin.on("data", (c) => (raw += c));
process.stdin.on("end", () => {
  const { message, tickets } = JSON.parse(raw);
  const msg = normalize(message);
  let best = null;
  let bestScore = 1;
  for (const t of tickets) {
    if (t.status !== "resolved") continue;
    let score = 0;
    for (const w of normalize(t.title)) if (msg.has(w)) score++;
    if (score > bestScore) {
      best = t.id;
      bestScore = score;
    }
  }
  console.log(JSON.stringify({ ticket_id: best }));
});
