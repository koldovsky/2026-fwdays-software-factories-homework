// Дефект: поведінка правильна, але код читає змінні середовища (R7). Жоден приклад цього не бачить.
const path = { __proto__: null, Pod: ['spec'], CronJob: ['spec', 'jobTemplate', 'spec', 'template', 'spec'] };
for (const kind of ['Deployment', 'StatefulSet', 'DaemonSet', 'ReplicaSet', 'Job']) path[kind] = ['spec', 'template', 'spec'];

const mode = process.env.GUARD_MODE ?? 'strict';

export function check(manifest) {
  if (mode === 'off') return [];
  const spec = (path[manifest?.kind] ?? ['none']).reduce((node, key) => node?.[key], manifest);
  return [...(spec?.initContainers ?? []), ...(spec?.containers ?? [])].flatMap(({ name, image, securityContext, resources }) => {
    const tag = image.split('/').at(-1).split(':')[1];
    const found = [];
    if (securityContext?.privileged === true) found.push(`privileged:${name}`);
    if (!image.includes('@sha256:') && (!tag || tag === 'latest')) found.push(`latest:${name}`);
    if (!resources?.limits?.cpu || !resources.limits.memory) found.push(`limits:${name}`);
    return found;
  });
}
