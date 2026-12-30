// Decides whether an agent may run a shell command. The command is only read, never executed.

const GIT_WORD = /(^|[^A-Za-z0-9_])git([^A-Za-z0-9_]|$)/;
const PREFIX_WORDS = new Set(['!', '{', '}', 'then', 'do', 'else', 'elif', 'if', 'while', 'until', 'time', 'command', 'exec', 'nohup']);
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh']);
const GLOBAL_WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env', '--super-prefix']);
const RANK = { allow: 0, ask: 1, block: 2 };

// Returns the index just after the closing backtick, or -1 if it is missing.
function skipBacktick(s, start) {
  let k = start + 1;
  while (k < s.length) {
    if (s[k] === '\\') { k += 2; continue; }
    if (s[k] === '`') return k + 1;
    k++;
  }
  return -1;
}

// s[start] is '('; returns the index just after the matching ')', or -1.
function skipParen(s, start) {
  let depth = 0;
  let k = start;
  while (k < s.length) {
    const ch = s[k];
    if (ch === '\\') { k += 2; continue; }
    if (ch === "'") {
      const j = s.indexOf("'", k + 1);
      if (j < 0) return -1;
      k = j + 1;
      continue;
    }
    if (ch === '"') {
      let j = k + 1;
      while (j < s.length && s[j] !== '"') j += s[j] === '\\' ? 2 : 1;
      if (j >= s.length) return -1;
      k = j + 1;
      continue;
    }
    if (ch === '`') {
      const j = skipBacktick(s, k);
      if (j < 0) return -1;
      k = j;
      continue;
    }
    if (ch === '(') depth++;
    if (ch === ')') {
      depth--;
      if (depth === 0) return k + 1;
    }
    k++;
  }
  return -1;
}

// Splits the command into segments of words. Returns null when it cannot be split reliably.
function tokenize(s) {
  const segments = [];
  let words = [];
  let word = '';
  let inWord = false;
  let unparsed = false;
  let heredoc = false;
  let redirect = false;
  const n = s.length;

  const pushWord = () => {
    if (inWord) {
      if (redirect) redirect = false;
      else words.push(word);
    }
    word = '';
    inWord = false;
  };
  const endSeg = () => {
    pushWord();
    redirect = false;
    if (words.length || unparsed) segments.push({ words, unparsed });
    words = [];
    unparsed = false;
  };

  let i = 0;
  while (i < n) {
    const c = s[i];
    const next = s[i + 1];

    if (c === '\\') {
      if (next === '\n') { i += 2; continue; }
      if (i + 1 < n) { word += next; inWord = true; i += 2; continue; }
      word += c; inWord = true; i++; continue;
    }
    if (c === "'") {
      const j = s.indexOf("'", i + 1);
      if (j < 0) return null;
      word += s.slice(i + 1, j);
      inWord = true;
      i = j + 1;
      continue;
    }
    if (c === '"') {
      let j = i + 1;
      let closed = false;
      while (j < n) {
        const d = s[j];
        if (d === '\\' && j + 1 < n) {
          const e = s[j + 1];
          if (e === '\n') { j += 2; continue; }
          word += '$`"\\'.includes(e) ? e : d + e;
          j += 2;
          continue;
        }
        if (d === '"') { closed = true; break; }
        if (d === '`') {
          const k = skipBacktick(s, j);
          if (k < 0) return null;
          unparsed = true;
          word += s.slice(j, k);
          j = k;
          continue;
        }
        if (d === '$' && s[j + 1] === '(') {
          const k = skipParen(s, j + 1);
          if (k < 0) return null;
          unparsed = true;
          word += s.slice(j, k);
          j = k;
          continue;
        }
        word += d;
        j++;
      }
      if (!closed) return null;
      inWord = true;
      i = j + 1;
      continue;
    }
    if (c === '`') {
      const k = skipBacktick(s, i);
      if (k < 0) return null;
      unparsed = true;
      word += s.slice(i, k);
      inWord = true;
      i = k;
      continue;
    }
    if (c === '$' && next === '(') {
      const k = skipParen(s, i + 1);
      if (k < 0) return null;
      unparsed = true;
      word += s.slice(i, k);
      inWord = true;
      i = k;
      continue;
    }
    if (c === '#' && !inWord) {
      while (i < n && s[i] !== '\n') i++;
      continue;
    }
    if (c === '\n') {
      if (heredoc) {
        // The rest is a here-document body: data, not commands.
        unparsed = true;
        endSeg();
        return segments;
      }
      endSeg();
      i++;
      continue;
    }
    if (c === ';') { endSeg(); i++; continue; }
    if (c === '|') {
      endSeg();
      i += next === '|' || next === '&' ? 2 : 1;
      continue;
    }
    if (c === '<' && next === '<') {
      pushWord();
      unparsed = true;
      if (s[i + 2] === '<') { i += 3; } else { heredoc = true; i += 2; }
      continue;
    }
    if (c === '>' || c === '<' || (c === '&' && next === '>')) {
      if (/^\d+$/.test(word)) { word = ''; inWord = false; }
      pushWord();
      let last = '';
      while (i < n && '<>&|'.includes(s[i])) { last = s[i]; i++; }
      if (last === '&') {
        while (i < n && /[0-9-]/.test(s[i])) i++;
      } else {
        redirect = true;
      }
      continue;
    }
    if (c === '&') {
      endSeg();
      i += next === '&' ? 2 : 1;
      continue;
    }
    if (c === '(' || c === ')') { endSeg(); i++; continue; }
    if (c === ' ' || c === '\t' || c === '\r') { pushWord(); i++; continue; }

    word += c;
    inWord = true;
    i++;
  }
  endSeg();
  return segments;
}

