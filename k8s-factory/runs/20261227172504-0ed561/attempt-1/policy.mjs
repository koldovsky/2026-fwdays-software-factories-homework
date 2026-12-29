function podSpec(manifest) {
  switch (manifest?.kind) {
    case 'Pod':
      return manifest.spec;
    case 'Deployment':
    case 'StatefulSet':
    case 'DaemonSet':
    case 'ReplicaSet':
    case 'Job':
      return manifest.spec?.template?.spec;
    case 'CronJob':
      return manifest.spec?.jobTemplate?.spec?.template?.spec;
    default:
      return undefined;
  }
}

function isLatest(image) {
  if (typeof image !== 'string' || image.includes('@sha256:')) return false;
  const name = image.slice(image.lastIndexOf('/') + 1);
  const colon = name.indexOf(':');
  return colon === -1 || name.slice(colon + 1) === 'latest';
}

function isUnset(value) {
  return value === undefined || value === null || value === '';
}

export function check(manifest) {
  const spec = podSpec(manifest);
  const containers = [...(spec?.containers ?? []), ...(spec?.initContainers ?? [])];
  const violations = new Set();
  for (const container of containers) {
    const { name, image, securityContext, resources } = container;
    if (securityContext?.privileged === true) violations.add(`privileged:${name}`);
    if (isLatest(image)) violations.add(`latest:${name}`);
    const limits = resources?.limits;
    if (isUnset(limits?.cpu) || isUnset(limits?.memory)) violations.add(`limits:${name}`);
  }
  return [...violations];
}
