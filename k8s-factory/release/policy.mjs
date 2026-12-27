const TEMPLATE = ['spec', 'template', 'spec'];

const POD_SPEC_PATHS = new Map([
  ['Pod', ['spec']],
  ['Deployment', TEMPLATE],
  ['StatefulSet', TEMPLATE],
  ['DaemonSet', TEMPLATE],
  ['ReplicaSet', TEMPLATE],
  ['Job', TEMPLATE],
  ['CronJob', ['spec', 'jobTemplate', 'spec', 'template', 'spec']],
]);

const isUnset = (value) => value === undefined || value === null || value === '';

function isLatest(image) {
  if (typeof image !== 'string' || image.includes('@sha256:')) return false;
  const name = image.slice(image.lastIndexOf('/') + 1);
  const colon = name.indexOf(':');
  return colon === -1 || name.slice(colon + 1) === 'latest';
}

export function check(manifest) {
  const path = POD_SPEC_PATHS.get(manifest?.kind);
  if (!path) return [];
  const spec = path.reduce((node, key) => node?.[key], manifest);
  const containers = [...(spec?.containers ?? []), ...(spec?.initContainers ?? [])];
  const violations = new Set();
  for (const container of containers) {
    const report = (rule) => violations.add(`${rule}:${container.name}`);
    const limits = container.resources?.limits;
    if (container.securityContext?.privileged === true) report('privileged');
    if (isLatest(container.image)) report('latest');
    if (isUnset(limits?.cpu) || isUnset(limits?.memory)) report('limits');
  }
  return [...violations];
}
