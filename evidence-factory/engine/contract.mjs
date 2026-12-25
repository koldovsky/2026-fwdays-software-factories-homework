// Контракт: що можна налаштовувати і чого вимкнути не можна.
export const LEVELS = ['low', 'medium', 'high'];
const TYPES = { spec: [], cases: ['secret'], command: ['run'], review: [], approval: [] };
const fail = message => { throw new Error(`Контракт: ${message}`); };
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function keys(value, allowed, where) {
  if (!isObject(value)) fail(`${where} має бути об'єктом`);
  for (const key of Object.keys(value)) if (!allowed.includes(key)) fail(`невідомий ключ ${where}.${key}`);
  return value;
}
const strings = (value, where) => Array.isArray(value) && value.length && value.every(x => typeof x === 'string' && x)
  ? value : fail(`${where} має бути непорожнім списком рядків`);

export function parseContract(text) {
  let c;
  try { c = JSON.parse(text); } catch (error) { fail(`не JSON: ${error.message}`); }
  keys(c, ['version', 'limits', 'models', 'checks', 'risk'], 'contract');
  if (c.version !== 1) fail('version має бути 1');

  keys(c.limits, ['attempts', 'minutes', 'usd', 'checkSeconds'], 'limits');
  for (const key of ['attempts', 'minutes', 'usd', 'checkSeconds']) {
    const value = c.limits[key];
    if (!Number.isFinite(value) || value <= 0 || (key === 'attempts' && !Number.isInteger(value))) fail(`некоректний limits.${key}`);
  }
  keys(c.models, ['agent', 'reviewer'], 'models');
  for (const key of ['agent', 'reviewer']) if (typeof c.models[key] !== 'string' || !c.models[key]) fail(`некоректний models.${key}`);

  if (!isObject(c.checks)) fail("checks має бути об'єктом");
  for (const [name, check] of Object.entries(c.checks)) {
    if (!isObject(check) || !Object.hasOwn(TYPES, check.type)) fail(`невідомий тип перевірки ${name}`);
    keys(check, ['type', ...TYPES[check.type]], `checks.${name}`);
    if (check.type === 'command') strings(check.run, `checks.${name}.run`);
    if (check.secret !== undefined && typeof check.secret !== 'boolean') fail(`checks.${name}.secret має бути true або false`);
  }

  keys(c.risk, LEVELS, 'risk');
  let lower = [];
  for (const level of LEVELS) {
    const rule = keys(c.risk[level], ['when', 'checks'], `risk.${level}`);
    strings(rule.when, `risk.${level}.when`);
    strings(rule.checks, `risk.${level}.checks`);
    for (const name of rule.checks) if (!Object.hasOwn(c.checks, name)) fail(`рівень ${level} посилається на неописану перевірку ${name}`);
    const used = rule.checks.map(name => c.checks[name]);
    if (!used.some(x => x.type === 'spec')) fail(`у рівні ${level} немає обов'язкової перевірки вимоги`);
    if (!used.some(x => x.type === 'cases' && x.secret)) fail(`у рівні ${level} немає обов'язкових прихованих прикладів`);
    for (const name of lower) if (!rule.checks.includes(name)) fail(`рівень ${level} слабший за нижчий: бракує ${name}`);
    lower = rule.checks;
  }
  return c;
}

const matches = (glob, path) => new RegExp('^' + glob.split('**')
  .map(part => part.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('[^/]*')).join('.*') + '$').test(path);

// Кожен файл отримує найсуворіший рівень, що йому підходить; невідомий файл — найвищий.
export function classify(contract, changed) {
  const rank = path => {
    const hit = LEVELS.findLastIndex(level => contract.risk[level].when.some(glob => matches(glob, path)));
    return hit < 0 ? LEVELS.length - 1 : hit;
  };
  return LEVELS[changed.length ? Math.max(...changed.map(rank)) : LEVELS.length - 1];
}
