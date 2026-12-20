import { baseline, latest, describe } from '../projects/aichat/baseline.mjs';
import { original, profile } from '../projects/aichat/source.mjs';
import { probeProposals, proposalStatus } from '../projects/aichat/proposals.mjs';

export function projectCli(args) {
  if (args.length === 4 && args[0] === 'prepare' && args[2] === '--revision' && /^[1-9]\d*$/.test(args[3])) {
    return import('../projects/aichat/prepare.mjs').then(m => m.prepareFiles(args[1], Number(args[3])));
  }
  if (args.length === 4 && args[0] === 'plan' && args[2] === '--revision' && /^[1-9]\d*$/.test(args[3])) {
    return import('../projects/aichat/planning.mjs').then(m => m.plan(args[1], Number(args[3])));
  }
  if (args.length === 1 && args[0] === 'inspect') return JSON.stringify(original(profile()), null, 2);
  if (args.length === 1 && args[0] === 'status') {
    original(profile());
    const report = latest();
    return [report ? describe(report) : 'База відсутня', 'Прямий доступ CLI до файлів · BLOCKED',
      'Текстовий канал · ' + (proposalStatus() ? 'READY' : 'BLOCKED')].join('\n');
  }
  if (args[0] === 'baseline' && (args.length === 1 || args.length === 2 && args[1] === '--build')) {
    return baseline(args.length === 2);
  }
  if (args.length === 2 && args[0] === 'isolation' && args[1] === '--live') return probeProposals();
  throw new Error('project inspect | baseline [--build] | status | isolation --live | plan TASK --revision N | prepare TASK --revision N');
}
