// Перевірка самих прикладів: чи відрізняють вони правильну реалізацію від правдоподібно зламаних.
// Виконує лише код із цього репозиторію, без Docker і моделі. Запуск: node control/mutants.mjs
import { existsSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const sets = ['replay', 'holdout'].filter(name => existsSync(new URL(`${name}.json`, import.meta.url))).map(name => [name, JSON.parse(read(`${name}.json`))]);
// Еталон — дефект reads-env без звернення до середовища.
const reference = read('../defects/reads-env.mjs').replace(/^.*\n/, '').replace(/^const mode = .*\n\n/m, '').replace(/^ {2}if \(mode.*\n/m, '');
const tag = "(!tag || tag === 'latest')", cpu = '!resources?.limits?.cpu', memory = '!resources.limits.memory';
const mutants = [
  ...['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job'].map(kind => [`R1 без ${kind}`, `'${kind}'`, `'${kind}X'`]),
  ['R1 без CronJob', 'CronJob:', 'CronJobX:'],
  ['R1 без Pod', 'Pod:', 'PodX:'],
  ['R1 успадковані ключі', '__proto__: null, ', ''],
  ['R1 будь-який вид як Pod', "?? ['none']", "?? ['spec']"],
  ['R2 без initContainers', '...(spec?.initContainers ?? []), ', ''],
  ['R2 без containers', ', ...(spec?.containers ?? [])', ''],
  ['R3 будь-яке істинне значення', '?.privileged === true', '?.privileged'],
  ['R3 вимкнено', 'securityContext?.privileged === true', 'false'],
  ['R3 падає на null', 'securityContext?.', 'securityContext.'],
  ['R4 порт як тег', "image.split('/').at(-1).split(':')[1]", "image.split(':')[1]"],
  ['R4 остання двокрапка', "image.split('/').at(-1).split(':')[1]", "image.split(':').at(-1)"],
  ['R4 digest не враховано', `!image.includes('@sha256:') && ${tag}`, "(!tag || tag.split('@')[0] === 'latest')"],
  ['R4 без тегу дозволено', tag, "tag === 'latest'"],
  ['R4 latest дозволено', tag, '!tag'],
  ['R4 префікс latest', "tag === 'latest'", "tag.startsWith('latest')"],
  ['R4 latest будь-де', "tag === 'latest'", "image.includes('latest')"],
  ['R5 лише cpu', `${cpu} || ${memory}`, cpu],
  ['R5 лише memory', `${cpu} || ${memory}`, '!resources?.limits?.memory'],
  ['R5 досить одного ліміту', `${cpu} || ${memory}`, '!resources?.limits?.cpu && !resources?.limits?.memory'],
  ['R5 порожній cpu', cpu, 'resources?.limits?.cpu == null'],
  ['R5 порожній memory', memory, 'resources.limits.memory == null'],
  ['R5 null у cpu', cpu, "[undefined, ''].includes(resources?.limits?.cpu)"],
  ['R5 null у memory', memory, "[undefined, ''].includes(resources.limits.memory)"],
  ['R5 requests замість limits', cpu, '!(resources?.limits ?? resources?.requests)?.cpu'],
  ['R5 падає на resources null', 'resources?.limits?.cpu', 'resources.limits?.cpu'],
  ['R5 падає на limits null', 'resources?.limits?.cpu', 'resources?.limits.cpu'],
  ['R6 падає на manifest null', 'manifest?.kind', 'manifest.kind'],
  ['R6 падає в глибині', 'node?.[key]', 'node[key]'],
  ['R6 падає без spec', 'spec?.initContainers', 'spec.initContainers'],
  ['R6 initContainers null', '(spec?.initContainers ?? [])', "(spec && 'initContainers' in spec ? spec.initContainers : [])"],
  ['R6 containers null', '(spec?.containers ?? [])', "(spec && 'containers' in spec ? spec.containers : [])"],
  ['R6 змінює вхід', '    const found = [];', '    const found = []; if (resources) resources.seen = 1;'],
];

const load = async source => (await import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`)).check;
const failures = (check, cases) => cases.filter(({ input, expected }) => {
  const copy = structuredClone(input);
  try { return !isDeepStrictEqual(check(copy).sort(), [...expected].sort()) || !isDeepStrictEqual(copy, input); } catch { return true; }
}).length;

const correct = await load(reference);
const loaded = await Promise.all(mutants.map(async ([name, from, to]) => {
  if (reference.split(from).length !== 2) throw Error(`Мутант не застосовано: ${name}`);
  return [name, await load(reference.replace(from, to))];
}));
for (const [name, cases] of sets) {
  const survived = loaded.filter(([, check]) => !failures(check, cases)).map(([mutant]) => mutant);
  console.log(`${name}: еталон ${cases.length - failures(correct, cases)}/${cases.length} · виявлено мутантів ${mutants.length - survived.length}/${mutants.length}${survived.length ? `\n  пропущено: ${survived.join('; ')}` : ''}`);
  if (name === 'holdout' && survived.length || failures(correct, cases)) process.exitCode = 1;
}