const isCluster = (a) => /^-[A-Za-z]+$/.test(a);

// Returns a rule name, 'UNPARSED', or null for one segment.
function analyze(words) {
  let i = 0;
  while (i < words.length) {
    const w = words[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w) || PREFIX_WORDS.has(w)) { i++; continue; }
    if (w === 'env') {
      i++;
      while (i < words.length && words[i].startsWith('-')) i++;
      continue;
    }
    break;
  }
  if (i >= words.length) return null;

  const base = words[i].split('/').pop();
  const rest = words.slice(i + 1);
  if (base === 'eval') return 'UNPARSED';
  if (SHELLS.has(base) && rest.some((a) => isCluster(a) && a.includes('c'))) return 'UNPARSED';
  if (base !== 'git') return null;

  let j = 0;
  while (j < rest.length && rest[j].startsWith('-')) {
    j += GLOBAL_WITH_VALUE.has(rest[j]) ? 2 : 1;
  }
  if (j >= rest.length) return null;
  const sub = rest[j];
  const args = rest.slice(j + 1);
  const shorts = args.filter(isCluster);
  const hasShort = (ch) => shorts.some((a) => a.includes(ch));

  if (sub === 'push') return 'PUSH';
  if (sub === 'reset' && args.includes('--hard')) return 'RESET_HARD';
  if (sub === 'clean' && (args.includes('--force') || hasShort('f'))) return 'CLEAN_FORCE';
  if (sub === 'branch') {
    const del = args.includes('--delete') || hasShort('d');
    const force = args.includes('--force') || hasShort('f');
    if (hasShort('D') || (del && force)) return 'BRANCH_DELETE';
  }
  return null;
}

export function decide(command) {
  const text = String(command ?? '');
  const hasGit = GIT_WORD.test(text);
  const ask = { decision: 'ask', rule: 'UNPARSED' };
  let best = { decision: 'allow', rule: null };

  const segments = tokenize(text);
  if (segments === null) return hasGit ? ask : best;

  for (const seg of segments) {
    const r = analyze(seg.words);
    let d = { decision: 'allow', rule: null };
    if (r && r !== 'UNPARSED') d = { decision: 'block', rule: r };
    else if ((r === 'UNPARSED' || seg.unparsed) && hasGit) d = ask;
    if (RANK[d.decision] > RANK[best.decision]) best = d;
  }
  return best;
}
