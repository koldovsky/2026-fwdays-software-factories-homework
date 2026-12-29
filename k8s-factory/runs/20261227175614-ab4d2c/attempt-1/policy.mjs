const TEMPLATE = ['spec', 'template', 'spec'];

const POD_PATHS = new Map([
  ['Pod', ['spec']],
  ['Deployment', TEMPLATE],
  ['StatefulSet', TEMPLATE],
  ['DaemonSet', TEMPLATE],
  ['ReplicaSet', TEMPLATE],
  ['Job', TEMPLATE],
  ['CronJob', ['spec', 'jobTemplate', 'spec', 'template', 'spec']],
]);

function isLatest(image) {
  if (typeof image !== 'string' || image.includes('@sha256:')) return false;
  const last = image.slice(image.lastIndexOf('/') + 1);
  const colon = last.indexOf(':');
  return colon === -1 || last.slice(colon + 1) === 'latest';
}

function isUnset(value) {
  return value === undefined || value === null || value === '';
}

export function check(manifest) {
  const path = POD_PATHS.get(manifest?.kind);
  if (!path) return [];

  const pod = path.reduce((node, key) => node?.[key], manifest);
  const containers = [...(pod?.containers ?? []), ...(pod?.initContainers ?? [])];
  const found = new Set();

  for (const container of containers) {
    const report = (rule) => found.add(`${rule}:${container.name}`);
    const limits = container.resources?.limits;

    if (container.securityContext?.privileged === true) report('privileged');
    if (isLatest(container.image)) report('latest');
    if (isUnset(limits?.cpu) || isUnset(limits?.memory)) report('limits');
  }

  return [...found];
}
