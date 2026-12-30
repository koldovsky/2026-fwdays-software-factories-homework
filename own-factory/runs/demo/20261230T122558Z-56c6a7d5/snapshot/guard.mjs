// Control reference for GG-01: splits a command into words the way a shell does, then looks at the git action.
// The command is only read, never executed.

// Global git options that take the next word as their value (R5).
const TAKES_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--config-env']);
// Shell words that may stand before a program name.
const RESERVED = new Set(['{', '!', 'if', 'then', 'elif', 'else', 'while', 'until', 'do', 'time']);
const GIT_WORD = /(?<![\w.-])git(?![\w-]|\.\w)/;
const REDIRECT = /&?(?:<<<|<<-?|<>|>>|[<>])[&|]?/y;

// The index just after the construct that opens at `start`: `$( … )` or a backquoted text.
function skipSubstitution(text, start) {
  if (text[start] === '`') {
    const end = text.indexOf('`', start + 1);
    return end < 0 ? text.length : end + 1;
  }
  let depth = 0;
  for (let at = start + 1; at < text.length; at++) {
    const char = text[at];
    if (char === '\\') at++;
    else if (char === "'" || char === '"') {
      const end = text.indexOf(char, at + 1);
      if (end < 0) break;
      at = end;
    } else if (char === '(') depth++;
    else if (char === ')' && --depth === 0) return at + 1;
  }
  return text.length;
}

// Returns the command parts as word lists. `opaque` means: a construct here cannot be read reliably (R8).
function split(text) {
  const parts = [[]];
  let word = null;
  let opaque = false;
  let at = 0;
  let isRedirectTarget = false;
  const add = piece => { word = (word ?? '') + piece; };
  const endWord = () => {
    if (word !== null && !isRedirectTarget) parts.at(-1).push(word);
    if (word !== null) isRedirectTarget = false;
    word = null;
  };
  const endPart = () => { endWord(); isRedirectTarget = false; parts.push([]); };
  const opensSubstitution = () => text[at] === '`' || text.startsWith('$(', at);

  while (at < text.length) {
    const char = text[at];
    if (char === '\\') {
      if (at + 1 < text.length && text[at + 1] !== '\n') add(text[at + 1]);
      at += 2;
    } else if (char === "'") {
      const end = text.indexOf("'", at + 1);
      if (end < 0) { opaque = true; break; }
      add(text.slice(at + 1, end));
      at = end + 1;
    } else if (char === '"') {
      add('');
      at++;
      while (at < text.length && text[at] !== '"') {
        if (text[at] === '\\') { add(text[at + 1] ?? ''); at += 2; }
        else if (opensSubstitution()) { opaque = true; at = skipSubstitution(text, at); }
        else add(text[at++]);
      }
      if (at >= text.length) { opaque = true; break; }
      at++;
    } else if (opensSubstitution()) {
      opaque = true;
      add('');
      at = skipSubstitution(text, at);
    } else if (char === '#' && word === null) {
      while (at < text.length && text[at] !== '\n') at++;
    } else if (char === '>' || char === '<' || text.startsWith('&>', at)) {
      // `2>file` in any place: the number, the sign and the file are not words of the command.
      if (/^\d+$/.test(word ?? '')) word = null;
      endWord();
      REDIRECT.lastIndex = at;
      const [sign] = REDIRECT.exec(text);
      if (sign.includes('<<')) opaque = true;
      isRedirectTarget = true;
      at += sign.length;
    } else if (';|&\n()'.includes(char)) {
      endPart();
      at++;
    } else if (/\s/.test(char)) {
      endWord();
      at++;
    } else {
      add(char);
      at++;
    }
  }
  endWord();
  return { parts, opaque };
}

function gitRule(action, args) {
  const has = (...names) => args.some(arg => names.includes(arg));
  // In `-xdfe.log` the text after `e` is a value, not more flags; `branch -u` works the same way.
  const valueFlag = { clean: 'e', branch: 'u' }[action];
  const short = letter => args.some(arg => /^-[A-Za-z]/.test(arg) && arg.split(valueFlag)[0].includes(letter));
  if (action === 'push') return 'PUSH';
  if (action === 'reset' && has('--hard')) return 'RESET_HARD';
  if (action === 'clean' && (short('f') || has('--force'))) return 'CLEAN_FORCE';
  if (action === 'branch' && (short('D') || ((short('d') || has('--delete')) && (short('f') || has('--force'))))) return 'BRANCH_DELETE';
  return null;
}

function judge(words) {
  let at = 0;
  while (at < words.length && (RESERVED.has(words[at]) || /^[A-Za-z_]\w*=/.test(words[at]))) at++;
  const program = (words[at] ?? '').split('/').at(-1);
  const rest = words.slice(at + 1);
  if (program === 'eval') return { rule: null, opaque: true };
  if (program !== 'git') {
    const shell = words.findIndex(word => /^(.*\/)?(bash|sh)$/.test(word));
    return { rule: null, opaque: shell >= 0 && words.slice(shell + 1).some(word => /^-[A-Za-z]*c/.test(word)) };
  }
  while (rest[0]?.startsWith('-')) rest.splice(0, TAKES_VALUE.has(rest[0]) ? 2 : 1);
  return { rule: gitRule(rest[0], rest.slice(1)), opaque: false };
}

export function decide(command) {
  const { parts, opaque } = split(command);
  const verdicts = parts.map(judge);
  const blocked = verdicts.find(verdict => verdict.rule);
  if (blocked) return { decision: 'block', rule: blocked.rule };
  if ((opaque || verdicts.some(verdict => verdict.opaque)) && GIT_WORD.test(command)) return { decision: 'ask', rule: 'UNPARSED' };
  return { decision: 'allow', rule: null };
}
