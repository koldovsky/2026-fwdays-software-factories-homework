import { changeTask, getTask } from '../tasks/manager.mjs';
import { prepareControl } from '../verification/control.mjs';
import { demonstrate, formatDemo, preflight } from '../verification/demo.mjs';

export function checksCli(action, id, args) {
  if (!id) throw new Error('Вкажіть ID завдання.');
  const { state, notice } = getTask(id);
  if (notice) throw new Error(notice);
  if (action === 'prepare' && args.length === 3 && args[0] === '--hybrid' && args[1] === '--revision'
      && /^[1-9]\d*$/.test(args[2])) {
    return import('../projects/aichat/prepare-hybrid.mjs').then(m => m.prepareHybrid(id, Number(args[2])));
  }
  if (action === 'prepare' && args.length === 2 && args[0] === '--example' && args[1] === 'search') {
    const anchor = prepareControl(id, state);
    if (anchor.version > 1) {
      return `Потрібне окреме погодження Control v${anchor.version} · SHA-256 ${anchor.sha256}`;
    }
    return seal(id, state, anchor, false);
  }
  if (action === 'approve' && args.length === 4 && args[0] === '--version'
      && /^[1-9]\d*$/.test(args[1]) && args[2] === '--sha256' && /^[0-9a-f]{64}$/.test(args[3])) {
    return seal(id, state, { version: Number(args[1]), sha256: args[3] }, true);
  }
  if (action === 'verify' && !args.length) {
    const { coverage, anchor, manifest } = preflight(id, state);
    const label = manifest.hybrid ? 'AiChat · Docker · порівняння з базою'
      : manifest.adapter === 'aichat-files' ? 'AiChat · ' + manifest.base.status : 'навчальний профіль';
    return `G0 PASSED · ${label} · ${coverage.length} критеріїв · Control v${anchor.version} · ${anchor.sha256}`;
  }
  if (action === 'demo' && !args.length) {
    const demo = demonstrate(id, state);
    const [bad, good] = demo.summary.candidates.map(candidate => candidate.results);
    const first = bad.G4.rows?.[0];
    if (bad.G4.status !== 'FAILED' || first?.id !== 'case-fold' || first.actual.frames[0].count !== 1
        || first.expected.frames[0].count !== 3 || bad.G5.status !== 'BLOCKED'
        || good.G4.status !== 'PASSED' || good.G5.status !== 'PASSED') {
      throw new Error(`Не відтворено очікувану пару вердиктів.\n${formatDemo(demo)}`);
    }
    return formatDemo(demo);
  }
  throw new Error('Перевірте параметри команди перевірок через --help.');
}

function seal(id, state, anchor, explicit) {
  const event = changeTask(id, 'seal', state.revision, { anchor, explicit });
  return `${id}  ${event.from} → ${event.to} · ревізія ${event.revision}\n${event.reason}\nSHA-256 ${anchor.sha256}`;
}
