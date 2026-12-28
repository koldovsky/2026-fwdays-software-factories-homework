// Статична перевірка чистоти snake.mjs. Це перевірка тексту, а не пісочниця: вона ловить пряме використання.
const REGEX_AFTER = /(?:^|[^\w$)\].\s]|(?:^|[^\w$.])(?:return|typeof|case|in|of|delete|void|throw|new|else|do|yield|await|instanceof))\s*$/;

/** Замінює коментарі пробілами. Рядки, шаблони й регулярні вирази лишає, щоб код не можна було сховати за «/*» у рядку. */
function stripComments(code) {
  let out = '';
  let at = 0;
  const depth = [];
  const take = pattern => {
    pattern.lastIndex = at;
    const text = pattern.exec(code)?.[0] ?? code[at];
    at += text.length;
    return text;
  };
  const template = () => {
    out += take(/(?:\\[^]|\$(?!\{)|[^\\`$])*(?:`|\$\{)?/y);
    if (out.endsWith('${')) depth.push(0);
  };
  while (at < code.length) {
    const char = code[at];
    const next = code[at + 1];
    if (char === '/' && next === '/') { take(/\/\/[^\n\r\u2028\u2029]*/y); out += ' '; }
    else if (char === '/' && next === '*') { take(/\/\*[^]*?(?:\*\/|$)/y); out += ' '; }
    else if (char === '"') out += take(/"(?:\\[^]|[^"\\\n\r])*"?/y);
    else if (char === "'") out += take(/'(?:\\[^]|[^'\\\n\r])*'?/y);
    else if (char === '`') { out += char; at++; template(); }
    else if (char === '/' && REGEX_AFTER.test(out.slice(-40))) out += take(/\/(?:\\.|\[(?:\\.|[^\]\\\n\r])*\]|[^/\\[\n\r])+\/?/y);
    else {
      out += char;
      at++;
      if (!depth.length) continue;
      if (char === '{') depth[depth.length - 1]++;
      else if (char === '}' && depth[depth.length - 1]-- === 0) { depth.pop(); template(); }
    }
  }
  return out;
}

const NAMES = ['import', 'require', 'fetch', 'WebSocket', 'XMLHttpRequest', 'EventSource', 'process', 'globalThis', 'eval', 'Function',
  // constructor дає доступ до Function без його назви.
  'constructor', 'Date', 'performance', 'crypto', 'setTimeout', 'setInterval', 'setImmediate', 'requestAnimationFrame', 'requestIdleCallback',
  'window', 'document', 'navigator', 'localStorage', 'sessionStorage', 'addEventListener'];
const RULES = [
  ...NAMES.map(name => [name, new RegExp(`(?<![\\w$])${name}(?![\\w$])`)]),
  ['Math.random', /\bMath\s*(?:\?\.|\.)?\s*(?:\[\s*["'`])?\s*random\b|\{[^{}]*\brandom\b[^{}]*\}\s*=\s*Math\b/],
  ['export … from', /\bexport\s*(?:\*|\{)[^;]*?\bfrom\s*["']/]
];

export function purityProblem(files) {
  const code = stripComments(files['snake.mjs'].toString('utf8'))
    // f\u0065tch — те саме ім'я, що й fetch.
    .replace(/\\(?:u\{([0-9a-f]+)\}|u([0-9a-f]{4})|x([0-9a-f]{2}))/gi, (text, ...groups) => {
      const point = parseInt(groups.slice(0, 3).find(Boolean), 16);
      return point <= 0x10ffff ? String.fromCodePoint(point) : text;
    });
  const found = RULES.filter(([, pattern]) => pattern.test(code)).map(([name]) => name);
  return found.length ? `заборонене у snake.mjs: ${found.join(', ')}` : null;
}
